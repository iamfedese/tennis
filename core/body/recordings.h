#pragma once
#include <array>
#include "tennis/body.h"

namespace tennis::body {

// A recorded pose: 51 numbers that do not depend on the skeleton it will be shown on. See tools/motion/build_strokes.py.
enum PoseAt : int { kHips = 3, kChest = 7, kHead = 11, kRacket = 15, kTwo = 47, kGrip = 48, kPoseSize = 51 };
constexpr int kArm[2] = {19, 25}, kKnee[2] = {31, 34}, kFoot[2] = {37, 42}, kDown[2] = {49, 50};
struct Moment : std::array<double, kPoseSize> {
    Moment();
    Quat q(int o) const { return {(*this)[o], (*this)[o + 1], (*this)[o + 2], (*this)[o + 3]}; }
    V3 v(int o) const { return {(*this)[o], (*this)[o + 1], (*this)[o + 2]}; }
    void set(int o, const Quat& q) { (*this)[o] = q.x, (*this)[o + 1] = q.y, (*this)[o + 2] = q.z, (*this)[o + 3] = q.w; }
    void set(int o, const V3& v) { (*this)[o] = v.x, (*this)[o + 1] = v.y, (*this)[o + 2] = v.z; }
    void turn(int o, const Quat& by) { set(o, by * q(o)); }
};
// Blends a toward b, upper and lower body separately.
void blend(Moment& a, const Moment& b, double upper, double lower);

enum Kind : int { kForehand, kBackhand, kServe, kReady, kIdle, kSmash, kFVolley, kBVolley, kSlice, kChop, kKinds };
extern const char* const kKindNames[kKinds];

struct Clip {
    int kind = 0;
    bool loop = false;
    double t0 = 0, t1 = 0, release = 0, rate = 100;
    int n = 0;
    std::vector<float> d;
    void sample(double t, Moment& out) const;
};

enum Gait : int { kWalk, kJog, kRun, kBack, kShuffleL, kShuffleR, kGaits };
constexpr int kGaitBones = 22;     // hips to head, then shoulder to toe on each side
constexpr int gaitBone(int i) { return i < 6 ? i : i < 14 ? bone(0, i - 6) : bone(1, i - 14); }
struct Cycle {
    double speedX = 0, speedZ = 0, time = 1;
    std::vector<double> hip;
    std::vector<uint8_t> contact[2];
    std::vector<int16_t> q;
};

struct Recordings::Data {
    int frames = 0;
    Cycle gait[kGaits];
    V3 limb[2][5];                 // which way arm, forearm, hand, thigh and shin point in the recordings' own rest pose
    std::vector<Clip> by[kKinds];
};

}  // namespace tennis::body
