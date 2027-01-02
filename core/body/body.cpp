// Every frame:
//   1. the recorded running, shuffling or ready bounce that matches how the player really moves
//   2. the recorded stroke, whole body, run so that its own moment of contact is the match's moment of contact
//   3. small corrections, solved ahead of time for the moment of contact: step, bend, and swing the arm higher or lower
//      until the strings meet the ball exactly where the match says; feet on the ground stay where they are
//   4. racket and arms kept outside the body
// web/src/anim.js is the same thing for the browser; web/test/body.mjs checks that the two still agree.
#include "tennis/body.h"

#include <cstring>

#include "grip.h"
#include "recordings.h"
#include "solid.h"

namespace tennis::body {
namespace {
constexpr double kGripToSweet = 0.48;
constexpr double kHeel = 0.027;      // the end of the handle sits in the heel of the hand
constexpr double kBounce = 0.66;     // seconds from one bounce of the ball before serving to the next
constexpr double kStroll = -1.25;    // which way a server faces while walking along the baseline
constexpr double kSideOn = -0.95;    // a server stands side-on, belly toward the net post
constexpr int L = 0, R = 1, kSides[2] = {L, R};
const V3 kUp{0, 1, 0}, kX{1, 0, 0}, kZ{0, 0, 1};
const V3 kServeAt{-0.14, 2.62, 0.55};

const char* const kCentreNames[] = {"Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"};
const char* const kSideNames[] = {"Shoulder", "Arm", "ForeArm", "Hand", "UpLeg", "Leg", "Foot", "ToeBase"};
const char* const kFingerNames[] = {"Index", "Middle", "Ring", "Pinky", "Thumb"};

double heading(const V3& v) { return std::atan2(v.x, v.z); }
}  // namespace

int parentOf(int b) {
    if (b < kFirstSide) return b - 1;
    const int s = (b - kFirstSide) / kPerSide, k = (b - kFirstSide) % kPerSide;
    if (k == Shoulder) return Spine2;
    if (k == UpLeg) return Hips;
    if (k < kFirstFinger) return b - 1;
    return (k - kFirstFinger) % 3 == 0 ? bone(s, Hand) : b - 1;
}

std::string nameOf(int b) {
    if (b < kFirstSide) return kCentreNames[b];
    const int k = (b - kFirstSide) % kPerSide;
    const std::string side = b < bone(1, 0) ? "Left" : "Right";
    if (k < kFirstFinger) return side + kSideNames[k];
    return side + "Hand" + kFingerNames[(k - kFirstFinger) / 3] + char('1' + (k - kFirstFinger) % 3);
}

Style styleOf(const std::string& p) {
    const struct { const char* name; Style s; } known[] = {
        {"velasco", {0, 0, 0, 0}}, {"osei", {2, 1, 1, 1}}, {"arato", {1, 1, 2, 2}}, {"dahlgren", {3, 0, 1, 0}},
        {"lindqvist", {0, 1, 0, 1}}, {"moreau", {1, 0, 2, 2}}, {"okafor", {2, 0, 1, 1}}, {"tanaka", {3, 1, 0, 0}}};
    for (const auto& k : known)
        if (p == k.name) return k.s;
    return {};
}

void Snapshot::read(const MatchState& m, const View& v, int who) {
    const Player& p = m.pl[who];
    const View::Body& b = v.body[who];
    const Ball& ball = m.ball;
    side = who ? -1 : 1;
    x = b.x, z = b.z, vx = b.vx, vz = b.vz;
    phase = p.phase, stroke = p.stroke, button = p.button;
    phaseT = b.phaseT, ttc = b.timeToContact;
    stanceX = p.stanceX, stanceZ = p.stanceZ;
    contact = {p.contact.x, p.contact.y, p.contact.z};
    toServe = m.phase == PointPhase::PreServe && m.score.server == who;
    // The ball will still be in the air when it is met: decided once, when the player commits to the stroke.
    volley = ball.bounces == 0 && !ball.isServe && ball.live && side * contact.z < side * double(m.landing.z) - 0.25 && stroke != Stroke::Overhead;
    if (phase == PlayerPhase::Commit && was_ == PlayerPhase::Commit) volley = volleyWas_;
    volleyWas_ = volley, was_ = phase;
    const Expected e = expectHit(m, who);
    soon.on = e.ok, soon.volley = e.volley, soon.ttc = e.time + v.ago, soon.stroke = e.stroke;
    soon.contact = {e.contact.x, e.contact.y, e.contact.z};
    if (phase == PlayerPhase::Toss)
        serveContact = {v.ball.x + ball.v.x * ttc, v.ball.y + ball.v.y * ttc - 4.9 * ttc * ttc, v.ball.z + ball.v.z * ttc};
    const bool over = m.phase == PointPhase::PointOver || m.phase == PointPhase::MatchOver;
    mood = over && m.phaseT > 0.45f && m.pointWinner >= 0 ? (m.pointWinner == who ? 1 : -1) : 0;
    big = m.phase == PointPhase::MatchOver;
    idle = false;
}

struct Mover::Impl {
    struct Limb { double a, b; Quat iu, il; };
    struct HandFrame { Quat frame; Grip hold; V3 across, palm, fin, thumb; double sign; };
    struct FootState { V3 pos, lp, err; double yaw = 0, ly = 0, ey = 0, t = 1, pitch = 0, stepUp = 0, x = 0, z = 0; bool locked = false, init = false, placed = false; };
    struct Swing { V3 v, base; double used = 0; };
    struct Act {
        bool on = false;
        int kind = 0;
        const Clip* clip = nullptr;
        double tau = 0, w = 0, age = 0, rate = 1, drop = 0, lift = 0, blend = 0;
        V3 O, axis{1, 0, 0}, err, at;
        bool has = false, hit = false, gone = false;
    };
    struct Plan { bool on = false, swing = false, toss = false, has = false; int kind = 0; double eta = 0, phaseT = 0; V3 at; };

    // ---- the body --------------------------------------------------------------------------------------------------
    const Recordings::Data& rec;
    V3 off[kBones], P[kBones];
    Quat W[kBones], fingers[2][5][3], roll[2];
    Limb arm[2], leg[2];
    HandFrame hand[2];
    V3 twistAxis[2];
    bool hasRoll;
    double legLen, ankle, midHip;
    Quat align[2][5];
    double seat[kGaits], acc[kGaitBones][4];
    const Clip* mine[kKinds];
    double coil = 0;
    Moment stance;
    Solid solid;
    Carry racket;

    // ---- what carries over from one frame to the next ------------------------------------------------------------------
    Moment P0, L0, S0, S1, T0, T1, S1b, out;
    FootState foot[2];
    Swing swing[2];
    V3 keep[2], pole[2];
    Act act, old;
    V3 lastV, accel, look{0, 1.2, 8}, fix, leftOff, racketPos, wristL, leftHand, root;
    Quat racketQ, carried[2], headQ;
    double phase, time, turn = 0, loco = 0, oldW = 0, lunge = 0, lungeX = 1, dt = 0, split = 9, moodW = 0, sink = 0, plant = 1, wound = 0;
    double ready = 0, dribble = -1, dw = 0, wasU = 1, onRacket = 0, holding = 0, curl = 0, spd = 0, c = 1, ahead = -1;
    double faceNext, faceT = 9;
    Rng rng;
    bool stroll = false, diving = false, wasServe = false, hasCarried = false, hasHead = false, hasCurl = false;
    Pose pose;

    Impl(const Skeleton& sk, const Recordings& r, Style style, double start, double breath)
        : rec(r.data()), hasRoll(sk.foreArmRoll), legLen(sk.rest[bone(L, UpLeg)].y - sk.rest[bone(L, Foot)].y), solid(legLen), phase(start), time(breath * 10), faceNext(1 + start * 3) {
        const V3* rest = sk.rest;
        for (int b = 0; b < kBones; ++b) {
            const int p = parentOf(b);
            off[b] = p < 0 ? rest[b] : rest[b] - rest[p];
            P[b] = rest[b];
        }
        ankle = rest[bone(L, Foot)].y;
        midHip = rest[Hips].y - rest[bone(L, UpLeg)].y;
        for (int s : kSides) {
            arm[s] = limb(rest[bone(s, Arm)], rest[bone(s, ForeArm)], rest[bone(s, Hand)], false);
            leg[s] = limb(rest[bone(s, UpLeg)], rest[bone(s, Leg)], rest[bone(s, Foot)], true);
            // line the recordings' own rest pose up with this body's
            const int from[5] = {Arm, ForeArm, Hand, UpLeg, Leg};
            for (int i = 0; i < 5; ++i) {
                const V3 to = i == 2 ? rest[finger(s, 1, 0)] : rest[bone(s, from[i] + 1)];
                align[s][i] = between(norm(to - rest[bone(s, from[i])]), rec.limb[s][i]);
            }
            HandFrame& H = hand[s];
            const V3 w = rest[bone(s, Hand)];
            H.fin = norm(rest[finger(s, 1, 0)] - w);
            H.across = norm(rest[finger(s, 0, 0)] - rest[finger(s, 3, 0)]);
            H.palm = norm(cross(H.fin, H.across) * (s == R ? -1 : 1));
            H.hold = makeGrip(rest, s);
            H.frame = inverse(basis(H.hold.along, H.palm));
            H.sign = (axisAngle(H.across, 0.5) * H.fin).dot(H.palm) > 0 ? 1 : -1;  // fingers bend toward the palm
            H.thumb = norm(cross(norm(rest[finger(s, 4, 2)] - rest[finger(s, 4, 0)]), H.palm * 0.8 + H.across * -0.55 + H.fin * 0.35));
            twistAxis[s] = norm(rest[bone(s, Hand)] - rest[bone(s, ForeArm)]);
            keep[s] = norm(V3{s == L ? 0.5 : -0.5, -0.8, -0.35});
        }
        // the lowest ankle of each running cycle must sit at this body's ankle height
        for (int g = 0; g < kGaits; ++g) {
            double low = 1e9;
            for (int i = 0; i < rec.frames; ++i) {
                const double h = sampleGait(g, double(i) / rec.frames, 1, true) * legLen;
                readGait(Quat{});
                for (int s : kSides)
                    low = std::min(low, h + midHip + (W[Hips] * off[bone(s, UpLeg)]).y + (W[bone(s, UpLeg)] * off[bone(s, Leg)]).y + (W[bone(s, Leg)] * off[bone(s, Foot)]).y);
            }
            seat[g] = ankle - low;
        }
        for (Quat& q : W) q = Quat{};
        const int pick[kKinds] = {style.forehand, style.backhand, style.serve, style.ready, style.ready, 0, 0, 0, 0, 0};
        for (int k = 0; k < kKinds; ++k) mine[k] = &rec.by[k][size_t(pick[k]) % rec.by[k].size()];
        Moment m;
        mine[kServe]->sample(mine[kServe]->release - 0.1, m);
        coil = std::min(0.0, kSideOn - heading(m.q(kHips) * kZ));
        coiled(m, 1);
        stance = m;  // where the server stands until the ball goes up
    }

    static Limb limb(const V3& A, const V3& E, const V3& H, bool isLeg) {
        const V3 d = norm(H - A), up = E - A, lo = H - E;
        V3 pole = isLeg ? kZ : up - d * up.dot(d);
        if (pole.length() < 0.01) pole = kZ * -1 + d * d.z;  // an arm that rests straight: its elbow is at the back
        pole = norm(pole);
        const V3 n = norm(cross(d, pole));
        return {up.length(), lo.length(), inverse(basis(up, n)), inverse(basis(lo, n))};
    }

    void cut() {
        for (FootState& f : foot) f.init = f.locked = f.placed = false;
        lastV = accel = leftOff = {};
        act.on = old.on = hasCarried = false;
        racket.reset();
        for (Swing& s : swing) s.v = {};
        wound = lunge = 0;
    }

    // ---- skeleton ------------------------------------------------------------------------------------------------
    void fk(int b) {
        const int p = parentOf(b);
        if (p >= 0) P[b] = W[p] * off[b] + P[p];
    }
    void fk(int s, int b) { fk(bone(s, b)); }

    void ik(const Limb& l, int a, const V3& target, const V3& bendTo) {
        const V3 S = P[a], to = target - S;
        const double dist = clamp(to.length(), std::abs(l.a - l.b) + 0.01, (l.a + l.b) * 0.999);
        const V3 d = norm(to), n = norm(cross(d, bendTo)), p = cross(n, d);
        const double ca = clamp((l.a * l.a + dist * dist - l.b * l.b) / (2 * l.a * dist), -1, 1), sa = std::sqrt(1 - ca * ca);
        const V3 up = d * ca + p * sa, lo = norm(S + d * dist - (S + up * l.a));
        W[a] = basis(up, n) * l.iu;
        W[a + 1] = basis(lo, n) * l.il;
    }
    void armIk(int s, const V3& target) {
        ik(arm[s], bone(s, Arm), target, pole[s]);
        fk(s, ForeArm);
    }

    // Collarbone and shoulder blade follow the arm: about a third of the way up, much less down.
    void clavicle(int s, const V3& T, double w) {
        const V3 S = P[bone(s, Shoulder)], A = P[bone(s, Arm)], from = norm(A - S);
        V3 to = norm(T - A);
        to = norm(mix(to, from, to.dot(W[Spine2] * kUp) > 0 ? 0.62 : 0.86));
        W[bone(s, Shoulder)] = slerp(Quat{}, between(from, to), w) * W[bone(s, Shoulder)];
        fk(s, Arm);
    }

    // The shoulder goes with the hand before the arm ever runs out.
    void stretch(int s, const V3& T) {
        V3 d = T - P[bone(s, Arm)];
        const double over = d.length() - (arm[s].a + arm[s].b) * 0.985;
        if (over <= 0) return;
        d = norm(d);
        const V3 from = norm(P[bone(s, Arm)] - P[bone(s, Shoulder)]), to = norm(mix(from, d, std::min(0.5, over * 2.2)));
        W[bone(s, Shoulder)] = between(from, to) * W[bone(s, Shoulder)];
        fk(s, Arm);
    }

    // The forearm rolls with the hand: half of the wrist's twist belongs to the bones below the elbow.
    void twist(int s) {
        Quat& fore = W[bone(s, ForeArm)];
        const V3 ax = twistAxis[s];
        Quat d = inverse(fore) * W[bone(s, Hand)];
        if (d.w < 0) d = {-d.x, -d.y, -d.z, -d.w};
        const double a = 2 * std::atan2(d.x * ax.x + d.y * ax.y + d.z * ax.z, d.w);
        fore = fore * axisAngle(ax, a * (hasRoll ? 0.12 : 0.4));
        roll[s] = hasRoll ? axisAngle(ax, clamp(a * 0.82, -2.2, 2.2)) : Quat{};
    }

    // ---- choosing and timing the stroke --------------------------------------------------------------------------------
    V3 toModel(const V3& v) const { return {(v.x - root.x) * c, v.y, (v.z - root.z) * c}; }

    // What is coming, as soon as a real player could read it.
    Plan plan(const Snapshot& s) const {
        Plan p;
        const bool dive = s.phase == PlayerPhase::Dive, commit = s.phase == PlayerPhase::Commit || dive;
        if (commit || (s.soon.on && (s.phase == PlayerPhase::Free || s.phase == PlayerPhase::Armed || s.phase == PlayerPhase::Follow))) {
            const Stroke side = commit ? s.stroke : s.soon.stroke;
            const bool volley = commit ? s.volley : s.soon.volley, low = (s.button == 2 && (commit || s.phase == PlayerPhase::Armed)) || dive;
            const double eta = commit ? s.ttc : s.soon.ttc;
            if (!commit && eta > 1.25) return p;
            p.kind = side == Stroke::Overhead ? kSmash
                     : volley                 ? (side == Stroke::Forehand ? kFVolley : kBVolley)
                     : side == Stroke::Forehand ? (low ? kChop : kForehand)
                                                : (low ? kSlice : kBackhand);
            p.on = true, p.eta = eta, p.swing = p.has = commit;
            if (commit) {  // where will the feet be when it arrives?
                double dx = s.stanceX - s.x, dz = s.stanceZ - s.z;
                const double d = std::hypot(dx, dz), far = 4.6 * eta;
                if (d > far) dx *= far / d, dz *= far / d;
                p.at = toModel({s.contact.x - dx, s.contact.y, s.contact.z - dz});
            }
        } else if (s.phase == PlayerPhase::Toss) {
            p.on = p.has = true, p.kind = kServe, p.swing = s.ttc > 0, p.toss = !p.swing, p.phaseT = s.phaseT;
            p.eta = p.swing ? s.ttc : std::max(1.24 - s.phaseT, 0.2);
            p.at = p.swing ? toModel(s.serveContact) : kServeAt;
        }
        return p;
    }

    void begin(int kind, double eta) {
        const Act was = act;
        if (was.on) old = was, oldW = was.w;
        act = Act{};
        act.on = true, act.kind = kind, act.clip = mine[kind], act.blend = clamp(eta * 0.45, 0.07, 0.24);
        if (was.on && !was.hit && was.kind != kServe && kind != kServe) act.tau = was.tau, act.blend = clamp(eta * 0.6, 0.07, 0.2);  // changed our mind: same moment, different stroke
        else act.tau = std::max(act.clip->t0, -(eta > 0.8 ? eta : std::min(0.8, eta * 1.8)));
    }

    void stroke(const Plan& p) {
        if (p.on && p.kind == kServe) {
            if (!act.on || act.kind != kServe || act.hit) begin(kServe, 1.2), act.tau = act.clip->release - 0.42, act.blend = 0.3;
        } else if (p.on && (!act.on || (act.hit && (act.tau > 0.42 || (p.swing && p.eta < 0.5))) || (!act.hit && act.kind != p.kind && act.tau < -0.10)))
            begin(p.kind, p.eta);
        Act& a = act;
        if (a.on) {
            a.age += dt;
            if (!a.hit && p.on) {
                a.gone = false;
                if (p.toss && p.phaseT < 0.3) a.rate = clamp((a.clip->release - a.tau) / std::max(0.3 - p.phaseT, 0.01), 0.3, 2);
                else {
                    const double to = p.toss ? -0.28 : 0;  // wait in the trophy position for the decision
                    const double want = (to - a.tau) / std::max(p.eta + to, 0.004);
                    a.rate = p.toss ? damp(a.rate, clamp(want, 0.12, 1.6), 14, dt) : clamp(want, 0.15, 2.6);
                }
                a.tau = std::min(a.tau + dt * a.rate, p.toss ? -0.16 : -0.0005);
                if (p.has) a.at = p.at, a.has = true;
            } else if (a.hit) a.rate = damp(a.rate, 1, 6, dt), a.tau += dt * a.rate;
            else a.gone = true, a.rate = damp(a.rate, 0.25, 8, dt), a.tau = std::min(a.tau + dt * a.rate, -0.15);
            const double end = a.clip->t1, from = a.kind == kServe ? 0.55 : spd > 2 ? 0.34 : end - 0.42, till = a.kind == kServe ? 1.0 : spd > 2 ? 0.72 : end - 0.04;
            const double left = a.hit ? 1 - smooth(from, till, a.tau) : 1;
            if (a.gone) {
                a.w = std::max(0.0, a.w - dt / 0.35);
                if (a.w == 0) a.on = false;
            } else if (left < 1) {
                a.w = std::min(a.w, left);
                if (a.w < 0.004) a.on = false;
            } else a.w = std::min(1.0, std::max(a.w, smooth(0, a.blend, a.age)));
        }
        if (old.on) {
            old.tau += dt * old.rate;
            oldW = act.on ? old.w * (1 - act.w) : std::max(0.0, oldW - dt / 0.2);
            if (oldW < 0.01 || (act.on && act.w > 0.99)) old.on = false;
        }
    }

    // ---- poses -----------------------------------------------------------------------------------------------------
    // The whole body turned away from the net around the front foot; it unwinds into the ball.
    void coiled(Moment& p, double k) const {
        const double a = coil * k;
        if (a > -1e-3) return;
        const Quat q = yaw(a);
        const int F = kFoot[L];
        const double x = p[F], z = p[F + 2];
        for (int o : {kHips, kChest, kHead, kRacket}) p.turn(o, q);
        for (int s : kSides) {
            for (int o : {kArm[s], kArm[s] + 3, kKnee[s]}) p.set(o, q * p.v(o));
            const int o = kFoot[s];
            const V3 v = q * V3{p[o], 0, p[o + 2]};
            p[o] = v.x, p[o + 2] = v.z, p[o + 3] += a;
        }
        p[0] += (x - p[F]) * legLen, p[1] += (z - p[F + 2]) * legLen;
    }

    // The recorded pose at a moment of the stroke, already stepping, bending and reaching for this ball.
    void corrected(const Act& a, double tau, Moment& m) const {
        a.clip->sample(tau, m);
        const bool big = a.kind == kServe || a.kind == kSmash;
        if (a.kind == kServe) coiled(m, 1 - smooth(-0.52, -0.10, tau));
        const double e = smooth(big ? -0.22 : -0.5, -0.03, tau) * (1 - smooth(0.06, big ? 0.3 : 0.5, tau)), b = smooth(-0.62, -0.06, tau) * (1 - smooth(0.12, 0.8, tau));
        m[0] += a.O.x * b, m[1] += a.O.z * b;
        const double d = a.drop * b / legLen;
        m[2] -= d;
        if (d <= 0 && big) for (int s : kSides) m[kFoot[s] + 1] -= d;
        if (std::abs(a.lift) > 1e-3) {
            const Quat q = axisAngle(a.axis, a.lift * e), part = axisAngle(a.axis, a.lift * e * 0.28);
            m.turn(kChest, part), m.turn(kRacket, q);
            for (int o : {0, 3}) m.set(kArm[R] + o, q * m.v(kArm[R] + o)), m.set(kArm[L] + o, part * m.v(kArm[L] + o));
        }
    }

    // Between points: the racket carried in one hand beside the leg, the other arm loose. low = 1: beaten, racket left to hang.
    void standing(Moment& I, double low) const {
        const Quat F = yaw(heading(I.q(kChest) * kZ));
        const auto dir = [&](double x, double y, double z) { return F * norm(V3{x, y, z}); };
        const auto m = [&](double a, double b) { return a + (b - a) * low; };
        const double sway = std::sin(time * 1.1) * 0.02;
        I.set(kArm[R], dir(-0.25, -0.96, m(-0.06, -0.02) + sway)), I.set(kArm[R] + 3, dir(-0.16, -0.93, m(0.36, 0.20) + sway));
        I.set(kRacket, basis(dir(m(-0.10, -0.06), m(-0.62, -0.93), m(0.78, 0.36) + sway * 2), dir(0.98, -0.05, 0.10)));
        I.set(kArm[L], dir(0.24, -0.96, 0.02 - sway)), I.set(kArm[L] + 3, dir(0.10, -0.95, 0.28 - sway));
        I[kTwo] = 0;
    }

    // Before the serve. down = 1: bent over the bouncing ball, racket arm hanging loose behind, strings trailing. down = 0:
    // up again, ball against the strings, racket pointing where the serve will go. push: the hand sends the ball down.
    void address(Moment& I, double down, double push) {
        I = stance;
        const double th = kSideOn, br = std::sin(time * 1.5) * 0.012;
        const Quat F = yaw(th);
        const auto dir = [&](double x, double y, double z) { return F * norm(V3{x, y, z}); };
        const auto turnTo = [&](Moment& p, int o, double y, double x) { p.set(o, yaw(th + y) * axisAngle(kX, x)); };
        Moment& D = T1;
        D = I;
        turnTo(I, kHips, 0.06, 0.05), turnTo(I, kChest, 0.20, 0.17 + br), turnTo(I, kHead, 0.6, 0.1);
        I[2] = 0.975;
        I.set(kArm[R], dir(-0.16, -0.95, 0.20)), I.set(kArm[R] + 3, dir(0.42, -0.14 + br, 0.88));
        I.set(kRacket, basis(dir(0.76, 0.26, 0.60), dir(0.62, -0.25, -0.70)));
        I.set(kArm[L], dir(0.22, -0.90, 0.36)), I.set(kArm[L] + 3, dir(0.10, 0.05, 0.95));
        I[kTwo] = 1, I[kGrip] = 0.30;
        if (down < 0.01) return;
        turnTo(D, kHips, 0, 0.30 + 0.02 * push), turnTo(D, kChest, -0.16, 0.66 + 0.06 * push), turnTo(D, kHead, 0, 0.85);
        D[2] = 0.955 - 0.012 * push, D[0] -= 0.05 * std::sin(th), D[1] -= 0.05 * std::cos(th);
        for (int s : kSides) D[kFoot[s]] += 0.05 * std::sin(th) / legLen, D[kFoot[s] + 2] += 0.05 * std::cos(th) / legLen;  // hips go back, feet stay
        D.set(kArm[L], dir(0.06, -0.96, 0.22 + 0.05 * push)), D.set(kArm[L] + 3, dir(0.02, -0.50 - 0.45 * push, 0.72 - 0.42 * push));
        const double sway = std::sin(time * 2.1) * 0.03 + 0.04 * push;
        D.set(kArm[R], dir(-0.40, -0.70, -0.60 - sway)), D.set(kArm[R] + 3, dir(-0.24, -0.72, -0.62 - sway));
        D.set(kRacket, basis(dir(-0.16, -0.97, -0.08 - sway * 1.5), dir(0.96, -0.12, -0.10)));
        D[kTwo] = 0;
        blend(I, D, down, down);
    }

    // Fist pump; after a big point the fist goes up instead. Laid out from the chest, so it holds whichever way the player stands.
    void cheer(Moment& I, bool big) const {
        const double u = std::fmod(time * 1.45, 1), k = smooth(0, 0.16, u) * (1 - smooth(0.22, 0.85, u));
        I.set(kHips, yaw(0.12));
        const Quat F = yaw(0.22) * axisAngle(kX, 0.06 + 0.14 * k);
        const auto dir = [&](double x, double y, double z) { return F * norm(V3{x, y, z}); };
        I.set(kChest, F), I[2] -= 0.05 + 0.06 * k, I[kTwo] = 0;
        if (big) I.set(kArm[L], dir(0.45, 0.35 + 0.30 * k, 0.55)), I.set(kArm[L] + 3, dir(-0.10, 0.98, 0.10 + 0.25 * k));
        else I.set(kArm[L], dir(0.42, -0.88, 0.12 + 0.28 * k)), I.set(kArm[L] + 3, dir(-0.22, 0.72 - 0.42 * k, 0.62 + 0.30 * k));
        I.set(kArm[R], dir(-0.40, -0.90, -0.05 - 0.12 * k)), I.set(kArm[R] + 3, dir(-0.12, -0.42, 0.88));
        I.set(kRacket, basis(dir(0.30, 0.42, 0.85), dir(0.9, 0, -0.25)));
    }

    // Full stretch: a long low stride under the ball, trunk over the front knee, back leg trailing.
    void reachOut(Moment& p, double w) {
        const double x = lungeX;
        Moment& T = T0;
        T = p;
        T[2] = 0.60, T.set(kHips, euler(0.42, x * 0.75, -x * 0.20));
        const int lead = x > 0 ? L : R, trail = 1 - lead, F = kFoot[lead], B = kFoot[trail];
        T[F] = x * 0.52, T[F + 1] = 0, T[F + 2] = 0.34, T[F + 3] = x * 0.85, T[F + 4] = 0, T[kDown[lead]] = 1;
        T[B] = -x * 0.66, T[B + 1] = 0.10, T[B + 2] = -0.42, T[B + 3] = x * 0.55, T[B + 4] = 0.85, T[kDown[trail]] = 1;
        T.set(kKnee[lead], V3{x * 0.72, 0.1, 0.68}), T.set(kKnee[trail], V3{x * 0.45, -0.5, 0.74});
        blend(p, T, 0, w);
        p.turn(kChest, axisAngle(norm(V3{0.45, 0, -x}), 0.42 * w));
    }

    double planted(const Act& a) const { return a.kind == kServe ? 1 : std::max(plant, diving ? 1 : lunge); }  // in a lunge the whole body goes with the stroke

    // Everything mixed for one moment of the current stroke.
    void compose(double tau, Moment& m) {
        m = P0;
        if (old.on && oldW > 0.01) corrected(old, old.tau, S1), blend(m, S1, old.w, old.w * planted(old));
        if (act.on) {
            corrected(act, tau, S0);
            const double w = tau == 0 ? 1 : act.w;
            blend(m, S0, w, w * planted(act));
        }
        const double lw = tau == 0 && diving ? 1 : lunge;
        if (lw > 0.003) reachOut(m, lw);
        // tip into the acceleration, and breathe
        const V3 la{accel.z, 0, -accel.x};
        const double ll = la.length();
        if (ll > 0.1 && lunge < 0.5) {
            const Quat q = axisAngle(norm(la), ll * 0.010 * (1 - (act.on ? act.w * smooth(0.3, 0, std::abs(tau)) : 0)));
            m.turn(kHips, q), m.turn(kChest, q);
        }
        m.turn(kChest, axisAngle(kX, std::sin(time * 1.9) * 0.008));
        // shoulders can only turn so far past the hips; beyond that the hips come along, and keep coming the same way round
        const double e = wrap(heading(m.q(kChest) * kZ) - heading(m.q(kHips) * kZ)), d = std::abs(e) > 2 && e * wound < 0 ? e + (wound > 0 ? 2 : -2) * kPi : e, over = std::abs(d) - 1.05;
        if (tau != 0) wound = d;
        if (over > 0) m.turn(kHips, yaw(d > 0 ? over : -over));
    }

    // ---- trunk and arms ----------------------------------------------------------------------------------------------
    // Spine, shoulders, arms and racket from a pose. Returns where the centre of the strings ends up.
    V3 upper(const Moment& p, double hipY, const V3& nudge, bool live) {
        W[Hips] = p.q(kHips);
        P[Hips] = V3{p[0], hipY, p[1]} + W[Hips] * V3{0, midHip, 0};
        const Quat chest = p.q(kChest);
        W[Spine] = slerp(W[Hips], chest, 0.34), W[Spine1] = slerp(W[Hips], chest, 0.70), W[Spine2] = slerp(W[Hips], chest, 1);
        W[Neck] = W[Spine2];
        for (int b : {int(Spine), int(Spine1), int(Spine2), bone(L, Shoulder), bone(R, Shoulder), int(Neck)}) fk(b);
        for (int s : kSides) W[bone(s, Shoulder)] = W[Spine2], fk(s, Arm);
        V3 wrist[2];
        for (int s : kSides) {
            const V3 d0 = p.v(kArm[s]), d1 = p.v(kArm[s] + 3);
            clavicle(s, P[bone(s, Arm)] + d0 * arm[s].a + d1 * arm[s].b, 0.85);
            V3 T = P[bone(s, Arm)] + d0 * arm[s].a + d1 * arm[s].b;
            if (s == R) T += nudge;
            V3 to = d0 + d1 * -d0.dot(d1);  // the elbow points away from the line shoulder to hand
            to = norm(to + chest * V3{s == L ? 0.5 : -0.5, -0.8, -0.35} * (0.10 + 0.30 * (1 - smooth(0.05, 0.40, to.length()))));
            if (live) {  // an elbow does not flip over
                const double a = std::acos(clamp(keep[s].dot(to), -1, 1)), most = 16 * dt;
                if (a > most) {
                    V3 ax = cross(keep[s], to);
                    if (ax.lengthSq() < 1e-6) ax = d1;
                    to = axisAngle(norm(ax), most) * keep[s];
                }
                keep[s] = to;
            }
            wrist[s] = T, pole[s] = to;
        }
        stretch(R, wrist[R]);
        armIk(R, wrist[R]);
        racketQ = p.q(kRacket);
        W[bone(R, Hand)] = racketQ * hand[R].frame;
        fk(R, Hand);
        placeRacket();
        wristL = wrist[L];
        return sweet();
    }
    V3 sweet() const { return racketQ * V3{0, kGripToSweet, 0} + racketPos; }
    void placeRacket() { racketPos = W[bone(R, Hand)] * hand[R].hold.at + P[bone(R, Hand)] + racketQ * V3{0, kHeel, 0}; }

    // The racket goes round the body, never through it; the hand gives way where it must.
    void carry(const Moment& p, double most) {
        elbow(R), elbow(L);
        const double free = 1 - smooth(0.05, 0.6, onRacket);
        if (free > 0) armIk(L, wristL + leftOff), fk(L, Hand);
        // the head as it is drawn, not as the last step of some other pose left it
        if (hasHead) P[Head] = slerp(W[Spine2], headQ, 0.45) * off[Head] + P[Neck], W[Head] = headQ;
        else fk(Head);
        const V3 at = racketPos;
        const Quat want = racketQ;
        solid.secondHand = onRacket > 0.5 ? clamp(p[kGrip], 0.10, 0.30) : 0;
        if (onRacket > 0.3) racket.h += leftOff * (8 * dt * onRacket);
        solid.build(P, W, free);
        racket.step(solid, at, want, W[Hips], most, dt);
        holdRacket(at);
        for (int i = 0; i < 6; ++i) {  // the arm itself moves when the hand does, so look again
            const bool moved = armClear(R, racket.h);
            solid.build(P, W, free);
            racket.push(solid, at, 5);
            holdRacket(at);
            const V3 got = racketPos - at;
            if (distance(got, racket.h) > 0.004) racket.h = got;  // out of reach: turn the racket instead
            else if (!moved) break;
        }
    }
    void holdRacket(const V3& at) {
        racketQ = racket.q;
        W[bone(R, Hand)] = racket.q * hand[R].frame;
        const V3 T = at + racket.h - racket.q * V3{0, kHeel, 0} - W[bone(R, Hand)] * hand[R].hold.at;
        stretch(R, T);
        armIk(R, T);
        fk(R, Hand);
        placeRacket();
    }
    // Keeps a forearm out of the trunk and the legs: the elbow swings out first, and the hand moves over by what is left.
    bool armClear(int s, V3& shift) {
        V3 n;
        double along = 0;
        const double d = solid.forearm(P[bone(s, ForeArm)], P[bone(s, Hand)], W[bone(s, Hand)] * hand[s].fin, n, along) + 0.015;
        if (d <= 0) return false;
        Swing& w = swing[s];
        const double room = dt * 15 - w.used;
        if (room > 0) {
            const double k = std::min(room, d * 7 * (1.1 - along * 0.8));
            w.used += k, w.v = clampLength(w.v + n * k, 2.5), pole[s] = norm(w.base + w.v);
        }
        shift += n * (std::min(d, 0.03) * (0.35 + 0.6 * along));
        return true;
    }
    // The elbow remembers how far it had to swing out and comes back gently.
    void elbow(int s) {
        Swing& w = swing[s];
        w.base = pole[s], w.used = 0, w.v *= std::exp(-5 * dt);
        pole[s] = norm(pole[s] + w.v);
    }

    void leftArm(const Moment& p, const Snapshot& s) {
        const HandFrame& H = hand[L];
        const double on = smooth(0.35, 0.9, p[kTwo]) * (1 - lunge);
        const V3 ry = racketQ * kUp, rn = racketQ * kZ, fore = p.v(kArm[L] + 3);
        const bool hold = s.phase == PlayerPhase::Toss || s.phase == PlayerPhase::ServeReady;
        V3 T = wristL;
        // free hand: in line with the forearm, palm toward the body's middle; palm up when it carries the ball
        holding = damp(holding, hold ? (dw > 0.5 ? -0.9 : 1) : 0, dw > 0.5 ? 20 : 9, dt);
        V3 palm = mix(W[Spine2] * V3{-1, 0, 0} + kUp * -0.35, {-0.25, 1, -0.15}, holding);
        if (s.mood > 0) palm = W[Spine2] * V3{-0.35, 0.15, -1};  // knuckles out
        Quat free = basis(fore, palm) * inverse(basis(H.fin, H.palm));
        if (on > 0.001) {
            const V3 g = racketPos + ry * clamp(p[kGrip], 0.10, 0.30) + rn * (hold ? 0.055 : 0);
            const Quat q = basis(ry, -rn) * H.frame;  // palms face each other
            T = mix(T, g - q * H.hold.at, on), free = slerp(free, q, on);
        }
        const int A = bone(L, Arm);
        const double max = (arm[L].a + arm[L].b) * 0.99;
        stretch(L, T);
        if (distance(T, P[A]) > max) T = P[A] + norm(T - P[A]) * max;
        const auto put = [&](const V3& to) { armIk(L, to), W[bone(L, Hand)] = free, fk(L, Hand); };
        leftOff *= std::exp(-8 * dt);
        put(T + leftOff * (1 - on));
        for (int i = 0, n = on < 1 ? 7 : 5; i < n && armClear(L, leftOff); ++i) put(T + leftOff * (1 - on));
        leftHand = W[bone(L, Hand)] * H.hold.at + P[bone(L, Hand)];
        onRacket = on;
    }

    void head(const Snapshot& s, const V3& ball, const Moment& p) {
        V3 eye = toModel(ball);
        if (s.mood || s.idle) eye = {0, s.mood < 0 ? 0.6 : 1.5, 5};
        if (act.on && act.has && act.tau > -0.06 && act.tau < 0.16 && act.hit) eye = act.at;  // eyes stay on the contact for a moment after the ball has gone
        look = mix(look, eye, 1 - std::exp(-(act.on && std::abs(act.tau) < 0.25 ? 22 : 11) * dt));
        fk(Head);
        const V3 dir = norm(look - P[Head]);
        const double cy = heading(W[Spine2] * kZ), hy = clamp(wrap(heading(dir) - cy), -1.2, 1.2);
        const double pitch = clamp(-std::asin(clamp(dir.y, -0.95, 0.9)), -0.95, 0.65 + 0.4 * (moodW > 0.3 ? dw : 0));
        Quat q = slerp(Quat{}, between(kUp, W[Spine2] * kUp), 0.25) * euler(pitch, cy + hy, 0);
        q = slerp(q, p.q(kHead), s.mood < 0 ? 0.9 : 0.25);
        headQ = hasHead ? slerp(headQ, q, 1 - std::exp(-18 * dt)) : slerp(q, q, 1 - std::exp(-18 * dt));
        hasHead = true;
        W[Neck] = slerp(W[Spine2], headQ, 0.45), W[Head] = headQ;
    }

    void bendFingers(const Snapshot& s) {
        const double open = s.phase == PlayerPhase::Toss && s.phaseT > 0.28 ? 0.10
                            : s.phase == PlayerPhase::Toss || s.phase == PlayerPhase::ServeReady ? 0.5
                            : s.mood > 0 ? 1.5 : 0.24 + 0.72 * onRacket;
        curl = hasCurl ? damp(curl, open, 20, dt) : open;
        hasCurl = true;
        for (int side : kSides) {
            const HandFrame& H = hand[side];
            const double bend = side == R ? 1.18 : curl, part[3] = {0.95, 1.15, 0.7}, thumb[3] = {0.42, 0.50, 0.55};
            const double k = side == R ? 1 : onRacket * (1 - 0.6 * smooth(0.18, 0.28, out[kGrip]));  // firm on the handle, light on the throat
            for (int f = 0; f < 5; ++f)
                for (int j = 0; j < 3; ++j) {
                    const Quat q = f < 4 ? axisAngle(H.across, H.sign * bend * part[j]) : axisAngle(H.thumb, std::min(bend, 1.25) * thumb[j]);
                    fingers[side][f][j] = k > 0 ? slerp(q, H.hold.pose[f][j], k) : q;
                }
        }
    }

    // ---- meeting the ball ------------------------------------------------------------------------------------------------
    double hipHeight(const Moment& p) const { return ankle + p[2] * legLen; }

    // Steps toward the corrections that make the strings meet the ball at the moment of contact.
    void solve() {
        Act& a = act;
        if (!a.has) return;
        const bool big = a.kind == kServe || a.kind == kSmash;
        const double most = diving ? 1.15 : big ? 0.55 : 0.50;
        for (int i = 0; i < 3; ++i) {
            compose(0, S1b);
            const V3 sw = upper(S1b, hipHeight(S1b) - sink, {}, false), err = a.at - sw;
            a.err = err;
            if (err.length() < 0.003) break;
            const V3 S = P[bone(R, Arm)], h{sw.x - S.x, 0, sw.z - S.z};
            const double len = std::max(0.5, distance(sw, S)), flat = h.length() / len, share = 0.85 / std::max(0.45, planted(a));
            a.O.x += err.x * share, a.O.z += err.z * share;
            const double r = std::hypot(a.O.x, a.O.z);
            if (r > most) a.O.x *= most / r, a.O.z *= most / r;
            const double knees = big ? 1 : 0.42, room = big ? -0.38 : -std::max(0.0, (0.985 - S1b[2]) * legLen), was = a.drop;
            a.drop = clamp(a.drop - err.y * knees, room, big ? 0.24 : 0.26);
            const double rest = err.y + (a.drop - was);
            if (flat > 0.25) a.axis = norm(V3{h.z, 0, -h.x}), a.lift = clamp(a.lift - rest * 0.9 / (len * flat), -1.0, 1.0);
        }
    }

    // ---- running ----------------------------------------------------------------------------------------------------
    double sampleGait(int g, double ph, double w, bool first) {
        const Cycle& cyc = rec.gait[g];
        const int F = rec.frames, i = int(std::floor(ph * F)) % F, j = (i + 1) % F;
        const double u = ph * F - std::floor(ph * F);
        for (int b = 0; b < kGaitBones; ++b) {
            const int16_t *a = &cyc.q[size_t(i * kGaitBones + b) * 4], *e = &cyc.q[size_t(j * kGaitBones + b) * 4];
            double *to = acc[b], dot = 0, v[4], along = 0;
            for (int k = 0; k < 4; ++k) dot += double(a[k]) * e[k];
            for (int k = 0; k < 4; ++k) v[k] = a[k] * (1 - u) + e[k] * u * (dot < 0 ? -1 : 1), along += to[k] * v[k];
            const double s = (first || along >= 0 ? 1 : -1) * w / 32767;
            for (int k = 0; k < 4; ++k) to[k] = (first ? 0 : to[k]) + v[k] * s;
        }
        return (cyc.hip[i] * (1 - u) + cyc.hip[j] * u) * w;
    }
    void readGait(const Quat& turnBy) {
        for (int i = 0; i < kGaitBones; ++i) {
            Quat q = norm(Quat{acc[i][0], acc[i][1], acc[i][2], acc[i][3]});
            if (i >= 6) {
                const int s = i < 14 ? L : R, k = (i - 6) % 8, a = k >= Arm && k <= Hand ? k - Arm : k == UpLeg || k == Leg ? k - UpLeg + 3 : -1;
                if (a >= 0) q = q * align[s][a];
            }
            W[gaitBone(i)] = turnBy * q;
        }
    }

    bool run(double vx, double vz, Moment& m) {
        const double a = std::atan2(vx, vz) - turn;
        const auto share = [](double v) { return v > 0 ? v * v : 0; };
        double fw = share(std::cos(a)), bk = share(-std::cos(a)), lt = share(std::sin(a)), rt = share(-std::sin(a));
        const double r1 = smooth(1.3, 2.5, spd), r2 = smooth(2.7, 3.7, spd);
        if (stroll) lt = rt = 0, fw = ahead, bk = 1 - fw;
        double w[kGaits] = {fw * (1 - r1), fw * r1 * (1 - r2), fw * r1 * r2, bk, lt, rt}, tot = 0;
        for (double& v : w) v = v > 0.02 ? v : 0, tot += v;
        if (tot == 0) return false;
        double hip = 0, rate = 0, down[2] = {0, 0};
        bool first = true;
        for (int g = 0; g < kGaits; ++g) {
            if (w[g] == 0) continue;
            const double k = w[g] / tot;
            const Cycle& cyc = rec.gait[g];
            hip += sampleGait(g, phase, k, first) * legLen + seat[g] * k;
            rate += k * clamp(spd / std::hypot(cyc.speedX, cyc.speedZ), 0.55, 1.75) / cyc.time;
            for (int j : {0, 1}) down[j] += cyc.contact[j][size_t(std::floor(phase * rec.frames)) % rec.frames] ? k : 0;
            first = false;
        }
        phase = std::fmod(phase + rate * dt, 1);
        readGait(yaw(turn));
        P[Hips] = {0, hip + midHip, 0};
        for (int s : kSides) fk(s, UpLeg), fk(s, Leg), fk(s, Foot);
        for (int b : {Spine, Spine1, Spine2}) fk(b);
        for (int s : kSides) fk(s, Shoulder), fk(s, Arm), fk(s, ForeArm), fk(s, Hand);
        const V3 mid = (P[bone(L, UpLeg)] + P[bone(R, UpLeg)]) * 0.5, fd{std::sin(turn), 0, std::cos(turn)}, ld{fd.z, 0, -fd.x};
        const Quat lean = axisAngle({std::cos(turn), 0, -std::sin(turn)}, 0.05 + 0.10 * smooth(1.5, 4, spd) * fw);  // tennis is run lower and further forward than jogging
        m[0] = mid.x, m[1] = mid.z, m[2] = (mid.y - ankle) / legLen - 0.035 * smooth(1, 3, spd);
        m.set(kHips, W[Hips]), m.set(kChest, lean * W[Spine2]), m.set(kHead, W[Head]);
        for (int s : kSides) {
            const auto at = [&](int b) { return P[bone(s, b)]; };
            const int f = kFoot[s];
            m.set(kArm[s], lean * norm(at(ForeArm) - at(Arm))), m.set(kArm[s] + 3, lean * norm(at(Hand) - at(ForeArm)));
            const V3 l = norm(at(Foot) - at(UpLeg)), kn = at(Leg) - at(UpLeg), toe = W[bone(s, Foot)] * kZ;
            m.set(kKnee[s], norm(kn + l * -kn.dot(l) + fd * 0.03));
            m[f] = (at(Foot).x - mid.x) / legLen, m[f + 1] = std::max(0.0, (at(Foot).y - ankle) / legLen), m[f + 2] = (at(Foot).z - mid.z) / legLen;
            const double y = m[f + 3] = turn + clamp(wrap(heading(toe) - turn), -0.5, 0.5) * 0.5;
            m[f + 4] = std::atan2(-toe.y, std::max(0.1, toe.x * std::sin(y) + toe.z * std::cos(y)));
            m[kDown[s]] = down[s];
        }
        m[kTwo] = 0, m[kGrip] = 0.29;
        if (stroll) {
            standing(m, 0);
            return true;
        }
        // the racket rides in the hand, head up, and swings with the forearm
        m.set(kRacket, basis(V3{0, 0.55, 0} + fd * 0.60 + ld * 0.25 + m.v(kArm[R] + 3) * 0.55, V3{0, 0.05, 0} + ld * 0.88 + fd * -0.45));
        return true;
    }

    // ---- feet: stuck to the court while they carry weight --------------------------------------------------------------
    void feet(const Snapshot& s, const Moment& p) {
        const bool slide = lunge > 0.3 && spd > 0.6;
        for (int sd : kSides) {
            FootState& f = foot[sd];
            const FootState& other = foot[1 - sd];
            const int o = kFoot[sd];
            const double wx = s.x + (p[0] + p[o] * legLen) * c, wz = s.z + (p[1] + p[o + 2] * legLen) * c, yw = p[o + 3];
            if (!f.init) f.init = true, f.err = {}, f.ey = 0, f.locked = false;
            const bool down = p[kDown[sd]] > 0.5 && p[o + 1] < 0.1 && !slide;
            if (f.locked) {
                const double gap = std::hypot(f.lp.x - wx, f.lp.z - wz), tw = std::abs(wrap(f.ly - yw));
                if (!down || gap > 0.34 || ((gap > 0.10 || tw > 0.5) && other.locked && spd < 1)) f.locked = false, f.t = 0;
                else f.err = {f.lp.x - wx, 0, f.lp.z - wz}, f.ey = wrap(f.ly - yw);
            }
            if (!f.locked) {
                f.t = std::min(1.0, f.t + dt / 0.20);
                const double e = std::exp(-(slide ? 20 : 15) * dt);
                f.err *= e, f.ey *= e;
                if (down && f.err.length() < 0.022) f.locked = true, f.lp = {wx + f.err.x, 0, wz + f.err.z}, f.ly = yw + f.ey;
            }
            f.stepUp = damp(f.stepUp, f.locked ? 0 : std::min(0.055, f.err.length() * 0.45), 30, dt);
            if (f.placed) {
                const double jx = wx + f.err.x - f.x, jz = wz + f.err.z - f.z, j = std::hypot(jx, jz), most = (8 + spd * 1.6) * dt;
                if (j > most && j < 1.5) f.err.x += jx * (most / j - 1), f.err.z += jz * (most / j - 1);
            }
            f.placed = true, f.x = wx + f.err.x, f.z = wz + f.err.z;
            f.pos = {f.x, ankle + p[o + 1] * legLen + f.stepUp, f.z}, f.yaw = yw + f.ey, f.pitch = p[o + 4];
            if (f.pitch > 0.02) f.pos.y = std::max(f.pos.y, ankle + std::sin(f.pitch) * 0.125);  // heel up, ball of the foot on the ground
        }
    }

    double legRoom(const Moment& p, double hipY) const {  // how much must the hips come down for the planted feet to reach?
        double need = 0;
        const double max = (leg[L].a + leg[L].b) * 0.992;
        for (int s : kSides) {
            const V3 T = toModel(foot[s].pos), H = W[Hips] * off[bone(s, UpLeg)] + W[Hips] * V3{0, midHip, 0} + V3{p[0], hipY, p[1]};
            const double flat = std::hypot(T.x - H.x, T.z - H.z);
            need = std::max(need, flat >= max ? 0.2 : H.y - T.y - std::sqrt(max * max - flat * flat));
        }
        return clamp(need, 0, 0.3);
    }

    void legs(const Moment& p) {
        for (int s : kSides) {
            fk(s, UpLeg);
            const FootState& f = foot[s];
            const V3 hip = P[bone(s, UpLeg)], knee = p.v(kKnee[s]) + V3{std::sin(f.yaw), 0, std::cos(f.yaw)} * 0.35;
            const double max = (leg[L].a + leg[L].b) * 0.998;
            V3 T = toModel(f.pos);
            if (distance(T, hip) > max) T = hip + norm(T - hip) * max;
            ik(leg[s], bone(s, UpLeg), T, knee);
            fk(s, Leg), fk(s, Foot);
            W[bone(s, Foot)] = euler(f.pitch, f.yaw + (s == L ? 0.06 : -0.06), 0);
            const double near = 1 - smooth(0.03, 0.09, T.y - ankle - std::sin(std::max(0.0, f.pitch)) * 0.125);
            W[bone(s, ToeBase)] = W[bone(s, Foot)] * axisAngle(kX, f.pitch > 0 ? -f.pitch * 0.85 * near : 0);
        }
    }

    void face(const Snapshot& s) {
        const auto ease = [&](double& v, double to, double k) { v += (to - v) * (1 - std::exp(-k * dt)); };
        faceNext -= dt;
        if (faceNext < 0) faceNext = 1.6 + rng.unit() * 4, faceT = 0;
        faceT += dt;
        pose.blink = faceT < 0.2 ? std::sin(faceT / 0.2 * kPi) : 0;
        ease(pose.effort, s.mood ? 0 : act.on && std::abs(act.tau) < 0.22 ? 0.9 : clamp((spd - 3) / 5, 0, 0.35), 14);
        ease(pose.shout, s.mood > 0 ? 0.30 + 0.12 * std::sin(time * 5) : 0, 6);
        ease(pose.smile, s.mood > 0 ? 0.5 : s.idle ? 0.16 : 0, 4);
        const V3 e = norm(inverse(W[Head]) * (look - P[Head]));
        pose.gazeX = clamp(std::atan2(e.x, e.z), -0.5, 0.5), pose.gazeY = clamp(-std::asin(clamp(e.y, -1, 1)), -0.3, 0.3);
    }

    // ---- one frame ---------------------------------------------------------------------------------------------------
    const Pose& update(double step, const Snapshot& s, const V3& ball) {
        dt = std::min(step, 0.05);
        time += dt, split += dt;
        const double facing = s.side > 0 ? kPi : 0;
        c = s.side > 0 ? -1 : 1;  // world <-> model is a half turn
        root = {s.x, 0, s.z};
        const double vx = s.vx * c, vz = s.vz * c;
        spd = std::hypot(vx, vz);

        // the ground state: bouncing ready, standing about, cheering
        Moment& B = P0;
        const bool servePhase = s.phase == PlayerPhase::ServeReady, serving = (s.toServe && spd < 1) || servePhase || s.phase == PlayerPhase::Toss;
        moodW = damp(moodW, s.idle || s.mood || serving ? 1 : 0, 6, dt);
        mine[kReady]->sample(time * 0.92, B);
        B[2] -= 0.045, B.turn(kChest, axisAngle(kX, 0.16));
        if (split < 0.55) {  // split step as the opponent hits
            const double h = 0.11 * std::sin(clamp((split - 0.05) / 0.28, 0, 1) * kPi), land = 0.10 * smooth(0.28, 0.38, split) * (1 - smooth(0.38, 0.55, split));
            B[2] += h - land;
            for (int f : kSides) B[kFoot[f] + 1] += h, B[kFoot[f]] *= 1 + 0.25 * smooth(0.1, 0.33, split) * (1 - smooth(0.4, 0.55, split));
        }
        // A server who picks another spot walks there along the line, sideways on, racket down; the ball waits in the hand.
        stroll = servePhase && spd > 0.25;
        if (stroll) {
            const double to = std::cos(std::atan2(vx, vz) - kStroll) > 0 ? 1 : 0;
            if (loco < 0.1 || ahead < 0) ahead = to;
            else ahead = damp(ahead, to, 12, dt);
        }
        {  // two bounces, a look up; anyone who waits longer bounces it again. Never in the way of an early toss
            double t = ready = servePhase && !stroll ? ready + dt : 0;
            if (t > 3.4) t = std::fmod(t - 3.4, 3.85) - 0.45;
            const double n = std::floor((t - 0.05) / kBounce);
            dribble = servePhase && t > 0.05 && n < 2 ? std::fmod(t - 0.05, kBounce) : -1;
            dw = damp(dw, s.toServe || (servePhase && !stroll && t < 0.02 + 2 * kBounce) ? 1 : 0, s.toServe ? 9 : 11, dt);
        }
        if (moodW > 0.01) {
            Moment& I = T0;
            mine[kIdle]->sample(time, I);
            if (serving || wasServe) {
                const double u = dribble < 0 ? 0.62 : dribble;
                address(I, dw, smooth(0, 0.08, u) * (1 - smooth(0.16, 0.54, u)));
                wasServe = serving || (moodW > 0.5 && !s.idle && !s.mood);
            } else if (s.mood > 0) cheer(I, s.big);
            else standing(I, s.mood < 0 ? 1 : 0);
            if (s.mood < 0 && !serving && !wasServe) I.turn(kChest, axisAngle(kX, 0.20)), I.turn(kHead, axisAngle(kX, 0.45));
            blend(B, I, moodW, moodW);
        } else wasServe = false;

        // running
        const bool swingNow = s.phase == PlayerPhase::Commit || s.phase == PlayerPhase::Dive;
        double want = 0;
        if (spd > 1.2) {
            const double moveA = std::atan2(vx, vz), chase = std::abs(moveA) > 2.3 && spd < 3.6 ? 0 : 1;  // backpedal unless really chasing
            want = moveA * chase * (0.18 + 0.72 * smooth(2.5, 3.6, spd));
            if (swingNow) want *= 0.35 + 0.65 * smooth(0.1, 0.5, s.ttc);
        }
        if (stroll) want = kStroll;
        turn = wrap(turn + clamp(wrap(want - turn) * (1 - std::exp(-(swingNow ? 7 : 10) * dt)), -9 * dt, 9 * dt));
        loco = damp(loco, smooth(0.45, 1.5, spd) * (1 - lunge), 11, dt);
        const V3 v{vx, 0, vz};
        accel = mix(accel, clampLength((v - lastV) * (1 / std::max(dt, 1e-3)), 22), 1 - std::exp(-8 * dt));
        lastV = v;
        if (run(vx, vz, L0)) blend(B, L0, loco * (stroll ? 1 : 0.85), loco);

        // the stroke
        const Plan pl = plan(s);
        if (!pl.on && servePhase && act.on && !act.hit) act.gone = true;
        stroke(pl);
        const double tau = act.on ? act.tau : 9;
        const double still = act.on ? 1 - smooth(0.7, 2.6, spd) * (1 - 0.35 * smooth(0.25, 0.02, std::abs(tau))) : 1;
        plant = act.on && act.age > dt ? damp(plant, still, 9, dt) : still;
        diving = s.phase == PlayerPhase::Dive;
        const double dive = diving ? smooth(0.34, 0.06, s.ttc) : s.phase == PlayerPhase::GetUp ? 1 - smooth(0.16, 0.62, s.phaseT) : 0;
        if (diving && act.on) lungeX = act.at.x > 0 ? 1 : -1;
        lunge = diving ? std::max(lunge, damp(lunge, dive, 22, dt)) : damp(lunge, dive, 20, dt);
        if (act.on && !act.hit) solve();
        Moment& p = out;
        compose(tau, p);
        const bool hot = act.on && std::abs(tau) < 0.34 && act.w > 0.9;
        for (int i : {0, 1}) {  // nothing snaps round: hips and trunk turn no faster than a body can
            const int o = i ? kChest : kHips;
            const Quat q = p.q(o);
            const double a = hasCarried ? angle(carried[i], q) : 0, most = (hot ? (i ? 40 : 24) : (i ? 20 : 15)) * dt;
            carried[i] = a > most ? slerp(carried[i], q, most / a) : q;
            p.set(o, carried[i]);
        }
        hasCarried = true;

        // legs decide how high the hips can be, then the trunk and arms go on top
        feet(s, p);
        double hipY = hipHeight(p);
        W[Hips] = p.q(kHips);
        const double low = legRoom(p, hipY);
        sink = low > sink ? low : damp(sink, low, 14, dt);
        hipY -= sink;
        const double close = act.on && act.has && !act.gone ? smooth(-0.10, -0.01, tau) * (1 - smooth(0.02, 0.16, tau)) : 0;
        upper(p, hipY, {}, true);
        if (act.on && !act.hit) fix = clampLength(act.err, 0.30);  // what steps and bends could not reach, the arm does
        if (close > 0) upper(p, hipY, fix * close, false);
        legs(p);
        carry(p, hot ? 90 : 17);
        leftArm(p, s);
        head(s, ball, p);
        twist(L), twist(R);
        bendFingers(s);
        face(s);
        write(facing);
        return pose;
    }

    void write(double facing) {
        for (int s : kSides)
            for (int f = 0; f < 5; ++f)
                for (int j = 0; j < 3; ++j) {
                    const int b = finger(s, f, j);
                    W[b] = W[parentOf(b)] * fingers[s][f][j];
                }
        for (int b = 1; b < kBones; ++b) fk(b);
        pose.root = root, pose.facing = facing;
        std::copy(P, P + kBones, pose.pos);
        std::copy(W, W + kBones, pose.rot);
        for (int s : kSides) pose.foreArmRoll[s] = roll[s];
        pose.racketPos = racketPos, pose.racketRot = racketQ;
    }

    // The ball while the server has it: in the fingers, against the strings, or on its way to the court and back.
    V3 ballHeld(bool& bounced) {
        const double u = dribble, r = 0.0335;
        V3 o = leftHand + W[bone(L, Hand)] * hand[L].palm * 0.026;
        if (onRacket > 0) o = mix(o, racketQ * V3{0, 0.31, 0.046} + racketPos, onRacket);
        bounced = false;
        if (u < 0) {
            wasU = 1;
            return o;
        }
        const double h = o.y, k = (u - 0.28) / 0.34;
        if (u < 0.28) o.y = h + (r - h) * std::pow(u / 0.28, 1.35);
        else if (u < 0.62) o.y = r + (h - r) * (1 - (1 - k) * (1 - k));
        bounced = u >= 0.28 && wasU < 0.28;
        wasU = u;
        return o;
    }
};

Mover::Mover(const Skeleton& sk, const Recordings& rec, Style style, double start, double breath) : m_(new Impl(sk, rec, style, start, breath)) {}
Mover::~Mover() = default;
Mover::Mover(Mover&&) noexcept = default;
void Mover::cut() { m_->cut(); }
void Mover::onHit() {
    Impl::Act& a = m_->act;
    if (!a.on) return;
    if (a.tau < 0) a.tau = 0;
    a.hit = true;
}
void Mover::onOpponentHit() { m_->split = 0; }
const Pose& Mover::update(double dt, const Snapshot& s, V3 ball) { return m_->update(dt, s, ball); }
const Pose& Mover::pose() const { return m_->pose; }
V3 Mover::strings() const { return m_->sweet(); }
V3 Mover::ballHeld(bool& bounced) { return m_->ballHeld(bounced); }
V3 Mover::toWorld(V3 v) const { return {m_->root.x + v.x * m_->c, v.y, m_->root.z + v.z * m_->c}; }
const char* Mover::strokeName() const { return m_->act.on ? kKindNames[m_->act.kind] : ""; }
double Mover::strokeTime() const { return m_->act.on ? m_->act.tau : 0; }
bool Mover::footDown(int side) const { return m_->foot[side].locked || m_->foot[side].t >= 1; }

}  // namespace tennis::body
