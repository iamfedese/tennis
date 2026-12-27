#include "tennis/session.h"

namespace tennis {
namespace {
constexpr float kMaxCatchUp = 0.1f;
constexpr float kFeedAfterHit = 1.45f;   // leaves time to recover before the next ball
constexpr float kFeedAfterMiss = 0.9f;

// Where the ball machine aims, in player 0's space: x to the right, z metres behind the net.
struct Feed {
    float x, z, speed, topspin;
};
constexpr Feed kFeeds[] = {
    {1.6f, 7.4f, 19.f, 120.f},   // comfortable forehand
    {-1.6f, 7.4f, 19.f, 120.f},  // comfortable backhand
    {3.5f, 7.6f, 19.f, 140.f},   // run wide, stop, hit
    {-3.4f, 7.6f, 19.f, 140.f},  // and all the way across
    {0.8f, 3.6f, 13.f, 20.f},    // short: move forward
    {1.0f, 10.4f, 21.f, 180.f},  // deep: give ground
    {3.2f, 6.2f, 20.f, 150.f},   // wide forehand again
};
constexpr int kFeedCount = int(sizeof(kFeeds) / sizeof(kFeeds[0]));
}  // namespace

void Session::begin() {
    prev_ = cur_;
    in_[0] = in_[1] = PlayerInput{};
    latched_[0] = latched_[1] = 0;
    acc_ = 0;
    seen_ = cur_.eventCount;
    cut_[0] = cut_[1] = true;
    feeds_ = 0;
    feedT_ = 0;
}

void Session::startMatch(const MatchConfig& cfg) {
    drill_ = false;
    initMatch(cur_, cfg);
    begin();
}

void Session::startDrill(const MatchConfig& cfg) {
    drill_ = true;
    MatchConfig c = cfg;
    c.ai[0] = 1;
    c.ai[1] = 0;
    initMatch(cur_, c);
    cur_.pl[0].p = {0, 0, 12.6f};
    cur_.pl[1].p = {0, 0, -17.f};
    cur_.phase = PointPhase::PointOver;
    cur_.phaseT = 0;
    cur_.ball.held = 0;
    cur_.ball.p = {0, kBallR, -12.f};
    begin();
}

void Session::drillTick() {
    const Ball& b = cur_.ball;
    const bool returned = b.live && b.hitter == 0;
    const bool waiting = b.live && b.hitter == 1;
    feedT_ = waiting ? 0 : feedT_ + kDt;
    if (waiting || feedT_ < (returned ? kFeedAfterHit : kFeedAfterMiss)) return;
    if (cur_.pl[0].phase == PlayerPhase::GetUp) return;
    const Feed& f = kFeeds[feeds_ % kFeedCount];
    cur_.score = Score{};
    cur_.pl[0].stamina = 1;
    feedBall(cur_, 1, {0.f, 1.1f, -11.6f}, f.x, f.z, f.speed, f.topspin);
    feeds_++;
    feedT_ = 0;
}

void Session::input(int who, const PlayerInput& in) {
    in_[who] = in;
    latched_[who] |= in.buttons;
}

int Session::advance(float seconds, EventFn onEvent, void* user) {
    acc_ = minf(acc_ + maxf(seconds, 0.f), kMaxCatchUp);
    int ticks = 0;
    while (acc_ >= kDt) {
        acc_ -= kDt;
        if (ticks++ == 0) cut_[0] = cut_[1] = false;
        prev_ = cur_;
        PlayerInput now[2] = {in_[0], in_[1]};
        for (int i = 0; i < 2; ++i) {
            now[i].buttons |= latched_[i];
            latched_[i] = 0;
        }
        if (drill_) drillTick();
        step(cur_, now);
        for (int i = 0; i < 2; ++i)
            if (hypot2(cur_.pl[i].p.x - prev_.pl[i].p.x, cur_.pl[i].p.z - prev_.pl[i].p.z) > 0.3f) cut_[i] = true;
        for (; seen_ != cur_.eventCount; ++seen_)
            if (onEvent) onEvent(user, cur_.events[seen_ % kEventRing], cur_);
    }
    return ticks;
}

View Session::view() const {
    View v;
    const float u = clampf(acc_ / kDt, 0.f, 1.f);
    const Vec3 jump = cur_.ball.p - prev_.ball.p;
    v.ball = length(jump) > 0.8f ? cur_.ball.p : prev_.ball.p + jump * u;
    const float ago = (1.f - u) * kDt;  // the view trails the newest state by this much
    for (int i = 0; i < 2; ++i) {
        const Player &a = prev_.pl[i], &b = cur_.pl[i];
        View::Body& o = v.body[i];
        const bool jumped = hypot2(b.p.x - a.p.x, b.p.z - a.p.z) > 0.3f;
        o.cut = cut_[i];
        o.x = jumped ? b.p.x : lerpf(a.p.x, b.p.x, u);
        o.z = jumped ? b.p.z : lerpf(a.p.z, b.p.z, u);
        o.vx = jumped ? b.vx : lerpf(a.vx, b.vx, u);
        o.vz = jumped ? b.vz : lerpf(a.vz, b.vz, u);
        o.timeToContact = b.timeToContact > 0 ? b.timeToContact + ago : 0;
        o.phaseT = maxf(0.f, b.phaseT - ago);
    }
    return v;
}

}  // namespace tennis
