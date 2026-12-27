/* AirLink RF8. USB, ADC strobes and an optical timing LED only. No radios.
   Original Raspberry Pi Pico, AD7606-8 ±5 V, 3V3 digital I/O, OS=000.
   DB7/DOUTA only, DB15/BYTE SEL=0, PAR/SER=1, both CONVST pins tied.
   Require valid BUSY and FRSTDATA lines rather than inferring a conversion. */
#include <stdio.h>
#include <string.h>
#include "pico/stdlib.h"
#include "pico/multicore.h"
#include "pico/stdio_usb.h"
#include "hardware/spi.h"
#include "hardware/sync.h"
#include "rf8.h"

enum { PPS=14, MARK=15, DOUTA=16, CS=17, SCLK=18, FIRST=19, BUSY=20, CONV=21, RESET=22 };
static packet_t ring[RF8_RING];
static volatile uint32_t produced,consumed,finished,aborted;
static uint32_t period_us,total,synthetic,ext_clock;
static void output(int pin, bool level) {
    gpio_init(pin);
    gpio_put(pin,level);
    gpio_set_dir(pin,GPIO_OUT);
}
static void input(int pin){
    gpio_init(pin);
    gpio_set_dir(pin,GPIO_IN);
    gpio_pull_down(pin);
}
static void setup(void){
    output(MARK,0);
    output(CS,1); output(CONV,0); output(RESET,0);
    input(BUSY); input(FIRST);input(PPS);
    spi_init(spi0,8000000);
    /* DOUTA advances on rising edge, valid at falling edge (SPI mode 2). */
    spi_set_format(spi0,16,SPI_CPOL_1,SPI_CPHA_0,SPI_MSB_FIRST);
    gpio_set_function(DOUTA, GPIO_FUNC_SPI);
    gpio_set_function(SCLK, GPIO_FUNC_SPI);
}
static void __not_in_flash_func(read_adc)(reading_t *r){
    uint16_t tmp[8]={0};
    if(gpio_get(BUSY)) {r->flags|=RF8_BUSY;return;}
    gpio_put(CONV,1);
    busy_wait_at_least_cycles(48);
    bool asserted=gpio_get(BUSY);
    gpio_put(CONV,0);
    uint32_t t=time_us_32();
    while(gpio_get(BUSY) && time_us_32()-t<12u) tight_loop_contents();
    if(!asserted || gpio_get(BUSY)){r->flags|=RF8_BUSY; return;}
    gpio_put(CS,0);
    busy_wait_at_least_cycles(32);
    if(!gpio_get(FIRST)) r->flags|=RF8_FRAME;
    spi_read16_blocking(spi0,0,tmp,8);
    if(gpio_get(FIRST)) r->flags|=RF8_FRAME;
    gpio_put(CS,1);
    memcpy(r->v,tmp,sizeof tmp);
}
static void __not_in_flash_func(sample)(void){
    uint32_t origin=time_us_32()+1000u;
    if(ext_clock){
        uint32_t entry=time_us_32();
        while(gpio_get(PPS)){
            if(time_us_32()-entry>700000u){aborted=1;return;}
        }
        while(!gpio_get(PPS)){
            if(time_us_32()-entry>1400000u){aborted=1;return;}
        }
        origin=time_us_32();
    }
    const uint32_t duration=total*period_us;
    uint32_t deadline=origin;
    for (uint32_t i=0;i<total;){
        if(aborted || produced-consumed>=RF8_RING){aborted=1; break;}
        packet_t *block=&ring[produced % RF8_RING];
        block->magic=0x31384652u;
        block->first=i;
        block->period_us=period_us;
        block->count=total-i<RF8_COUNT ? total-i: RF8_COUNT;
        for(unsigned j=0;j<RF8_COUNT;++j) {
            reading_t *r=&block->data[j];
            memset(r,0,sizeof *r);
            if(j>=block->count)continue;
            unsigned mark=rf8_mark(i*period_us,duration);
            while((int32_t)(time_us_32()-deadline)<0) tight_loop_contents();
            uint32_t now=time_us_32();
            if(now-deadline>=period_us/2u){aborted=1; return;}
            gpio_put(MARK,mark);
            r->us=now-origin;
            r->flags=(mark?RF8_LED:0u) | (now-deadline>4?RF8_LATE:0);
            if(ext_clock && gpio_get(PPS))r->flags|=RF8_PPS;
            if(synthetic)simulate_reading(r,i);
            else read_adc(r);
            ++i;deadline+=period_us;
        }
        __dmb();
        produced++;
    }
}
static void acquisition_core(void){
    for(;;){
        multicore_fifo_pop_blocking();
        __dmb();
        sample();
        gpio_put(MARK,0);
        __dmb();
        finished=1;
    }
}
static void acquire(unsigned seconds,unsigned rate,int test,int ext){
    ext_clock=ext;
    synthetic=test;
    period_us=1000000u/rate;
    total=seconds*rate;
    produced=consumed=aborted=finished=0;
    gpio_put(RESET,1);sleep_us(2);gpio_put(RESET,0);sleep_ms(10);
    printf("RF81 BEGIN %u %u %u\n",total,period_us,synthetic+2u*ext_clock);
    stdio_flush();
    __dmb();
    multicore_fifo_push_blocking(1);
    for(;;) {
        if(!stdio_usb_connected())aborted=1;
        if(produced!=consumed){
            __dmb();
            packet_t *b=&ring[consumed % RF8_RING];
            b->crc32=crc32_ieee((uint8_t *)b,offsetof(packet_t,crc32));
            if(!aborted)stdio_put_string((const char *)b,sizeof *b,false,false);
            __dmb();
            consumed++;
        }else if(finished){
            __dmb();
            if(produced==consumed)break;
        }else tight_loop_contents();
    }
    if(stdio_usb_connected()){
        printf("RF81 %s %u\n",aborted?"FAIL":"END",consumed);
        stdio_flush();
    }
}
int main(void){
    stdio_init_all();
    setup();
    multicore_launch_core1(acquisition_core);
    char line[64]={0},op[8],junk;
    unsigned n=0,sec,rate;
    for(;;){
        int ch=getchar_timeout_us(20000);
        if(!stdio_usb_connected()){n=0;continue;}
        if(ch<0 || ch=='\r')continue;
        if(ch!='\n'){if(n<sizeof line-1)line[n++]=(char)ch;continue;}
        line[n]=0;n=0;
        if(!strcmp(line,"INFO")){
            puts("RF81 PICO AD7606 8 5V 5000 10000");
        }else if(sscanf(line,"%7s %u %u %c",op,&sec,&rate,&junk)==3 &&
                  (!strcmp(op,"START") || !strcmp(op,"TEST") || !strcmp(op,"ARM")) &&
                  sec>=5 && sec<=600 && (rate==5000 || rate==10000)){
            acquire(sec,rate,!strcmp(op,"TEST"),!strcmp(op,"ARM"));
        }else puts("RF81 ERROR");
    }
}
