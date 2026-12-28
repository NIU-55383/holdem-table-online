# Run in the extracted Rapfi/ directory. Same SSE4.1 core as the release,
# without the optional data generation and training commands.
CPPFLAGS := -DNDEBUG -DUSE_SSE -DMULTI_THREADING \
    -Iexternal/cpptoml/include -Iexternal/cxxopts/include \
    -Iexternal/lz4/include -Iexternal/simde/include
CFLAGS := -O3 -msse4.1
CXXFLAGS := $(CFLAGS) -std=gnu++17 -pthread
LDLIBS := -pthread -latomic

CORE := main.cpp config.cpp internalConfig.cpp command/argutils.cpp command/benchmark.cpp \
    command/command.cpp command/gomocup.cpp eval/eval.cpp eval/evaluator.cpp \
    eval/mix9svqnnue.cpp eval/mix10nnue.cpp \
    $(wildcard core/*.cpp database/*.cpp game/*.cpp search/*.cpp search/ab/*.cpp search/mcts/*.cpp)

rapfi-linux-local: $(CORE:.cpp=.o) external/lz4/src/lz4_all.o external/lz4/src/xxhash.o
	$(CXX) -o $@ $^ $(LDLIBS)
