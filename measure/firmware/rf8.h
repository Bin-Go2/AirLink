/* Shared wire format for RP2040 and the PC self-check. Little endian. */
#ifndef RF8_WIRE_H
#define RF8_WIRE_H
#include <stdint.h>
#include <stddef.h>
enum { RF8_LED=1, RF8_BUSY=2, RF8_FRAME=4, RF8_LATE=8,
       RF8_SYNTH=16, RF8_PPS=32, RF8_COUNT=32, RF8_RING=128 };
typedef struct {
    uint32_t us;
    uint16_t flags;
    int16_t v[8];
} __attribute__((packed)) reading_t;
typedef struct {
    uint32_t magic;  /* bytes RF81 */
    uint32_t first;
    uint32_t period_us;
    uint32_t count;
    reading_t data[RF8_COUNT];
    uint32_t crc32;
} packet_t;
_Static_assert(sizeof(reading_t)==22, "Packed wire record");
_Static_assert(sizeof(packet_t)==724, "Packed wire frame");
static inline uint32_t crc32_ieee(const uint8_t *p, unsigned n) {
    uint32_t crc=0xffffffffu;
    for(unsigned i=0; i<n; ++i) {
        crc ^= (uint32_t)p[i];
        for(int k=0;k<8;k++) crc=(crc>>1)^((0u-(crc&1u))&0xedb88320u);
    }
    return ~crc;
}
/* Optical marker intervals differ deliberately. All times use device time. */
static inline unsigned rf8_mark(unsigned t, unsigned duration){
    const unsigned pad=duration>=24000000u ? 2000000u : duration/15u;
    const unsigned span=duration-2u*pad;
    const unsigned q[5]={0,22,50,77,100};
    for(int j=0;j<5;++j){
        unsigned a=pad+(span/100u)*q[j];
        if((t-a)<150000u) return 1u;
    }
    return 0u;
}
static inline void simulate_reading(reading_t *r, unsigned index) {
    r->flags |= RF8_SYNTH;
    for (int c=0;c<8;c++) r->v[c]=(int16_t)((index+997u*c)&0x7fffu);
}
#endif
