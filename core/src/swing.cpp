// Presentation only: never called by the simulation, so ordinary trigonometry is fine here.
#include "tennis/swing.h"

namespace tennis {
namespace {
constexpr float kMaxRate = 1.40f;                    // beyond this a real swing starts to look false
constexpr float kHardMin = 0.35f, kHardMax = 1.90f;  // last-moment correction may go this far
constexpr float kMaxNudge = 0.45f;                   // metres
constexpr float kNudgeIn = 0.30f, kNudgeOut = 0.45f; // seconds
constexpr float kPlantTime = 0.42f;                  // a stroke recorded standing must not start on running legs...
constexpr float kPlantSpeed = 1.6f;                  // ...until this close to contact, or this slow (m/s)
constexpr float kRunSpeed = 4.4f;
constexpr float kServeContact = 1.24f;               // usual time from toss to contact
constexpr float kPi = 3.14159265f;

float smooth(float t) {
    t = clampf(t, 0.f, 1.f);
    return t * t * (3.f - 2.f * t);
}
inline float ownSide(int i) { return i == 0 ? 1.f : -1.f; }
}  // namespace

ShotKind expectedShot(const MatchState& s, int who) {
    const Player& p = s.pl[who];
    if (p.phase == PlayerPhase::Toss || p.phase == PlayerPhase::ServeReady) return ShotKind::Serve;
    if (p.phase == PlayerPhase::Dive) return ShotKind::DiveSave;
    if (p.stroke == Stroke::Overhead) return p.button == kBtnLob ? ShotKind::Lob : ShotKind::Smash;
    if (p.button == kBtnLob) return ShotKind::Lob;
    if (p.button == kBtnSlice && p.aimZ < -0.45f) return ShotKind::Drop;
    bool bounced = s.ball.bounces > 0;
    if (!bounced) {
        Ball b = s.ball;
        const SurfaceParams sp = surfaceParams(s.cfg.surface);
        for (float t = p.timeToContact; t > 0 && !bounced; t -= kDt) {
            integrateBall(b, kDt);
            bounced = bounceBall(b, sp);
        }
    }
    if (!bounced) return ShotKind::Volley;
    return p.button == kBtnSlice ? ShotKind::Slice : ShotKind::Topspin;
}

int chooseClip(const StrokeClip* clips, int count, Motion motion, ShotKind shot, Vec3 at) {
    int best = -1;
    float bestCost = 1e9f;
    for (int k = 0; k < count; ++k) {
        const StrokeClip& c = clips[k];
        if (c.motion != motion) continue;
        float cost = absf(c.at.y - at.y) + 0.5f * absf(c.at.x - at.x) + 0.3f * absf(c.at.z - at.z);
        if (!(c.shots >> int(shot) & 1)) cost += 2.f;
        if (cost < bestCost) bestCost = cost, best = k;
    }
    return best;
}

const SwingFrame& SwingTracker::update(const MatchState& s, const View& v, int who, const StrokeClip* clips,
                                       int count, float dt) {
    const Player& p = s.pl[who];
    const View::Body& body = v.body[who];
    const float sd = ownSide(who);
    const float hand = s.cfg.stats[who].leftHanded ? -1.f : 1.f;
    f_.started = f_.stopped = false;
    if (body.cut && f_.clip >= 0) {
        f_ = SwingFrame{};
        f_.stopped = true;
    }

    const bool toss = p.phase == PlayerPhase::Toss;
    const bool swinging = p.phase == PlayerPhase::Commit || p.phase == PlayerPhase::Dive || toss;
    const bool before = f_.clip >= 0 && f_.sinceContact < 0;

    if (f_.clip >= 0) f_.time += f_.rate * dt;  // what the engine has played since last frame

    if (swinging) {
        const float ttc = toss && p.timeToContact <= 0 ? maxf(kServeContact - body.phaseT, 0.22f) : body.timeToContact;
        const Vec3 contact = p.contact;
        // Where the strings must be, from where the feet will be. Serves always meet the ball the same way.
        Vec3 at{(contact.x - p.stanceX) * sd * hand, contact.y, -(contact.z - p.stanceZ) * sd};
        if (toss) at = {0.2f, 2.6f, 0.4f};
        if (!before) {
            const Motion want = toss ? Motion::Serve
                                : p.stroke == Stroke::Overhead ? Motion::Overhead
                                : p.stroke == Stroke::Backhand ? Motion::Backhand
                                                               : Motion::Forehand;
            const ShotKind shot = expectedShot(s, who);
            int k = p.phase == PlayerPhase::Dive ? chooseClip(clips, count, Motion::Dive, shot, at) : -1;
            if (k < 0) k = chooseClip(clips, count, want, shot, at);
            if (k < 0 && (want == Motion::Overhead || want == Motion::Serve))
                k = chooseClip(clips, count, want == Motion::Serve ? Motion::Overhead : Motion::Serve, shot, at);
            // Too early: keep running, and start when the recording fits at its natural speed.
            const bool set = toss || ttc < kPlantTime || hypot2(body.vx, body.vz) < kPlantSpeed;
            if (k >= 0 && set && ttc <= clips[k].contact + 1e-3f) {
                const float rate = clampf(clips[k].contact / maxf(ttc, 1e-3f), 1.f, kMaxRate);
                f_ = SwingFrame{};
                f_.clip = k;
                f_.started = true;
                f_.time = maxf(0.f, clips[k].contact - ttc * rate);
                f_.rate = rate;
            }
        }
        if (f_.clip >= 0 && f_.sinceContact < 0) {
            const StrokeClip& c = clips[f_.clip];
            const float left = c.contact - f_.time;
            f_.rate = clampf(left / maxf(ttc, 1e-3f), kHardMin, kHardMax);
            // How far short the recording falls, with the feet where they really will be.
            const float reach = p.phase == PlayerPhase::Dive ? 1.6f : 1.f;
            Vec3 d{clampf((at.x - c.at.x) * hand, -kMaxNudge * reach, kMaxNudge * reach),
                   clampf(at.y - c.at.y, -0.12f, 0.12f),
                   clampf(at.z - c.at.z, -kMaxNudge * reach, kMaxNudge * reach)};
            // The feet may not make it all the way to the stance: that gap has to be covered too.
            const float gx = (p.stanceX - body.x) * sd, gz = -(p.stanceZ - body.z) * sd;
            const float gap = hypot2(gx, gz), missing = maxf(0.f, gap - kRunSpeed * ttc);
            if (missing > 0) {
                d.x = clampf(d.x + gx / gap * missing, -1.1f, 1.1f);
                d.z = clampf(d.z + gz / gap * missing, -1.1f, 1.1f);
            }
            if (toss) d = {};
            want_ = d;
            f_.nudge = d * smooth(1.f - ttc / kNudgeIn);
        }
    } else if (before) {
        if (p.phase == PlayerPhase::Follow || p.phase == PlayerPhase::GetUp) {
            f_.sinceContact = body.phaseT;
            f_.time = clips[f_.clip].contact + body.phaseT;
            f_.rate = 1.f;
        } else {  // caught the toss, or the ball died first
            f_ = SwingFrame{};
            f_.stopped = true;
        }
    } else if (f_.clip >= 0) {
        f_.sinceContact += dt;
        const bool done = f_.time >= clips[f_.clip].length - 0.12f;
        const float moving = hypot2(body.vx, body.vz);
        const bool away = p.phase != PlayerPhase::Follow && p.phase != PlayerPhase::GetUp && f_.sinceContact > 0.38f && moving > 1.2f;
        if (done || away) {
            f_ = SwingFrame{};
            f_.stopped = true;
        }
    }
    if (f_.clip >= 0 && f_.sinceContact >= 0) f_.nudge = want_ * (1.f - smooth(f_.sinceContact / kNudgeOut));
    return f_;
}

float turnBody(float yaw, const MatchState& s, const View& v, int who, bool canStrafe, float dt) {
    const Player& p = s.pl[who];
    const View::Body& b = v.body[who];
    const float sd = ownSide(who);
    if (b.cut) return 0;
    const float right = b.vx * sd, fwd = -b.vz * sd;
    const float speed = hypot2(right, fwd);
    float want = 0;
    const bool planted = p.phase == PlayerPhase::Toss || p.phase == PlayerPhase::ServeReady ||
                         p.phase == PlayerPhase::Follow || p.phase == PlayerPhase::GetUp ||
                         ((p.phase == PlayerPhase::Commit || p.phase == PlayerPhase::Dive) && b.timeToContact < 0.45f);
    if (!planted && speed > (canStrafe ? 3.2f : 1.0f)) {
        want = std::atan2(right, fwd);
        // With real backpedal steps, giving ground keeps the eyes on the ball.
        if (canStrafe) want = clampf(want, -1.35f, 1.35f);
    }
    float d = want - yaw;
    while (d > kPi) d -= 2 * kPi;
    while (d < -kPi) d += 2 * kPi;
    const float most = 10.5f * dt;  // about 600 degrees a second
    d = clampf(d * (1.f - std::exp(-14.f * dt)), -most, most);
    yaw += d;
    if (yaw > kPi) yaw -= 2 * kPi;
    if (yaw < -kPi) yaw += 2 * kPi;
    return yaw;
}

}  // namespace tennis
