// SPDX-License-Identifier: GPL-3.0-or-later
// This is a software fixture, not a receiver, antenna or USB benchmark.
#include "dsp.hpp"
#include <chrono>
#include <cstdio>
#include <future>
#include <random>

using namespace ac;
int main(){
    Dsp a,b; Samples x{},y{},mix{},inh{},out{};
    std::mt19937 rng(90537);
    std::normal_distribution<double> noise(0.,1750.);
    auto iq=[&](){return sample{int16_t(std::round(noise(rng))),int16_t(std::round(noise(rng)))};};
    for(int i=0;i<N;i++){
        x[i]=iq();y[i]=iq();mix[i]=x[i]+y[i];
        auto tone=[&](int f){
            double phi=2*std::acos(-1.)*f*(i%FFTN)/FFTN;
            return sample(int16_t(std::round(15000*std::cos(phi))),int16_t(std::round(15000*std::sin(phi))));};
        inh[i]=tone(50);out[i]=tone(115);
    }
    auto normal=a.one(mix,x),independent=a.one(y,x),same=a.one(x,x),tone=a.one(inh,inh),stop=a.one(out,out);
    printf("tone %.6f dBFS, theoretical %.6f; stop %.3f dBFS\n",db(tone.main_power),20*std::log10(15000./32768),db(stop.main_power));
    printf("residual ratios: independent %.7f, same %.8f, equal independent mixture %.6f\n",independent.residual/independent.main_power,same.residual/same.main_power,normal.residual/normal.main_power);
    if(!normal.valid||!independent.valid||!same.valid||std::abs(db(tone.main_power)-20*std::log10(15000./32768))>1e-3||db(stop.main_power)>-80||same.residual>1e-9||std::abs(independent.residual/independent.main_power-1)>.06||std::abs(normal.residual/normal.main_power-.5)>.05)return 1;
    auto rail=y;rail[1]=sample(-32768,0);
    if(a.one(rail,y).valid)return 2;
    int rounds=1500;
    auto run=[&](Dsp& d){double q=0.;for(int j=0;j<rounds;j++)q+=d.one(mix,x).main_power;return q;};
    auto now=std::chrono::steady_clock::now();
    auto f=std::async(std::launch::async,[&]{return run(a);});
    const double rb=run(b),ra=f.get();
    double elapsed=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-now).count();
    printf("%d simultaneous synthetic windows per pair; elapsed %.2f ms, compute load %.2fx realtime budget excluding USB, acquisition and disk\n",rounds,elapsed,elapsed/rounds);
    return std::abs(ra-rb)>1e-7;
}
