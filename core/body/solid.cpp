#include "solid.h"

namespace tennis::body {
namespace {
constexpr double kEasy = 7, kShy = 0.30, kGap = 0.012;

struct Point { double x, y, r; };
// Round the frame, across the strings, down the throat and shaft, then the handle and the hand on it.
struct Outline {
    Point p[38];
    Outline() {
        int n = 0;
        for (int i = 0; i < 20; ++i) {
            const double t = i / 20.0 * kPi * 2;
            p[n++] = {std::cos(t) * 0.125, 0.48 + std::sin(t) * 0.16, 0.011};
        }
        for (const Point& q : {Point{0, 0.48, 0.004}, {0.062, 0.48, 0.004}, {-0.062, 0.48, 0.004}, {0, 0.56, 0.004}, {0, 0.40, 0.004},
                               {0.055, 0.55, 0.004}, {-0.055, 0.55, 0.004}, {0.055, 0.41, 0.004}, {-0.055, 0.41, 0.004},
                               {0.045, 0.285, 0.013}, {-0.045, 0.285, 0.013}, {0.022, 0.23, 0.013}, {-0.022, 0.23, 0.013}, {0, 0.17, 0.013}, {0, 0.11, 0.013},
                               {0, 0.05, 0.02}, {0, 0, 0.036}, {0, -0.065, 0.02}})
            p[n++] = q;
    }
};
const Outline& outline() {
    static const Outline o;
    return o;
}
}  // namespace

void Solid::add(const V3& a, const V3& b, double ra, double rb, bool arm) {
    Part& o = s_[n_++];
    o.a = a, o.d = b - a, o.l = std::max(1e-6, o.d.lengthSq()), o.ra = ra, o.rb = rb, o.arm = arm;
}

void Solid::build(const V3* P, const Quat* W, double free) {
    n_ = 0;
    side = W[Spine1] * V3{1, 0, 0};
    const V3 up = W[Head] * V3{0, 1, 0};
    const auto L = [&](int b) { return P[bone(0, b)]; };
    const auto R = [&](int b) { return P[bone(1, b)]; };
    low = (L(UpLeg) + R(UpLeg)) * 0.5;
    for (double s : {0.062 * k, -0.062 * k}) add(low + side * s, P[Spine2] + side * (s * 1.1), 0.122 * k, 0.118 * k);
    add(mix(L(Arm), R(Arm), 0.18), mix(L(Arm), R(Arm), 0.82), 0.095 * k, 0.095 * k);
    add(P[Head] + up * (0.05 * k), P[Head] + up * (0.13 * k), 0.10, 0.10);
    for (int s : {0, 1}) {
        const V3 knee = P[bone(s, Leg)], ankle = P[bone(s, Foot)];
        add(P[bone(s, UpLeg)], knee, 0.118 * k, 0.088 * k);
        add(knee, ankle, 0.064 * k, 0.046 * k);
        add(ankle, W[bone(s, Foot)] * V3{0, -0.045, 0.15 * k} + ankle, 0.05, 0.045);
    }
    // never between the legs
    add(mix(L(UpLeg), L(Leg), 0.45), mix(R(UpLeg), R(Leg), 0.45), 0.085 * k, 0.085 * k);
    add(L(Leg), R(Leg), 0.07 * k, 0.07 * k);
    add(mix(L(Leg), L(Foot), 0.5), mix(R(Leg), R(Foot), 0.5), 0.04 * k, 0.04 * k);
    add(R(Arm), R(ForeArm), 0.055 * k, 0.046 * k, true);
    if (free > 0.02) {  // not the hand that holds the racket
        const double f = k * free;
        add(L(Arm), L(ForeArm), 0.055 * f, 0.046 * f, true);
        add(L(ForeArm), L(Hand), 0.044 * f, 0.036 * f, true);
    }
}

double Solid::depth(const V3& p, V3* dir, bool skipArms) const {
    double best = -9;
    for (int i = 0; i < n_; ++i) {
        const Part& o = s_[i];
        if (skipArms && o.arm) continue;
        const V3 x = p - o.a;
        const double t = std::min(1.0, std::max(0.0, x.dot(o.d) / o.l));
        const V3 e = x - o.d * t;
        const double l = e.length(), d = o.ra + (o.rb - o.ra) * t - l;
        if (d > best) {
            best = d;
            if (dir && l > 1e-6) *dir = {e.x / l, e.y / l, e.z / l};
        }
    }
    return best;
}

double Solid::racket(const V3& pos, const Quat& q) const {
    double worst = -9;
    for (const Point& o : outline().p) worst = std::max(worst, depth(q * V3{o.x, o.y, 0} + pos) + o.r);
    return worst;
}

double Solid::forearm(const V3& elbow, const V3& wrist, const V3& fingers, V3& out, double& along) const {
    double worst = -9;
    V3 dir;
    const double at[4][2] = {{0.15, 0.046}, {0.5, 0.042}, {0.95, 0.034}, {1.5, 0.026}};
    for (const auto& [t, r] : at) {
        V3 p = mix(elbow, wrist, std::min(t, 1.0));
        if (t > 1) p += fingers * 0.07;
        const double d = depth(p, &dir, true) + r * k;
        if (d > worst) worst = d, out = dir, along = std::min(t, 1.0);
    }
    return worst;
}

void Carry::step(const Solid& body, const V3& hand, Quat want, const Quat& hips, double most, double dt) {
    if (!on_) {
        on_ = true;
        q = want, h = {}, hand_ = hand, hips_ = hips;
        push(body, hand, 40);
        return;
    }
    q = (hips * inverse(hips_)) * q;  // it turns with the body
    hips_ = hips;
    want = route(body, hand, want);
    const double turn = std::min(angle(q, want), most * dt);
    const int n = int(std::min(14.0, 1 + std::ceil(std::max(turn / 0.09, distance(hand, hand_) / 0.05))));
    const V3 from = hand_;
    for (int i = 1; i <= n; ++i) {
        const double a = angle(q, want);
        if (a > 1e-5) q = slerp(q, want, std::min(1.0, turn / n / a));
        h *= std::exp(-9 * dt / n);
        push(body, mix(from, hand, double(i) / n), 7);
    }
    hand_ = hand;
}

// How much of the body lies on the way from one grip angle to another.
double Carry::blocked(const Solid& body, const V3& hand, const Quat& from, const Quat& to) const {
    double sum = 0;
    const double n = std::min(7.0, std::ceil(angle(from, to) / 0.3));
    for (int i = 1; i <= n; ++i) sum += std::max(0.0, body.racket(hand + h, slerp(from, to, i / (n + 1))) - 0.02);
    return sum;
}

// Straight there if nothing is in the way; otherwise first swing the head out, away from the body, then in again on the
// other side.
Quat Carry::route(const Solid& body, const V3& hand, const Quat& want) {
    const double straight = blocked(body, hand, q, want);
    if (straight < 0.01) {
        via_ = -1;
        return want;
    }
    V3 o = hand + h - body.low;
    o.y = 0;
    o = norm(o);
    const V3 y = q * V3{0, 1, 0};
    Quat best = want;
    double low = angle(q, want) + straight * 30;
    int next = -1;
    for (int i = 0; i < 9; ++i) {
        const double tilt[3] = {-0.9, 0, 0.8};
        const V3 d = norm(yaw((i % 3 - 1) * 0.9) * o + V3{0, tilt[i / 3], 0});
        const Quat m = between(y, d) * q;
        const double c = angle(q, m) + angle(m, want) + 30 * (blocked(body, hand, q, m) + blocked(body, hand, m, want)) - (i == via_ ? 0.5 : 0);
        if (c < low) low = c, best = m, next = i;
    }
    via_ = next;
    return best;
}

void Carry::push(const Solid& body, const V3& hand, int rounds) {
    V3 out;
    for (int k = 0; k < rounds; ++k) {
        double worst = 0;
        for (int j = body.secondHand > 0 ? -1 : 0; j < 38; ++j) {
            const Point o = j < 0 ? Point{0, body.secondHand, 0.04} : outline().p[j];  // the second hand is as solid as the first
            const V3 r = q * V3{o.x, o.y, 0};
            const double d = body.depth(r + hand + h, &out) + o.r + kGap;
            if (d <= 0) continue;
            worst = std::max(worst, d);
            const V3 c = cross(r, out);
            const double l = d / (kShy + kEasy * c.lengthSq()) * 0.9, turn = kEasy * l * c.length();
            h += out * (kShy * l);
            if (turn > 1e-6) q = axisAngle(norm(c), std::min(turn, 0.25)) * q;
        }
        if (worst < 0.002) return;
    }
}

}  // namespace tennis::body
