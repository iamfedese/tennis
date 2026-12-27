#!/bin/sh
# Compiles the C++ simulation for the browser. Needs emscripten (em++).
set -e
cd "$(dirname "$0")/.."
em++ -std=c++17 -O3 -ffp-contract=off -fno-exceptions -fno-rtti -Icore/include core/src/sim.cpp core/wasm/bindings.cpp \
  -s STANDALONE_WASM=1 --no-entry -s INITIAL_MEMORY=1048576 -s TOTAL_STACK=262144 -o web/assets/tennis.wasm
ls -l web/assets/tennis.wasm
# The live cloth solver is separate: it is only for looks and never touches the match.
em++ -std=c++17 -O3 -msimd128 -ffast-math -fno-exceptions -fno-rtti core/cloth/cloth.cpp \
  -s STANDALONE_WASM=1 --no-entry -s INITIAL_MEMORY=67108864 -s ALLOW_MEMORY_GROWTH=1 -s TOTAL_STACK=262144 \
  -s EXPORTED_FUNCTIONS=_cl_bones,_cl_alloc,_cl_clear,_cl_add,_cl_positions,_cl_normals,_cl_reset,_cl_body,_cl_step -o web/assets/cloth.wasm
ls -l web/assets/cloth.wasm
