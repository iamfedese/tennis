// The match is in metres with y up (right-handed). Unreal is in centimetres with z up (left-handed).
// Unreal X runs from player 0 toward player 1, Y to player 0's right, Z up.
#pragma once
#include "tennis/math.h"

namespace tennis {

constexpr float kCm = 100.f;
inline Vec3 toUnrealDir(Vec3 v) { return {-v.z, v.x, v.y}; }
inline Vec3 toUnrealPos(Vec3 v) { return toUnrealDir(v) * kCm; }
// Spin is an axis, so mirroring the space also flips it.
inline Vec3 toUnrealSpin(Vec3 w) { return toUnrealDir(w) * -1.f; }

}  // namespace tennis
