// The layer between the match and an engine: frame pacing, coordinates, the drill.
#include <algorithm>
#include <cstdio>
#include "tennis/session.h"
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
    // A body turned and then placed in Unreal must be the same as placed and then turned, whichever way it faces.
    using body::V3;
    const body::Quat q = body::euler(.4, -1.1, .7);
    const V3 p{.3, 1.2, -.5};
    for (const BodyAxes& x : {BodyAxes{}, BodyAxes{{1, 0, 0}, {0, 0, 1}, {0, 1, 0}}}) {
        CHECK(body::distance(x.place(q * p), x.turn(q) * x.place(p)) < 1e-9);
        CHECK(body::distance(x.read(x.place(p)), p) < 1e-12);
    }
    // Player 0 stands facing Unreal's X, player 1 facing back.
    for (double side : {1., -1.}) {
        const V3 m{.3, 1.2, .5}, at = BodyAxes{}.place(m) * 1;
        const Vec3 world = toUnrealPos({float(-m.x * side), float(m.y), float(-m.z * side)});
        CHECK(body::distance({at.x * side, at.y * side, at.z}, {world.x, world.y, world.z}) < 1e-4);
    }
}

static void drill() {
    puts("the ball machine keeps feeding and the player keeps up");
    Session s;
    s.startDrill(ai(1));
    uint16_t was = s.state().hitCount;
    int hits = 0;
    for (int n = 0; n < 60 * 120; ++n) {
        s.advance(1 / 60.f);
        hits += s.state().hitCount != was && s.state().ball.hitter == 0;
        was = s.state().hitCount;
    }
    printf("  %d balls fed, %d hit\n", s.feeds(), hits);
    CHECK(s.feeds() > 30 && hits > s.feeds() - 5);
}

int main() {
    pacing(); taps(); smoothness(); space(); drill();
    printf("%d checks, %d failed\n", checks, failures);
    return failures != 0;
}
