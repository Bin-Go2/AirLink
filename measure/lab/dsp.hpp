// SPDX-License-Identifier: GPL-3.0-or-later
// Power/correlation only. No IQ storage, demodulation or radio control.
#pragma once
#include <fftw3.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <complex>
#include <cstdint>
#include <stdexcept>
#include <vector>
namespace ac {
constexpr int RATE=25600000, FFTN=256, FRAMES=100, N=FFTN*FRAMES;
using sample=std::complex<int16_t>;
using Samples=std::array<sample,N>;
struct Norm { double m=0, r=0, cr=0, ci=0; };
struct Result {
    double main_power=0, ref_power=0, residual=0;
    int nearrail=0;
    bool valid=true;
};
inline double db(double x){return 10.*std::log10(std::max(x,1e-30));}
class Dsp {
    fftwf_complex* data;
    fftwf_plan plan;
public:
    Dsp(const Dsp&)=delete;
    Dsp& operator=(const Dsp&)=delete;
    Dsp(){
        data=fftwf_alloc_complex(2*N);
        if(!data)throw std::bad_alloc();
        int dims[]={FFTN};
        plan=fftwf_plan_many_dft(1,dims,2*FRAMES,data,nullptr,1,FFTN,data,nullptr,1,FFTN,FFTW_FORWARD,FFTW_ESTIMATE);
        if(!plan){fftwf_free(data);throw std::runtime_error("FFTW plan failed");}
    }
    ~Dsp(){fftwf_destroy_plan(plan);fftwf_free(data);}
    static double residual(const Norm& train,const Norm& val){
        if(train.r<1e-30)return val.m;
        const double a=train.cr/train.r,b=train.ci/train.r;
        return val.m-2.0*(a*val.cr+b*val.ci)+(a*a+b*b)*val.r;
    }
    Result one(const Samples& m,const Samples& r) {
        Result out;
        for(int i=0;i<N;i++){
            const int x=m[i].real(),y=m[i].imag(),u=r[i].real(),v=r[i].imag();
            if(std::max({std::abs(x),std::abs(y),std::abs(u),std::abs(v)})>=32000)out.nearrail++;
            data[i][0]=float(x);data[i][1]=float(y);
            data[i+N][0]=float(u);data[i+N][1]=float(v);
        }
        fftwf_execute(plan);
        std::array<std::array<Norm,201>,2> stats{};
        for(int z=0;z<FRAMES;++z){
            auto& a=stats[z%2];
            for(int k=-100;k<=100;k++){
                int p=FFTN*z+((k+FFTN)%FFTN);
                auto& t=a[k+100];
                double x=data[p][0],y=data[p][1],u=data[p+N][0],v=data[p+N][1];
                t.m+=x*x+y*y;t.r+=u*u+v*v;
                t.cr+=x*u+y*v;t.ci+=y*u-x*v;
            }
        }
        constexpr double scale=1./(double(FRAMES)*FFTN*FFTN*32768.*32768.);
        for(int k=0;k<=200;k++){
            auto& a=stats[0][k];auto& b=stats[1][k];
            double w=scale*((k==0 || k==200)?.5:1.);
            out.main_power+=w*(a.m+b.m);
            out.ref_power+=w*(a.r+b.r);
            out.residual+=w*(residual(a,b)+residual(b,a));
        }
        out.residual=std::max(0.,out.residual);
        out.valid=out.nearrail==0 && out.main_power>1e-18 && out.ref_power>1e-18;
        return out;
    }
};
} // namespace ac
