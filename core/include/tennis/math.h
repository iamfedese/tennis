// Deterministic maths. Only + - * / and sqrt are used, all of which IEEE-754
// requires to be exactly rounded, so every platform (PC, console, phone, wasm)
// computes bit-identical matches. That is what makes rollback netcode and
// input-only replays possible. Never call libm trig from the simulation.
#pragma once
#include <cmath>
#include <cstdint>

namespace tennis {

struct Vec3 {
    float x = 0, y = 0, z = 0;
};
inline Vec3 operator+(Vec3 a, Vec3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline Vec3 operator-(Vec3 a, Vec3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline Vec3 operator*(Vec3 a, float s) { return {a.x * s, a.y * s, a.z * s}; }
inline Vec3 cross(Vec3 a, Vec3 b) {
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline float length(Vec3 a) { return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
inline float hypot2(float x, float z) { return std::sqrt(x * x + z * z); }
inline float absf(float a) { return a < 0 ? -a : a; }
inline float minf(float a, float b) { return a < b ? a : b; }
inline float maxf(float a, float b) { return a > b ? a : b; }
inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
inline float lerpf(float a, float b, float t) { return a + (b - a) * t; }
inline float signf(float a) { return a < 0 ? -1.f : 1.f; }

// xorshift32: small, serialisable, identical everywhere.
struct Rng {
    uint32_t s = 0x9E3779B9u;
    uint32_t next() {
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        return s;
    }
    float unit() { return float(next() >> 8) * (1.f / 16777216.f); }  // [0,1)
    float bell() { return (unit() + unit() + unit()) * (2.f / 3.f) - 1.f; }  // (-1,1), centre-weighted
};

}  // namespace tennis
