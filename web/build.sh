#!/bin/sh
# Compiles the C++ simulation for the browser. Needs emscripten (em++).
set -e
cd "$(dirname "$0")/.."
em++ -std=c++17 -O3 -ffp-contract=off -fno-exceptions -fno-rtti -Icore/include core/src/sim.cpp core/wasm/bindings.cpp \
  -s STANDALONE_WASM=1 --no-entry -s INITIAL_MEMORY=1048576 -s TOTAL_STACK=262144 -o web/assets/tennis.wasm
ls -l web/assets/tennis.wasm
