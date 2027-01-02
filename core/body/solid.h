// The player's body as a handful of rounded shapes, clothes included, so the racket and the arms can be kept outside it.
#pragma once
#include "tennis/body.h"

namespace tennis::body {

class Solid {
public:
    explicit Solid(double legLength) : k(legLength / 0.92) {}
    // joints and bone rotations in model space; free: 1 when the left hand is off the racket
    void build(const V3* P, const Quat* W, double free);
    // How deep a point lies inside the body (negative: how far outside). dir: the way out.
    double depth(const V3& p, V3* dir = nullptr, bool skipArms = false) const;
    // Deepest point of a racket held like this.
    double racket(const V3& pos, const Quat& q) const;
    // Deepest point of a forearm and its hand. along: how far down the arm that is.
    double forearm(const V3& elbow, const V3& wrist, const V3& fingers, V3& out, double& along) const;

    double k;
    double secondHand = 0;  // where on the handle the left hand holds, 0: it does not
    V3 side, low;           // the player's left, and the middle of the hips

private:
    struct Part { V3 a, d; double l, ra, rb; bool arm; };
    void add(const V3& a, const V3& b, double ra, double rb, bool arm = false);
    Part s_[24];
    int n_ = 0;
};

// Carries the racket from where it was to where the stroke wants it, sliding round the body instead of through it.
// The racket can turn about the hand (easily) and push the hand away (reluctantly).
class Carry {
public:
    // hand: where the racket's origin belongs; want: its rotation; most: how fast it may turn, rad/s
    void step(const Solid& body, const V3& hand, Quat want, const Quat& hips, double most, double dt);
    void push(const Solid& body, const V3& hand, int rounds);
    void reset() { on_ = false; }

    Quat q;
    V3 h;  // how far the hand had to give way

private:
    double blocked(const Solid& body, const V3& hand, const Quat& from, const Quat& to) const;
    Quat route(const Solid& body, const V3& hand, const Quat& want);
    V3 hand_;
    Quat hips_;
    bool on_ = false;
    int via_ = -1;
};

}  // namespace tennis::body
