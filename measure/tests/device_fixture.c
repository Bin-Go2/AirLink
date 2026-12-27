/* Host-only fixture for the exact framed USB protocol. No GPIO. */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include "../firmware/rf8.h"
int main(int argc,char**argv){
    if(argc!=2)return 2;
    unsigned rate=(unsigned)atoi(argv[1]);
    if(rate!=5000 && rate!=10000)return 3;
    const unsigned n=rate*5, step=1000000u/rate;
    for(unsigned first=0;first<n;first+=RF8_COUNT){
        packet_t b;memset(&b,0,sizeof b);
        b.magic=0x31384652u;b.first=first;b.period_us=step;
        b.count=n-first<RF8_COUNT?n-first:RF8_COUNT;
        for(unsigned i=0;i<b.count;i++){
            reading_t *r=&b.data[i];r->us=(first+i)*step;
            if(rf8_mark(r->us,n*step))r->flags|=RF8_LED;
            simulate_reading(r,first+i);
        }
        b.crc32=crc32_ieee((const uint8_t*)&b,offsetof(packet_t,crc32));
        if(fwrite(&b,sizeof b,1,stdout)!=1)return 1;
    }
    return 0;
}
