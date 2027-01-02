// The match is in metres with y up (right-handed). Unreal is in centimetres with z up (left-handed).
// Unreal X runs from player 0 toward player 1, Y to player 0's right, Z up.
#pragma once
#include "tennis/body_math.h"
#include "tennis/math.h"

namespace tennis {

constexpr float kCm = 100.f;
inline Vec3 toUnrealDir(Vec3 v) { return {-v.z, v.x, v.y}; }
inline Vec3 toUnrealPos(Vec3 v) { return toUnrealDir(v) * kCm; }
// Spin is an axis, so mirroring the space also flips it.
inline Vec3 toUnrealSpin(Vec3 w) { return toUnrealDir(w) * -1.f; }

// Where a body's left, up and front are in an Unreal space, to go there from the body's model space and back.
struct BodyAxes {
    body::V3 left{0, -1, 0}, up{0, 0, 1}, front{1, 0, 0};  // an actor facing its own X
    body::V3 place(const body::V3& v) const { return (left * v.x + up * v.y + front * v.z) * double(kCm); }
    body::V3 read(const body::V3& v) const { return body::V3{v.dot(left), v.dot(up), v.dot(front)} * (1 / double(kCm)); }
    body::Quat turn(const body::Quat& q) const {
        const body::V3 a = left * q.x + up * q.y + front * q.z;
        return {-a.x, -a.y, -a.z, q.w};
    }
};

}  // namespace tennis
