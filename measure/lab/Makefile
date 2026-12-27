CXX ?= g++
CXXFLAGS ?= -O3 -march=native -Wall -Wextra -std=c++17
all: dual check_dsp
dual: dual.cpp dsp.hpp
	$(CXX) $(CXXFLAGS) dual.cpp -o dual -luhd -lfftw3f -pthread
check_dsp: check_dsp.cpp dsp.hpp
	$(CXX) $(CXXFLAGS) check_dsp.cpp -o check_dsp -lfftw3f -pthread
check: check_dsp
	./check_dsp
