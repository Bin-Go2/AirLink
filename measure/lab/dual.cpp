// SPDX-License-Identifier: GPL-3.0-or-later
// Passive bench capture, two local USB B210s. No transmit path is opened.
// The parent application controls the timing witness and authenticates the
// sample count / clock correlation after capture, not the identities of emitters.
#include "dsp.hpp"
#include <uhd/usrp/multi_usrp.hpp>
#include <uhd/stream.hpp>
#include <uhd/types/metadata.hpp>
#include <uhd/types/stream_cmd.hpp>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <future>
#include <iomanip>
#include <iostream>
#include <thread>
#include <regex>
#include <memory>

using namespace ac;
using namespace std::chrono_literals;
using Radio=uhd::usrp::multi_usrp::sptr;
using HostClock=std::chrono::steady_clock;
static void need(bool ok,const std::string& s){if(!ok)throw std::runtime_error(s);}
static bool has(const std::vector<std::string>& v,const std::string& k){
    return std::find(v.begin(),v.end(),k)!=v.end();
}
static long long clock_tick(const Radio& r,bool pps=false){
    return (pps?r->get_time_last_pps():r->get_time_now()).to_ticks(RATE);
}
static void locked(const Radio& r){
    need(has(r->get_mboard_sensor_names(),"ref_locked")&&r->get_mboard_sensor("ref_locked").to_bool(),"External reference not locked");
    for(int k=0;k<2;k++)
        need(has(r->get_rx_sensor_names(k),"lo_locked") && r->get_rx_sensor("lo_locked",k).to_bool(),"Receiver LO not locked");
}
struct Rx {
    Radio r;
    uhd::rx_streamer::sptr stream;
    Dsp fft;
    std::ofstream out;
    double frequency;
    Rx(std::string sn,double mhz,double gain0,double gain1,const std::string& path):
        frequency(mhz){
        need(std::regex_match(sn,std::regex("[A-Za-z0-9]{1,24}")),"Need local USB serial");
        need(!std::filesystem::exists(path),"Existing output");
        r=uhd::usrp::multi_usrp::make("type=b200,master_clock_rate=25.6e6,serial="+sn);
        need(r->get_mboard_name().find("B210")!=std::string::npos && r->get_rx_num_channels()==2,"Require B210 two RX channels");
        r->set_clock_source("external");
        r->set_time_source("external");
        r->set_master_clock_rate(RATE);
        for(int k=0;k<2;k++){
            double gain=k?gain1:gain0;
            need(gain>=0 && gain<=60,"RX gain must be 0..60 dB");
            r->set_rx_rate(RATE,k);
            r->set_rx_antenna("RX2",k);
            r->set_rx_agc(false,k);
            r->set_rx_freq(mhz*1e6,k);
            r->set_rx_bandwidth(24e6,k);
            r->set_rx_gain(gain,k);
        }
        need(r->get_time_source(0)=="external" && r->get_clock_source(0)=="external","Clock source changed");
        for(int k=0;k<2;k++){
            need(std::abs(r->get_rx_freq(k)-mhz*1e6)<200 &&
                 std::abs(r->get_rx_rate(k)-RATE)<0.1 &&
                 std::abs(r->get_rx_bandwidth(k)-24e6)<1e5 &&
                 std::abs(r->get_rx_gain(k)-(k?gain1:gain0))<.51 &&
                 r->get_rx_antenna(k)=="RX2","Receiver configuration mismatch");
            std::cerr<<"RX "<<mhz<<" MHz ch"<<k<<" rate "<<r->get_rx_rate(k)<<" gain "<<r->get_rx_gain(k)<<" analog BW "<<r->get_rx_bandwidth(k)<<'\n';
        }
        std::this_thread::sleep_for(150ms);locked(r);
        uhd::stream_args_t a("sc16","sc16");a.channels={0,1};
        stream=r->get_rx_stream(a);need(stream->get_num_channels()==2,"No MIMO stream");
        out.exceptions(std::ios::badbit|std::ios::failbit);
        out.open(path);
        out<<"pps_start_ms,center_mhz,main_dbfs,ref_dbfs,residual_dbfs,explained_fraction,rail_samples,status\n"<<std::setprecision(9);
    }
    void capture(int duration,std::atomic_bool& cancel){
        uhd::stream_cmd_t start(uhd::stream_cmd_t::STREAM_MODE_START_CONTINUOUS);
        start.stream_now=false;start.time_spec=uhd::time_spec_t(2.0);
        uhd::stream_cmd_t stop(uhd::stream_cmd_t::STREAM_MODE_STOP_CONTINUOUS);
        stop.stream_now=true;
        auto main=std::make_unique<Samples>(),ref=std::make_unique<Samples>();
        try {
            std::vector<void*> ptrs(2);
            stream->issue_stream_cmd(start);
            for(int j=0;j<(duration-3)*1000;++j){
                need(!cancel,"Other receiver failed");
                size_t got=0;
                while(got<N){
                    ptrs[0]=main->data()+got;ptrs[1]=ref->data()+got;
                    uhd::rx_metadata_t md;
                    size_t n=stream->recv(ptrs,N-got,md,j==0?4.:1.,false);
                    need(md.error_code==uhd::rx_metadata_t::ERROR_CODE_NONE && n && md.has_time_spec && !md.out_of_sequence,
                         "RX overflow, discontinuity or missing timestamp; reduce load. No interpolation.");
                    need(md.time_spec.to_ticks(RATE)==2LL*RATE+j*(long long)N+(long long)got,"Timestamp gap, late start or duplicates");
                    got+=n;
                }
                const auto w=fft.one(*main,*ref);
                out<<2000+j<<','<<frequency<<',';
                if(w.valid)out<<db(w.main_power)<<','<<db(w.ref_power)<<','<<db(w.residual)<<','<<(1.-w.residual/w.main_power)<<",0,ok\n";
                else out<<",,,,"<<w.nearrail<<",rail_or_zero\n";
            }
            stream->issue_stream_cmd(stop);
            out.close();
            locked(r);
        }catch(...){
            cancel=true;
            try{stream->issue_stream_cmd(stop);}catch(...){}
            throw;
        }
    }
};
static void synchronize(Rx& a,Rx& b){
    long long pa=clock_tick(a.r,true),pb=clock_tick(b.r,true);
    auto before=HostClock::now();
    while(clock_tick(a.r,true)==pa || clock_tick(b.r,true)==pb){
        need(HostClock::now()-before<2300ms,"External PPS missing");
        std::this_thread::sleep_for(3ms);
    }
    // Bound polling latency with a second complete cycle.
    pa=clock_tick(a.r,true);pb=clock_tick(b.r,true);
    before=HostClock::now();
    for(;;){
        auto tick=HostClock::now();
        long long qa=clock_tick(a.r,true),qb=clock_tick(b.r,true);
        need(HostClock::now()-tick<120ms && HostClock::now()-before<1400ms,"PPS poll delay");
        if(qa!=pa && qb!=pb){
            need(std::llabs(qa-pa-RATE)<=1 && std::llabs(qb-pb-RATE)<=1,"Unstable PPS spacing");
            break;
        }
        std::this_thread::sleep_for(2ms);
    }
    auto epoch=HostClock::now();
    a.r->set_time_next_pps(uhd::time_spec_t(0.));
    b.r->set_time_next_pps(uhd::time_spec_t(0.));
    std::cout<<"ARM_PICO"<<std::endl;
    std::string ack;
    need(std::getline(std::cin,ack) && ack=="ARMED" && HostClock::now()-epoch<450ms,"Late/incomplete MCU arm");
    std::this_thread::sleep_until(epoch+1180ms);
    need(clock_tick(a.r,true)==0 && clock_tick(b.r,true)==0,"PPS did not reset both clocks");
    auto first=clock_tick(a.r),middle=clock_tick(b.r),last=clock_tick(a.r);
    need(first>0 && last<RATE/2 && last-first<RATE/10 && first-10<=middle && middle<=last+10,"Receiver times incompatible");
    // Python also checks that the first MCU packet arrives at this PPS, not the next one.
}
int main(int argc,char**argv){
    try{
        if(argc!=11){std::cerr<<"Use paired.py with both USB receivers, an RF81 timing witness and common PPS.\n";return 2;}
        int seconds=std::stoi(argv[1]);
        need(seconds>=10 && seconds<=600,"10..600 seconds");
        double cf1=std::stod(argv[4]),cf2=std::stod(argv[5]);
        need(cf1>=2410 && cf1<=2473.5 && cf2>=5735 && cf2<=5840,"20 MHz windows outside band");
        need(std::string(argv[2])!=argv[3],"Need distinct USB devices");
        std::string path=argv[10];
        Rx one(argv[2],cf1,std::stod(argv[6]),std::stod(argv[7]),path+"/24.partial");
        Rx two(argv[3],cf2,std::stod(argv[8]),std::stod(argv[9]),path+"/58.partial");
        synchronize(one,two);
        std::atomic_bool cancel{false};
        auto first=std::async(std::launch::async,[&]{one.capture(seconds,cancel);});
        auto second=std::async(std::launch::async,[&]{two.capture(seconds,cancel);});
        first.get();second.get();
        std::cout<<"RX_COMPLETE"<<std::endl;
        return 0;
    }catch(const std::exception& e){std::cerr<<"Stopped: "<<e.what()<<"\n";return 1;}
}
