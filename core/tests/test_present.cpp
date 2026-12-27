// The layer between the match and an engine: frame pacing, coordinates, swing timing, the drill.
#include <algorithm>
#include <cstdio>
#include <vector>
#include "tennis/session.h"
#include "tennis/swing.h"
#include "tennis/unreal_space.h"
using namespace tennis;

static int failures = 0, checks = 0;
#define CHECK(c) do { ++checks; if (!(c)) { ++failures; printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #c); } } while (0)

static MatchConfig ai(uint32_t seed) {
    MatchConfig c;
    c.seed = seed;
    c.ai[0] = c.ai[1] = 1;
    c.profile[0].skill = c.profile[1].skill = .7f;
    return c;
}
static int countEvents = 0;
static void onEvent(void*, const Event&, const MatchState&) { countEvents++; }

static void pacing() {
    puts("the same match at any frame rate");
    for (float fps : {30.f, 60.f, 97.f, 240.f}) {
        Session a;
        a.startMatch(ai(9));
        countEvents = 0;
        while (a.state().tick < 120 * 60) a.advance(1.f / fps, onEvent);
        MatchState s;
        initMatch(s, ai(9));
        const uint32_t before = s.eventCount;
        PlayerInput in[2];
        while (s.tick < a.state().tick) step(s, in);
        CHECK(hashState(s) == hashState(a.state()));
        CHECK(uint32_t(countEvents) == s.eventCount - before);
    }
    Session h;
    h.startMatch(ai(9));
    CHECK(h.advance(5.f) <= 12);  // a hitch does not fast-forward the match
}

static void taps() {
    puts("a tap shorter than a tick still tosses the ball");
    for (uint32_t seed = 1; seed < 6; ++seed) {
        MatchConfig c = ai(seed);
        c.ai[0] = c.ai[1] = 0;
        Session s;
        s.startMatch(c);
        const int sv = s.state().score.server;
        while (s.state().pl[sv].phase != PlayerPhase::ServeReady || s.state().phaseT < .4f) s.advance(1 / 60.f);
        PlayerInput in;
        in.buttons = kBtnTopspin;
        s.input(sv, in);
        in.buttons = 0;
        s.input(sv, in);
        s.advance(1 / 60.f);
        s.advance(1 / 60.f);
        CHECK(s.state().pl[sv].phase == PlayerPhase::Toss);
    }
}

static void smoothness() {
    puts("motion between ticks is smooth");
    Session s;
    s.startMatch(ai(4));
    s.advance(1 / 240.f);
    View a = s.view();
    float worstBody = 0, worstBall = 0;
    for (int i = 0; i < 240 * 90; ++i) {
        s.advance(1 / 240.f);
        const View b = s.view();
        for (int k = 0; k < 2; ++k)
            if (!a.body[k].cut && !b.body[k].cut) worstBody = std::max(worstBody, hypot2(b.body[k].x - a.body[k].x, b.body[k].z - a.body[k].z));
        if (s.state().ball.live && s.state().phaseT > .1f) worstBall = std::max(worstBall, length(b.ball - a.ball));
        a = b;
    }
    printf("  largest step per 1/240 s: body %.3f m, ball %.3f m\n", worstBody, worstBall);
    CHECK(worstBody < .03f);
    CHECK(worstBall < .30f);
}

static void space() {
    puts("Unreal coordinates");
    const Vec3 fwd = toUnrealDir({0, 0, -1}), right = toUnrealDir({1, 0, 0}), up = toUnrealDir({0, 1, 0});
    CHECK(fwd.x == 1 && right.y == 1 && up.z == 1);
    // Converting a turning vector must agree with turning the converted one.
    const Vec3 w{.3f, -.7f, .2f}, v{1.1f, .4f, -.9f};
    const Vec3 a = toUnrealDir(cross(w, v)), b = cross(toUnrealSpin(w), toUnrealDir(v));
    CHECK(length(a - b) < 1e-5f);
}

static std::vector<StrokeClip> library() {
    const auto bit = [](ShotKind k) { return uint8_t(1u << int(k)); };
    const uint8_t drive = bit(ShotKind::Topspin) | bit(ShotKind::Lob), slice = bit(ShotKind::Slice) | bit(ShotKind::Drop);
    return {
        {Motion::Forehand, drive, 1.9f, .85f, {.95f, 1.0f, .5f}},  {Motion::Forehand, drive, 1.7f, .75f, {.9f, .6f, .5f}},
        {Motion::Forehand, slice, 1.6f, .70f, {.95f, .9f, .5f}},   {Motion::Forehand, bit(ShotKind::Volley), .9f, .35f, {.8f, 1.35f, .6f}},
        {Motion::Backhand, drive, 1.9f, .80f, {-.85f, 1.0f, .5f}}, {Motion::Backhand, slice, 1.7f, .75f, {-.9f, .9f, .5f}},
        {Motion::Backhand, bit(ShotKind::Volley), .9f, .35f, {-.75f, 1.3f, .6f}},
        {Motion::Overhead, 0xff, 1.6f, .70f, {.2f, 2.5f, .3f}},    {Motion::Serve, 0xff, 2.8f, 1.35f, {.2f, 2.65f, .4f}},
    };
}

// Contact in the recording and contact in the match must be the same moment and the same place.
static void swings(bool drill) {
    puts(drill ? "drill: recorded strokes meet the ball" : "match: recorded strokes meet the ball");
    const std::vector<StrokeClip> lib = library();
    int hits = 0, seen = 0, late = 0, far = 0, fast = 0, jumps = 0, sideways = 0;
    float worstT = 0, worstTurn = 0;
    std::vector<float> gaps;
    for (uint32_t seed = 1; seed <= (drill ? 1u : 6u); ++seed) {
        Session s;
        if (drill) s.startDrill(ai(seed)); else s.startMatch(ai(seed));
        SwingTracker tr[2];
        float yaw[2] = {};
        SwingFrame last[2];
        uint16_t was = s.state().hitCount;
        const float dt = 1 / 60.f;
        for (int n = 0; n < 60 * (drill ? 120 : 180); ++n) {
            s.advance(dt);
            const View v = s.view();
            for (int i = 0; i < 2; ++i) {
                const SwingFrame f = tr[i].update(s.state(), v, i, lib.data(), int(lib.size()), dt);
                const float y = turnBody(yaw[i], s.state(), v, i, true, dt);
                if (!v.body[i].cut) worstTurn = std::max(worstTurn, absf(y - yaw[i]) / dt);
                yaw[i] = y;
                CHECK(f.clip < int(lib.size()));
                if (f.clip >= 0) {
                    CHECK(f.time >= 0 && f.time <= lib[f.clip].length + .1f);
                    fast += f.rate > 1.6f;
                    if (last[i].clip == f.clip && !f.started && !v.body[i].cut && length(f.nudge - last[i].nudge) > .16f) jumps++;
                }
                const bool hit = s.state().hitCount != was && s.state().ball.hitter == i;
                if (hit && !(drill && i == 1)) {
                    ++hits;
                    if (last[i].clip < 0) ++late;
                    else {
                        ++seen;
                        const float off = absf(f.time - f.sinceContact - lib[last[i].clip].contact);
                        const float before = absf(last[i].time - lib[last[i].clip].contact);
                        worstT = std::max(worstT, std::max(off, before - dt * 2.f));
                        if (s.state().pl[i].shot != ShotKind::Serve) {
                            const Player& p = s.state().pl[i];
                            const float sd = i ? -1.f : 1.f;
                            const Vec3 at = lib[last[i].clip].at + last[i].nudge;
                            const Vec3 strings{p.p.x + at.x * sd, at.y, p.p.z - at.z * sd};
                            gaps.push_back(length(strings - p.contact));
                        }
                    }
                    sideways += absf(yaw[i]) > .5f;
                }
                last[i] = f;
            }
            was = s.state().hitCount;
        }
        if (drill) { printf("  %d balls fed\n", s.feeds()); CHECK(s.feeds() > 30 && hits > s.feeds() - 5); }
    }
    std::sort(gaps.begin(), gaps.end());
    const float med = gaps[gaps.size() / 2], p95 = gaps[gaps.size() * 95 / 100];
    for (float g : gaps) far += g > .5f;
    printf("  %d hits, %d without a stroke, timing off by at most %.0f ms, strings to ball: typical %.0f cm, 95%% under %.0f cm, %d over 50 cm\n",
           hits, late, worstT * 1000, med * 100, p95 * 100, far);
    printf("  %d frames hurried, %d nudge jumps, %d not facing the net, fastest turn %.0f deg/s\n", fast, jumps, sideways, worstTurn * 57.3f);
    CHECK(late <= hits / 100);
    CHECK(worstT < .02f);
    CHECK(med < .12f);
    CHECK(p95 < .45f);
    CHECK(jumps == 0);
    CHECK(sideways <= hits / 20);
}

static void noRecordings() {
    puts("nothing breaks when there are no recordings yet");
    Session s;
    s.startMatch(ai(2));
    SwingTracker t;
    for (int n = 0; n < 60 * 60; ++n) {
        s.advance(1 / 60.f);
        CHECK(t.update(s.state(), s.view(), 0, nullptr, 0, 1 / 60.f).clip == -1);
    }
}

int main() {
    pacing(); taps(); smoothness(); space(); swings(true); swings(false); noRecordings();
    printf("%d checks, %d failed\n", checks, failures);
    return failures != 0;
}
