#include "tennis/sim.h"

#include <cstring>

namespace tennis {
namespace {

// ---- Tuning. The feel of the game lives in this block. ----------------------------------
constexpr float kGravity = 9.81f;
constexpr float kDragK = 0.0190f;    // 0.5 rho Cd A / m
constexpr float kLiftK = 0.0362f;    // 0.5 rho A / m
constexpr float kAssist = 1.75f;     // auto-step radius once a shot is committed
constexpr float kReach = 0.50f;      // how far off the ideal stance a normal stroke still connects
constexpr float kDiveReach = 1.15f;
// Stepping to the ball beats the momentum of a run the other way, or the strings would be a metre off at contact.
constexpr float kStepPush = 2.5f;
constexpr float kFullCharge = 0.55f; // seconds planted for a full-power shot
constexpr float kFollow = 0.30f;
constexpr float kGetUp = 0.75f;
constexpr float kTossRelease = 0.30f;
constexpr float kServeIdeal = 1.02f; // best moment to trigger the serve: as the ball starts to drop
constexpr float kServeEarly = 0.26f, kServeLate = 0.13f;
constexpr float kServeHigh = 2.78f, kServeLow = 2.45f; // a player can only meet the ball in this band
constexpr float kServeMinLag = 0.17f;
constexpr float kServeLag = 0.22f;   // trigger to contact
constexpr float kRunBase = 4.35f, kRunStat = 1.2f;  // m/s
constexpr float kHeat = 0.038f;      // pace gained per shot as a rally builds...
constexpr float kHeatMax = 0.44f;    // ...so that long rallies tighten and then break
constexpr int kPathTicks = 330;

inline float side(int i) { return i == 0 ? 1.f : -1.f; }

void emit(MatchState& s, EventType t, int player, Vec3 p, float power = 0, int detail = 0) {
    Event& e = s.events[s.eventCount % kEventRing];
    e.type = t;
    e.player = int8_t(player);
    e.detail = uint8_t(detail);
    e.power = power;
    e.p = p;
    s.eventCount++;
}

void setPhase(Player& p, PlayerPhase ph) {
    p.phase = ph;
    p.phaseT = 0;
}

float topSpeed(const MatchState& s, int i) {
    const Player& p = s.pl[i];
    return (kRunBase + kRunStat * s.cfg.stats[i].speed) * lerpf(0.80f, 1.f, p.stamina);
}

bool deuceCourt(const Score& sc) { return ((sc.points[0] + sc.points[1]) & 1) == 0; }

enum BallHit : int { kHitNone = 0, kHitBounce = 1, kHitNet = 2, kHitCord = 4, kHitWall = 8 };

int stepBall(Ball& b, const SurfaceParams& sp) {
    int flags = 0;
    const float z0 = b.p.z;
    integrateBall(b, kDt);
    if ((z0 > 0) != (b.p.z > 0) && absf(b.p.x) < kNetPostX) {
        const float gap = b.p.y - netHeight(b.p.x);
        if (gap < -kBallR * 0.6f) {
            b.p.z = z0 > 0 ? 0.06f : -0.06f;
            b.v = {b.v.x * 0.15f, minf(b.v.y, 0.f) * 0.3f, -b.v.z * 0.06f};
            b.w = {};
            flags |= kHitNet;
        } else if (gap < kBallR) {
            b.v = {b.v.x * 0.75f, absf(b.v.y) * 0.3f + 1.7f, b.v.z * 0.5f};
            b.w = b.w * 0.3f;
            b.cord = 1;
            flags |= kHitCord;
        }
    }
    if (absf(b.p.z) > 19.5f) {
        b.p.z = signf(b.p.z) * 19.5f;
        b.v = {b.v.x * 0.5f, b.v.y * 0.5f, -b.v.z * 0.25f};
        flags |= kHitWall;
    }
    if (absf(b.p.x) > 10.5f) {
        b.p.x = signf(b.p.x) * 10.5f;
        b.v = {-b.v.x * 0.25f, b.v.y * 0.5f, b.v.z * 0.5f};
        flags |= kHitWall;
    }
    if (bounceBall(b, sp)) flags |= kHitBounce;
    return flags;
}

// ---- Reading the ball --------------------------------------------------------------------

struct Intercept {
    bool ok = false;
    int ticks = 0;
    Vec3 c;
    Stroke stroke = Stroke::Forehand;
    float sx = 0, sz = 0, d = 0;
    bool volley = false;
};

// The heart of the arcade feel: walk the ball's future and pick the contact point a good
// player would choose from here - comfortable height, reachable, with time to set the feet.
Intercept findIntercept(const MatchState& s, int i, float assist, float slack, float maxTime) {
    Intercept best;
    if (!s.ball.live || s.ball.hitter == i || s.ball.held) return best;
    const Player& p = s.pl[i];
    const float sd = side(i);
    const float hand = s.cfg.stats[i].leftHanded ? -1.f : 1.f;
    const float vmax = topSpeed(s, i) * 0.93f;
    const SurfaceParams sp = surfaceParams(s.cfg.surface);
    float bestScore = 1e9f;
    Ball b = s.ball;
    int bounces = b.bounces;
    const int maxTicks = minf(float(kPathTicks), maxTime / kDt) > 0 ? int(minf(float(kPathTicks), maxTime / kDt)) : 0;
    for (int k = 1; k <= maxTicks; ++k) {
        const int f = stepBall(b, sp);
        if (f & (kHitNet | kHitWall)) break;
        if (f & kHitBounce) {
            // Never play a ball that lands out: let it go. (Serves too.)
            if (++bounces >= 2) break;
        }
        if (b.p.z * sd < 0.35f || k < 10) continue;
        const float y = b.p.y;
        if (y < 0.12f || y > 2.75f) continue;
        const bool volley = bounces == 0;
        if (volley && s.ball.isServe) continue;
        const bool over = y > 1.85f;
        if (volley && b.p.z * sd > (over ? 9.0f : 7.0f)) continue;

        const float t = k * kDt;
        for (int st = over ? 2 : 0; st < (over ? 3 : 2); ++st) {
            const float ox = (st == 0 ? 0.92f : st == 1 ? -0.84f : 0.18f) * hand;
            const float oz = st == 2 ? 0.30f : 0.48f;
            const float sx = b.p.x - sd * ox;
            const float sz = maxf(b.p.z * sd + oz, 0.75f) * sd;
            const float d = hypot2(sx - p.p.x, sz - p.p.z);
            if (d > assist + slack || d > vmax * t + slack) continue;
            const float ideal = st == 2 ? 2.45f : volley ? 1.35f : 1.05f;
            float score = absf(y - ideal) * (st == 2 ? 0.8f : 2.4f) + d * 0.55f + t * 0.22f;
            if (y < 0.4f) score += (0.4f - y) * 2.5f;
            score += maxf(0.f, 0.40f - (t - d / vmax)) * 0.9f;
            if (st == 1) score += 0.12f;
            if (st == 2) score -= 0.35f;
            if (volley) score += p.p.z * sd < 6.f ? -0.55f : 0.25f;
            if (score < bestScore) {
                bestScore = score;
                best.ok = true;
                best.ticks = k;
                best.c = b.p;
                best.stroke = Stroke(st);
                best.sx = sx;
                best.sz = sz;
                best.d = d;
                best.volley = volley;
            }
        }
    }
    return best;
}

void predictLanding(MatchState& s) {
    Ball b = s.ball;
    const SurfaceParams sp = surfaceParams(s.cfg.surface);
    for (int k = 1; k < 600; ++k) {
        if (stepBall(b, sp) & kHitBounce) {
            s.landing = b.p;
            s.landingT = k * kDt;
            return;
        }
    }
    s.landing = b.p;
    s.landingT = 5;
}

// ---- Hitting -----------------------------------------------------------------------------

void launch(MatchState& s, int i, Vec3 v, Vec3 w) {
    Ball& b = s.ball;
    b.v = v;
    b.w = w;
    b.bounces = 0;
    b.hitter = int8_t(i);
    b.live = 1;
    b.held = 0;
    b.cord = 0;
    s.pl[i].lastSpeed = length(v);
    s.hitCount++;
    s.rally++;
    predictLanding(s);
}

void strike(MatchState& s, int i, bool dive) {
    Player& p = s.pl[i];
    Ball& b = s.ball;
    const PlayerStats& st = s.cfg.stats[i];
    const float sd = side(i);
    const float d = hypot2(p.stanceX - p.p.x, p.stanceZ - p.p.z);
    const float stretch = dive ? 1.f : clampf((d - 0.12f) / 0.6f, 0.f, 1.f);
    const bool volley = b.bounces == 0;

    ShotKind kind;
    if (dive) kind = ShotKind::DiveSave;
    else if (p.stroke == Stroke::Overhead) kind = p.button == kBtnLob ? ShotKind::Lob : ShotKind::Smash;
    else if (p.button == kBtnLob) kind = ShotKind::Lob;
    else if (p.button == kBtnSlice && p.aimZ < -0.45f) kind = ShotKind::Drop;
    else if (volley) kind = ShotKind::Volley;
    else kind = p.button == kBtnSlice ? ShotKind::Slice : ShotKind::Topspin;

    const float skill = volley ? lerpf(st.control, st.net, 0.7f) : st.control;
    float q = 0.42f + 0.40f * p.charge + 0.16f * skill;
    q -= 0.48f * stretch;
    q -= 0.35f * maxf(0.f, 0.5f - b.p.y);
    q -= 0.16f * clampf((length(b.v) - 20.f) / 14.f, 0.f, 1.f) * (1.f - p.charge);
    q -= 0.26f * (1.f - p.stamina);
    q -= 0.42f * minf(kHeatMax, kHeat * s.rally);
    if (kind == ShotKind::Slice || kind == ShotKind::Lob) q += 0.12f;  // the defensive tools are forgiving
    if (kind == ShotKind::Smash || kind == ShotKind::Volley) q += 0.12f;
    q = clampf(q, 0.04f, 1.f);
    p.quality = q;

    const float pw = 0.92f + 0.18f * st.power;
    const float heat = 1.f + minf(kHeatMax, kHeat * s.rally);
    float speed = 20, spin = 0, clear = 0.3f, depth = 8.8f, deep = 10.7f, shallow = 6.0f, err = 1.f;
    switch (kind) {
        case ShotKind::Topspin:
            speed = lerpf(18.f, 41.f, q * q) * pw * heat;
            spin = lerpf(250.f, 370.f, q);
            clear = lerpf(1.25f, 0.58f, q);   // over the net with margin, dipping, and kicking up to hip height
            depth = 8.9f;
            break;
        case ShotKind::Slice:
            speed = lerpf(15.f, 21.5f, q) * pw * heat;
            spin = -150.f;
            clear = 0.25f;
            depth = 9.2f;
            break;
        case ShotKind::Lob:
            speed = lerpf(11.f, 12.4f, q);
            spin = lerpf(-20.f, 120.f, q);
            clear = lerpf(2.6f, 3.4f, q);
            depth = 10.0f;
            deep = 11.0f;
            shallow = 8.6f;
            break;
        case ShotKind::Drop:
            speed = 10.5f;
            spin = -230.f;
            clear = lerpf(0.7f, 0.22f, q);
            depth = deep = shallow = lerpf(4.0f, 2.5f, q);
            break;
        case ShotKind::Volley:
            speed = lerpf(14.f, 24.f, q) * pw;
            spin = -50.f;
            clear = 0.12f;
            depth = 8.4f;
            shallow = 4.6f;
            break;
        case ShotKind::Smash:
            speed = lerpf(27.f, 41.f, q) * pw;
            spin = 60.f;
            clear = 0.08f;
            depth = 8.0f;
            shallow = 5.0f;
            err = 0.8f;
            break;
        default:  // DiveSave
            speed = 12.5f;
            spin = -40.f;
            clear = 2.0f;
            depth = 7.6f;
            deep = 9.f;
            err = 1.2f;
            break;
    }

    const float inset = lerpf(1.0f, 0.25f, q);
    const float ax = clampf(p.aimX, -1.f, 1.f), az = clampf(p.aimZ, -1.f, 1.f);
    float tx = ax * (kHalfWidth - inset);
    float tz = az >= 0 ? lerpf(depth, deep, az) : lerpf(depth, shallow, -az);
    // Honest shots go in. Errors come from being stretched, rushed or greedy.
    const float miss = 1.f - q;
    const float loose = miss * std::sqrt(miss) * (1.6f - 0.7f * skill) * err;
    const float greed = 0.55f + 0.75f * maxf(absf(ax), maxf(az, 0.f));
    tx += s.rng.bell() * (0.10f + 5.2f * loose * greed);
    tz += s.rng.bell() * (0.18f + 10.0f * loose * greed);

    Vec3 w;
    Vec3 v = solveShot(b.p, sd * tx, -sd * tz, speed, spin, 0.f, clear, w);
    if (!dive && s.rng.unit() < (0.52f - q) * 0.6f) v.y -= 1.1f + 1.6f * s.rng.unit();

    b.isServe = 0;
    launch(s, i, v, w);
    p.stamina = maxf(0.f, p.stamina - 0.018f - 0.022f * p.charge);
    p.shot = kind;
    emit(s, EventType::Hit, i, b.p, clampf(p.lastSpeed / 36.f, 0.f, 1.f), int(kind));
    setPhase(p, dive ? PlayerPhase::GetUp : PlayerPhase::Follow);
}

void strikeServe(MatchState& s, int i) {
    Player& p = s.pl[i];
    Ball& b = s.ball;
    const PlayerStats& st = s.cfg.stats[i];
    const float sd = side(i);
    const float q = p.quality;
    float speed, spin, sidespin = 0, clear;
    if (p.button == kBtnLob) {  // kick
        speed = lerpf(25.f, 32.f, q);
        spin = 330.f;
        clear = 0.45f;
    } else if (p.button == kBtnSlice) {
        speed = lerpf(27.f, 38.f, q);
        spin = 90.f;
        sidespin = 210.f * (st.leftHanded ? -1.f : 1.f);
        clear = 0.22f;
    } else {
        speed = lerpf(29.f, 53.f, q) * (0.93f + 0.14f * st.serve);
        spin = 90.f;
        clear = 0.12f;
    }
    const float court = deuceCourt(s.score) ? -1.f : 1.f;  // player space
    const float reachX = lerpf(1.25f, 1.80f, q);
    float tx = court * 2.05f + clampf(p.aimX, -1.f, 1.f) * reachX;
    float tz = 5.55f;
    const float loose = (1.f - q) * (1.1f - 0.5f * st.serve);
    const float greed = 0.5f + absf(p.aimX) * 0.8f;
    const float risk = p.button == kBtnTopspin ? 1.f : 0.45f;
    tx += s.rng.bell() * (0.15f + 4.5f * loose * greed);
    tz += s.rng.bell() * (0.45f + 9.f * loose * risk);
    Vec3 w;
    const Vec3 v = solveShot(b.p, sd * tx, -sd * tz, speed, spin, sidespin, clear, w);
    b.isServe = 1;
    s.rally = 0;
    launch(s, i, v, w);
    p.shot = ShotKind::Serve;
    p.stamina = maxf(0.f, p.stamina - 0.02f);
    emit(s, EventType::Hit, i, b.p, clampf(p.lastSpeed / 44.f, 0.2f, 1.f), int(ShotKind::Serve));
    setPhase(p, PlayerPhase::Follow);
}

// ---- Movement ----------------------------------------------------------------------------

void movePlayer(MatchState& s, int i, float dx, float dz, float speedScale, float push = 1.f) {
    Player& p = s.pl[i];
    const SurfaceParams sp = surfaceParams(s.cfg.surface);
    const float m = hypot2(dx, dz);
    if (m > 1.f) {
        dx /= m;
        dz /= m;
    }
    const float vmax = topSpeed(s, i) * speedScale;
    const float wx = dx * vmax, wz = dz * vmax;
    const float ex = wx - p.vx, ez = wz - p.vz;
    const float e = hypot2(ex, ez);
    // Turning into a run is crisp; stopping depends on the surface.
    const bool braking = wx * p.vx + wz * p.vz <= 0.1f || m < 0.1f;
    const float a = (braking ? sp.brake : sp.accel) * push * kDt;
    const float k = e > a ? a / e : 1.f;
    p.vx += ex * k;
    p.vz += ez * k;
    p.p.x = clampf(p.p.x + p.vx * kDt, -9.2f, 9.2f);
    const float sd = side(i);
    p.p.z = sd * clampf((p.p.z + p.vz * kDt) * sd, 0.7f, 18.0f);
    const float effort = hypot2(p.vx, p.vz) / 7.f;
    const float rate = effort > 0.6f ? -0.030f * effort * (1.3f - 0.7f * s.cfg.stats[i].stamina) : 0.045f;
    p.stamina = clampf(p.stamina + rate * kDt, 0.f, 1.f);
}

void walkTo(MatchState& s, int i, float x, float z, float scale) {
    const float dx = x - s.pl[i].p.x, dz = z - s.pl[i].p.z;
    const float d = hypot2(dx, dz);
    const float k = d > 1e-4f ? minf(1.f, d / 0.6f) / d : 0.f;
    movePlayer(s, i, dx * k, dz * k, scale);
}

void servePositions(const MatchState& s, float out[2][2]) {
    const int sv = s.score.server, rc = 1 - sv;
    const float right = deuceCourt(s.score) ? 1.f : -1.f;
    out[sv][0] = side(sv) * right * 0.95f;
    out[sv][1] = side(sv) * (kHalfLength + 0.46f);
    out[rc][0] = side(rc) * right * 3.1f;
    out[rc][1] = side(rc) * (kHalfLength + 1.2f);
}

// Is there still time to swing at the toss?
bool fallable(const Ball& b) {
    const float t = kServeMinLag;
    return !b.held && b.p.y + b.v.y * t - 0.5f * kGravity * t * t > kServeLow - 0.06f;
}

void beginCommit(Player& p, const Intercept& ic, bool dive) {
    p.contact = ic.c;
    p.timeToContact = ic.ticks * kDt;
    p.stanceX = ic.sx;
    p.stanceZ = ic.sz;
    p.stroke = ic.stroke;
    p.charge = p.planted = 0;
    setPhase(p, dive ? PlayerPhase::Dive : PlayerPhase::Commit);
}

void updatePlayer(MatchState& s, int i, const PlayerInput& in) {
    Player& p = s.pl[i];
    const float sd = side(i);
    p.phaseT += kDt;
    float mx = in.mx, mz = in.mz;
    const float m = hypot2(mx, mz);
    if (m > 1.f) {
        mx /= m;
        mz /= m;
    }
    const float wx = sd * mx, wz = -sd * mz;
    const uint8_t pressed = in.buttons & ~p.prevButtons;
    const uint8_t released = p.prevButtons & ~in.buttons;
    p.prevButtons = in.buttons;
    const auto pick = [](uint8_t b) -> uint8_t {
        return b & kBtnTopspin ? kBtnTopspin : b & kBtnSlice ? kBtnSlice : b & kBtnLob ? kBtnLob : 0;
    };

    if (s.phase == PointPhase::PreServe) {
        float pos[2][2];
        servePositions(s, pos);
        walkTo(s, i, pos[i][0], pos[i][1], 0.62f);
        return;
    }
    if (s.phase == PointPhase::PointOver || s.phase == PointPhase::MatchOver) {
        if (p.phase == PlayerPhase::GetUp && p.phaseT < kGetUp) return movePlayer(s, i, 0, 0, 0.5f);
        if (p.phase != PlayerPhase::Free) setPhase(p, PlayerPhase::Free);
        return movePlayer(s, i, 0, 0, 0.3f);
    }

    p.aimX += (mx - p.aimX) * 0.14f;
    p.aimZ += (mz - p.aimZ) * 0.14f;

    switch (p.phase) {
        case PlayerPhase::ServeReady: {
            const float right = deuceCourt(s.score) ? 1.f : -1.f;
            const float lateral = p.p.x * sd * right;  // distance from the centre mark
            float vx = mx * right;
            if ((vx > 0 && lateral > 3.9f) || (vx < 0 && lateral < 0.25f)) vx = 0;
            movePlayer(s, i, vx * right * sd, 0, 0.32f);
            if (pressed && s.phaseT > 0.25f) {
                p.button = pick(pressed);
                p.timeToContact = 0;
                p.quality = 0;
                setPhase(p, PlayerPhase::Toss);
                emit(s, EventType::Toss, i, p.p);
            }
            return;
        }
        case PlayerPhase::Toss: {
            movePlayer(s, i, 0, 0, 0.3f);
            Ball& b = s.ball;
            if (b.held && p.phaseT >= kTossRelease) {
                b.held = 0;
                b.p = {p.p.x + sd * 0.14f, 1.90f, p.p.z - sd * 0.44f};
                b.v = {0, 5.4f, -sd * 0.12f};
                b.w = {};
            }
            if (p.timeToContact > 0) {
                p.timeToContact -= kDt;
                if (p.timeToContact <= kDt * 0.5f) {
                    p.timeToContact = 0;
                    strikeServe(s, i);
                }
                return;
            }
            const uint8_t trig = p.phaseT > 0.52f && fallable(b) ? uint8_t(pressed | released) : uint8_t(0);
            if (trig) {
                if (pressed) p.button = pick(pressed);
                const float off = p.phaseT - kServeIdeal;
                p.quality = 1.f - clampf(off < 0 ? -off / kServeEarly : off / kServeLate, 0.f, 1.f);
                if (absf(off) < 0.035f) p.quality = 1.f;
                // Swing so that racket and ball meet inside the reachable band: wait for a high toss, hurry for a low one.
                const auto fallsTo = [&](float y) { return (b.v.y + std::sqrt(maxf(0.f, b.v.y * b.v.y + 2 * kGravity * (b.p.y - y)))) / kGravity; };
                p.timeToContact = maxf(kServeMinLag, clampf(kServeLag, fallsTo(kServeHigh), maxf(fallsTo(kServeHigh), fallsTo(kServeLow))));
            } else if (b.v.y < 0 && b.p.y < 1.3f) {  // let it drop, catch it, go again
                b.held = 1;
                b.v = {};
                setPhase(p, PlayerPhase::ServeReady);
            }
            return;
        }
        case PlayerPhase::Free:
            movePlayer(s, i, wx, wz, 1.f);
            if (in.buttons && s.ball.live && s.ball.hitter != i) {
                p.button = pick(pressed ? pressed : in.buttons);
                setPhase(p, PlayerPhase::Armed);
            }
            break;
        case PlayerPhase::Armed:
            movePlayer(s, i, wx, wz, 1.f);
            if (pressed) p.button = pick(pressed);
            if (!s.ball.live || s.ball.hitter == i) setPhase(p, PlayerPhase::Free);
            break;
        case PlayerPhase::Commit:
        case PlayerPhase::Dive: {
            const bool dive = p.phase == PlayerPhase::Dive;
            if (pressed) p.button = pick(pressed);
            p.timeToContact -= kDt;
            const float dx = p.stanceX - p.p.x, dz = p.stanceZ - p.p.z;
            const float d = hypot2(dx, dz);
            const float vmax = topSpeed(s, i);
            if (dive) {
                // The last push off the outside leg is quicker than any running step.
                const float burst = vmax * 1.3f, want = clampf(d / maxf(p.timeToContact, 0.08f), 0.f, burst);
                if (d > 1e-3f) movePlayer(s, i, dx / d * want / burst, dz / d * want / burst, 1.3f, kStepPush);
            } else {
                // Arrive early and settle: that settling time is the charge.
                const float want = clampf(d / maxf(minf(p.timeToContact - 0.05f, 0.16f), kDt), 0.f, vmax);
                if (d > 1e-3f) movePlayer(s, i, dx / d * want / vmax, dz / d * want / vmax, 1.f, kStepPush);
                else movePlayer(s, i, 0, 0, 1.f, kStepPush);
                if (d < 0.30f) {
                    p.planted += kDt;
                    p.charge = minf(1.f, p.planted / kFullCharge);
                }
            }
            if (!s.ball.live) {
                setPhase(p, PlayerPhase::Free);
            } else if (p.timeToContact <= kDt * 0.5f) {
                p.timeToContact = 0;
                strike(s, i, dive);
            }
            return;
        }
        case PlayerPhase::Follow:
            movePlayer(s, i, wx, wz, p.phaseT < 0.12f ? 0.25f : 0.7f);
            if (p.phaseT > kFollow) setPhase(p, PlayerPhase::Free);
            return;
        case PlayerPhase::GetUp:
            movePlayer(s, i, 0, 0, 1.f);
            if (p.phaseT > kGetUp) setPhase(p, PlayerPhase::Free);
            return;
    }

    if (p.phase == PlayerPhase::Armed) {
        const Intercept ic = findIntercept(s, i, kAssist, kReach, 3.f);
        if (ic.ok) {
            // A ball within arm's length now may sit up nicely a step later: while there is time, hold out for that one.
            if (ic.ticks * kDt > 0.30f && absf(ic.c.y - 1.05f) > 0.15f) {
                const Intercept better = findIntercept(s, i, 40.f, kReach, 3.f);
                if (better.ok && better.ticks != ic.ticks && better.ticks > ic.ticks) return;
            }
            beginCommit(p, ic, false);
        } else {
            const Intercept save = findIntercept(s, i, kDiveReach + 1.0f, kDiveReach, 0.36f);
            const float run = hypot2(p.vx, p.vz);
            if (save.ok && run > 2.0f && save.c.y < 1.7f) {
                beginCommit(p, save, true);
                emit(s, EventType::Dive, i, p.p);
            }
        }
    }
}

// ---- Rules -------------------------------------------------------------------------------

void holdBall(MatchState& s) {
    const Player& sv = s.pl[s.score.server];
    const float sd = side(s.score.server);
    s.ball.p = {sv.p.x - sd * 0.25f, 1.05f, sv.p.z - sd * 0.35f};
}

void beginServe(MatchState& s) {
    s.phase = PointPhase::PreServe;
    s.phaseT = 0;
    s.rally = 0;
    s.ball = Ball{};
    holdBall(s);
    s.landingT = 0;
    for (Player& p : s.pl) setPhase(p, PlayerPhase::Free);
    float to[2][2];
    servePositions(s, to);
    for (int i = 0; i < 2; ++i) {  // cut to the next serve; nobody wants to watch the walk back
        Player& p = s.pl[i];
        if (hypot2(p.p.x - to[i][0], p.p.z - to[i][1]) < 0.5f) continue;
        p.p.x = to[i][0];
        p.p.z = to[i][1];
        p.vx = p.vz = 0;
    }
}

void awardGame(MatchState& s, int w) {
    Score& sc = s.score;
    sc.games[w]++;
    sc.points[0] = sc.points[1] = 0;
    const bool wasTb = sc.tiebreak;
    sc.tiebreak = 0;
    const int set = sc.sets[0] + sc.sets[1];
    sc.history[set][0] = sc.games[0];
    sc.history[set][1] = sc.games[1];
    const int g = s.cfg.gamesPerSet;
    const int lead = sc.games[w] - sc.games[1 - w];
    if (wasTb || (sc.games[w] >= g && lead >= 2)) {
        sc.sets[w]++;
        emit(s, EventType::SetEnd, w, {});
        if (sc.sets[w] >= s.cfg.setsToWin) {
            sc.winner = int8_t(w);
            emit(s, EventType::MatchEnd, w, {});
        } else {
            sc.games[0] = sc.games[1] = 0;
        }
    } else {
        emit(s, EventType::GameEnd, w, {});
        if (sc.games[0] == g && sc.games[1] == g) sc.tiebreak = 1;
    }
    sc.server = wasTb ? uint8_t(1 - sc.tbFirst) : uint8_t(1 - sc.server);
    if (sc.tiebreak) sc.tbFirst = sc.server;
    for (Player& p : s.pl) p.stamina = minf(1.f, p.stamina + 0.35f);
}

void endPoint(MatchState& s, int w, PointEnd how) {
    if (!s.ball.live) return;
    s.ball.live = 0;
    s.pointWinner = int8_t(w);
    s.end = how;
    s.phase = PointPhase::PointOver;
    s.phaseT = 0;
    Score& sc = s.score;
    sc.faults = 0;
    emit(s, EventType::PointEnd, w, s.ball.p, minf(1.f, s.rally / 14.f), int(how));
    for (Player& p : s.pl) p.stamina = minf(1.f, p.stamina + 0.12f);
    sc.points[w]++;
    const int a = sc.points[w], b = sc.points[1 - w];
    if (sc.tiebreak) {
        if (a >= 7 && a - b >= 2) return awardGame(s, w);
        if ((a + b) % 2 == 1) sc.server = uint8_t(1 - sc.server);
        return;
    }
    if (a >= 4 && a - b >= 2) return awardGame(s, w);
    if (a >= 4 && a == b) sc.points[0] = sc.points[1] = 3;  // back to deuce
}

bool inServiceBox(const MatchState& s, Vec3 p) {
    const int i = s.ball.hitter;
    const float right = deuceCourt(s.score) ? 1.f : -1.f;
    const float x = p.x * side(i) * -right;  // box is diagonal
    const float z = -p.z * side(i);
    return z > 0 && z <= kServiceLine + kBallR && x >= -kBallR && x <= kHalfWidth + kBallR;
}

void onBounce(MatchState& s) {
    Ball& b = s.ball;
    const float impact = clampf(length(b.v) / 30.f, 0.f, 1.f);
    if (b.bounces < 250) b.bounces++;
    emit(s, EventType::Bounce, b.hitter, b.p, impact, b.bounces);
    if (!b.live) return;
    const int h = b.hitter, o = 1 - h;
    if (b.bounces == 1) {
        if (b.isServe) {
            if (!inServiceBox(s, b.p)) {
                if (++s.score.faults >= 2) {
                    endPoint(s, o, PointEnd::DoubleFault);
                } else {
                    b.live = 0;
                    emit(s, EventType::Fault, h, b.p);
                    s.phase = PointPhase::PointOver;
                    s.phaseT = 1.6f;
                    s.end = PointEnd::None;
                    s.pointWinner = -1;
                }
            } else if (b.cord) {
                b.live = 0;
                emit(s, EventType::Let, h, b.p);
                s.phase = PointPhase::PointOver;
                s.phaseT = 1.6f;
                s.end = PointEnd::None;
                s.pointWinner = -1;
            } else {
                s.phase = PointPhase::Rally;
            }
            return;
        }
        if (b.p.z * side(o) < 0) return endPoint(s, o, PointEnd::Net);
        if (absf(b.p.x) > kHalfWidth + kBallR || absf(b.p.z) > kHalfLength + kBallR)
            return endPoint(s, o, PointEnd::Out);
    } else {
        endPoint(s, h, b.isServe ? PointEnd::Ace : PointEnd::Winner);
    }
}

}  // namespace

// ---- Public ------------------------------------------------------------------------------

float netHeight(float x) { return lerpf(0.914f, 1.07f, minf(1.f, absf(x) / kNetPostX)); }

SurfaceParams surfaceParams(Surface s) {
    switch (s) {
        case Surface::Clay: return {0.88f, 0.78f, 17.f, 12.f};
        case Surface::Grass: return {0.76f, 0.42f, 17.f, 15.f};
        default: return {0.83f, 0.62f, 20.f, 20.f};
    }
}

void integrateBall(Ball& b, float dt) {
    const float sp = length(b.v);
    Vec3 a{0, -kGravity, 0};
    if (sp > 0.1f) {
        a = a - b.v * (kDragK * sp);
        const float w = length(b.w);
        if (w > 1.f) {
            const float cl = 1.f / (2.f + sp / (w * kBallR));
            a = a + cross(b.w, b.v) * (kLiftK * cl * sp / w);
        }
    }
    b.v = b.v + a * dt;
    b.p = b.p + b.v * dt;
    b.w = b.w * (1.f - 0.10f * dt);
}

bool bounceBall(Ball& b, const SurfaceParams& sp) {
    if (b.p.y > kBallR || b.v.y >= 0) return false;
    b.p.y = kBallR;
    const float vn = -b.v.y;
    if (vn < 0.35f) {  // rolling out
        b.v = {b.v.x * 0.985f, 0, b.v.z * 0.985f};
        b.w = b.w * 0.9f;
        return false;
    }
    const float e = sp.restitution - 0.008f * minf(vn, 12.f);
    // Slip of the contact patch, resisted by friction up to the point where the ball rolls.
    const float ux = b.v.x + b.w.z * kBallR;
    const float uz = b.v.z - b.w.x * kBallR;
    const float u = hypot2(ux, uz);
    if (u > 1e-4f) {
        const float j = minf(0.4f * u, sp.friction * (1.f + e) * vn);
        const float jx = -ux / u * j, jz = -uz / u * j;
        b.v.x += jx;
        b.v.z += jz;
        b.w.x -= 1.5f * jz / kBallR;
        b.w.z += 1.5f * jx / kBallR;
    }
    b.v.y = vn * e;
    return true;
}

// Finds the launch velocity that lands on the target with the wanted pace and spin. If that
// pace cannot clear the net and still drop in, it backs off until it can: exactly what a
// player does.
Vec3 solveShot(Vec3 from, float tx, float tz, float speed, float topspin, float sidespin,
               float netClearance, Vec3& spinOut) {
    const float dx = tx - from.x, dz = tz - from.z;
    const float dist = maxf(hypot2(dx, dz), 0.5f);
    const float ux = dx / dist, uz = dz / dist;
    Vec3 v;
    for (int attempt = 0; attempt < 26; ++attempt) {
        const float t = dist / speed;
        float vy = (kBallR - from.y + 0.5f * kGravity * t * t) / t;
        float side = 0;  // lateral correction as a slope
        float clearance = 0;
        for (int it = 0; it < 14; ++it) {
            const float n = std::sqrt(1.f + side * side);
            const float cx = (ux - uz * side) / n, cz = (uz + ux * side) / n;
            v = {cx * speed, vy, cz * speed};
            // topspin axis = up x travel
            spinOut = {cz * topspin, sidespin, -cx * topspin};
            Ball b;
            b.p = from;
            b.v = v;
            b.w = spinOut;
            clearance = 9;
            float prevZ = b.p.z, land = 0, off = 0;
            for (int k = 0; k < 480; ++k) {
                integrateBall(b, kDt);
                if ((prevZ > 0) != (b.p.z > 0)) clearance = b.p.y - netHeight(b.p.x);
                prevZ = b.p.z;
                if (b.p.y <= kBallR && b.v.y < 0) break;
            }
            const float rx = b.p.x - from.x, rz = b.p.z - from.z;
            land = rx * ux + rz * uz;
            off = -rx * uz + rz * ux;
            const float err = dist - land;
            if (absf(err) < 0.03f && absf(off) < 0.03f) break;
            vy += err * (0.55f * kGravity / speed);
            side -= off / dist;
        }
        if (clearance >= netClearance) return v;
        speed *= 0.945f;
    }
    return v;
}

PlayerInput aiInput(MatchState& s, int i) {
    PlayerInput out;
    Player& p = s.pl[i];
    const Player& opp = s.pl[1 - i];
    const AiProfile& ai = s.cfg.profile[i];
    const float sd = side(i);
    const Ball& b = s.ball;

    const auto goTo = [&](float x, float z) {
        const float dx = (x - p.p.x) * sd, dz = -(z - p.p.z) * sd;
        const float d = hypot2(dx, dz);
        if (d < 0.10f) return;
        const float k = minf(1.f, d / 0.7f) / d;
        out.mx = dx * k;
        out.mz = dz * k;
    };

    if (s.phase == PointPhase::PreServe || s.phase == PointPhase::PointOver || s.phase == PointPhase::MatchOver) {
        p.aiHitSeen = 0xffff;
        return out;
    }

    if (p.phase == PlayerPhase::ServeReady) {
        if (p.phaseT > 1.85f) {  // two bounces of the ball, hands together, a look up
            const bool second = s.score.faults > 0;
            const float u = s.rng.unit();
            p.aiButton = second ? kBtnLob : (u < 0.62f ? kBtnTopspin : u < 0.85f ? kBtnSlice : kBtnLob);
            p.aiAimX = (s.rng.unit() < 0.5f ? -1.f : 1.f) * lerpf(0.35f, 0.95f, ai.aggression) * (second ? 0.4f : 1.f);
            p.aiReact = minf(kServeIdeal + 0.060f, kServeIdeal + s.rng.bell() * lerpf(0.30f, 0.18f, ai.skill));
            out.buttons = p.aiButton;
        }
        return out;
    }
    if (p.phase == PlayerPhase::Toss) {
        out.mx = p.aiAimX;
        out.buttons = p.phaseT > p.aiReact ? p.aiButton : uint8_t(0);
        return out;
    }

    const bool incoming = b.live && b.hitter == 1 - i;
    if (p.aiHitSeen != s.hitCount) {  // someone just struck the ball
        p.aiHitSeen = s.hitCount;
        p.aiReact = lerpf(0.52f, 0.24f, ai.skill) * (0.7f + 0.6f * s.rng.unit());
        p.aiNoise = s.rng.bell() * lerpf(0.9f, 0.18f, ai.skill);
        p.aiLead = lerpf(0.16f, 0.62f, ai.skill) * (0.55f + 0.6f * s.rng.unit());
        p.aiButton = 0;
    }
    if (p.aiReact > 0) p.aiReact -= kDt;

    if (incoming && p.phase != PlayerPhase::Follow) {
        if (p.phase == PlayerPhase::Commit || p.phase == PlayerPhase::Dive) {
            out.mx = p.aiAimX;
            out.mz = p.aiAimZ;
            return out;
        }
        if (p.aiReact > 0) return out;
        // Judge out balls: better players let them go.
        if (b.bounces == 0 && !b.isServe) {
            const float over = maxf(absf(s.landing.x) - kHalfWidth, absf(s.landing.z) - kHalfLength);
            if (over > lerpf(0.9f, 0.18f, ai.skill)) return out;
        }
        const Intercept ic = findIntercept(s, i, 40.f, kReach, 3.f);
        const float t = ic.ticks * kDt;
        if (ic.ok) goTo(ic.sx + p.aiNoise * minf(1.f, t), ic.sz);
        else goTo(s.landing.x * 1.12f, sd * maxf(2.f, s.landing.z * sd + 1.6f));

        if ((ic.ok && t < p.aiLead) || (!ic.ok && (b.bounces || s.landingT < 0.3f))) {
            if (!p.aiButton) {
                // Choose the shot once, from the picture in front of us.
                const float oppX = opp.p.x * sd;               // our player space
                const float oppDepth = opp.p.z * side(1 - i);
                const bool atNet = oppDepth < 6.f;
                const bool stretched = !ic.ok || ic.d > 1.4f;
                const float u = s.rng.unit();
                p.aiButton = kBtnTopspin;
                if (atNet) p.aiButton = u < 0.38f ? kBtnLob : kBtnTopspin;
                else if (stretched) p.aiButton = u < 0.25f ? kBtnLob : u < 0.7f ? kBtnSlice : kBtnTopspin;
                else if (u < 0.12f) p.aiButton = kBtnSlice;
                const bool attack = s.rng.unit() < lerpf(0.35f, 0.9f, ai.aggression);
                const float open = oppX > 0 ? -1.f : 1.f;
                const float dir = s.rng.unit() < 0.76f ? open : -open;
                const float mag = attack ? lerpf(0.6f, 1.f, ai.aggression) : 0.45f * s.rng.unit();
                p.aiAimX = dir * mag * (stretched ? 0.65f : 1.f);
                p.aiAimZ = attack ? 0.5f * s.rng.unit() - 0.05f : 0.15f;
                if (p.aiButton == kBtnSlice && !stretched && oppDepth > 12.6f && s.rng.unit() < 0.30f)
                    p.aiAimZ = -1.f;  // drop shot
                p.aiApproach = (ic.ok && ic.sz * sd < 9.5f && s.rng.unit() < ai.netRush + 0.15f) ? 1 : 0;
            }
            out.buttons = p.aiButton;
        }
        return out;
    }

    // Recover: split the angle the opponent can hit, or close the net.
    if (b.isServe && !b.live) return out;
    if (b.live && b.hitter == i) {
        if (p.aiApproach) goTo(s.landing.x * 0.35f, sd * 3.3f);
        else goTo(-s.landing.x * 0.10f + s.landing.x * 0.25f, sd * lerpf(13.6f, 12.9f, ai.aggression));
    } else if (s.phase == PointPhase::Serve) {
        // Ready to return: cover the box the serve has to land in.
        const float right = deuceCourt(s.score) ? 1.f : -1.f;
        if (i != s.score.server) goTo(sd * right * 3.0f, sd * (kHalfLength + 1.15f));
    }
    return out;
}

Expected expectHit(const MatchState& s, int who) {
    Expected e;
    const Intercept ic = findIntercept(s, who, 40.f, 1.2f, 3.f);
    if (!ic.ok) return e;
    e.ok = true;
    e.volley = ic.volley;
    e.stroke = ic.stroke;
    e.time = ic.ticks * kDt;
    e.contact = ic.c;
    return e;
}

void feedBall(MatchState& s, int who, Vec3 from, float tx, float tz, float speed, float topspin) {
    s.ball = Ball{};
    s.ball.p = from;
    s.phase = PointPhase::Rally;
    s.phaseT = 0;
    s.end = PointEnd::None;
    s.pointWinner = -1;
    s.rally = 0;
    Vec3 w;
    const Vec3 v = solveShot(from, tx, tz, speed, topspin, 0.f, 0.25f, w);
    launch(s, who, v, w);
}

void initMatch(MatchState& s, const MatchConfig& cfg) {
    s = MatchState{};
    s.cfg = cfg;
    s.rng.s = cfg.seed ? cfg.seed * 2654435761u | 1u : 1u;
    s.score.server = uint8_t(s.rng.next() >> 31);
    s.pl[0].p = {1.5f, 0, 14.5f};
    s.pl[1].p = {-1.5f, 0, -14.5f};
    beginServe(s);
}

void step(MatchState& s, const PlayerInput rawIn[2]) {
    s.tick++;
    s.phaseT += kDt;
    for (int i = 0; i < 2; ++i) {
        const PlayerInput in = s.cfg.ai[i] ? aiInput(s, i) : rawIn[i];
        updatePlayer(s, i, in);
    }

    Ball& b = s.ball;
    if (b.held) {
        holdBall(s);
    } else {
        const Vec3 before = b.p;
        const int f = stepBall(b, surfaceParams(s.cfg.surface));
        if (f & kHitNet) emit(s, EventType::NetHit, b.hitter, before, 0.6f);
        if (f & kHitCord) {
            emit(s, EventType::NetCord, b.hitter, before, 0.4f);
            predictLanding(s);
            for (Player& p : s.pl)  // the ball changed course: re-read it
                if (p.phase == PlayerPhase::Commit || p.phase == PlayerPhase::Dive) setPhase(p, PlayerPhase::Armed);
        }
        if ((f & kHitBounce) && (b.live || b.hitter >= 0)) onBounce(s);
        if ((f & kHitWall) && b.live)
            endPoint(s, b.bounces ? b.hitter : 1 - b.hitter,
                     b.bounces ? (b.isServe ? PointEnd::Ace : PointEnd::Winner) : PointEnd::Out);
    }

    if (s.phase == PointPhase::PreServe) {
        float pos[2][2];
        servePositions(s, pos);
        bool there = true;
        for (int i = 0; i < 2; ++i)
            there &= hypot2(s.pl[i].p.x - pos[i][0], s.pl[i].p.z - pos[i][1]) < 0.12f;
        if ((there && s.phaseT > 0.7f) || s.phaseT > 9.f) {
            s.phase = PointPhase::Serve;
            s.phaseT = 0;
            setPhase(s.pl[s.score.server], PlayerPhase::ServeReady);
        }
    } else if (s.phase == PointPhase::PointOver && s.phaseT > 2.6f) {
        if (s.score.winner >= 0) {
            s.phase = PointPhase::MatchOver;
            s.phaseT = 0;
        } else {
            beginServe(s);
        }
    }
}

uint32_t hashState(const MatchState& s) {
    uint32_t h = 2166136261u;
    const auto mix = [&](uint32_t v) { h = (h ^ v) * 16777619u; };
    const auto mixf = [&](float f) {
        uint32_t u;
        std::memcpy(&u, &f, 4);
        mix(u);
    };
    const auto mixv = [&](Vec3 v) { mixf(v.x), mixf(v.y), mixf(v.z); };
    mix(s.tick), mix(s.rng.s), mix(s.hitCount), mix(uint32_t(s.phase)), mixf(s.phaseT);
    mixv(s.ball.p), mixv(s.ball.v), mixv(s.ball.w);
    for (const Player& p : s.pl) {
        mixv(p.p), mixf(p.vx), mixf(p.vz), mix(uint32_t(p.phase)), mixf(p.stamina);
        mixf(p.charge), mixf(p.timeToContact), mixf(p.aimX), mixf(p.aiReact);
    }
    for (int i = 0; i < 2; ++i) mix(s.score.points[i] | s.score.games[i] << 8 | s.score.sets[i] << 16);
    return h;
}

}  // namespace tennis
