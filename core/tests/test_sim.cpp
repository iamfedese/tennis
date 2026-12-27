#include <algorithm>
#include <cstdio>
#include <cstring>
#include <vector>
#include "tennis/sim.h"
using namespace tennis;

static int failures = 0, checks = 0;
#define CHECK(c) do { ++checks; if (!(c)) { ++failures; printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #c); } } while (0)

static MatchConfig aiMatch(uint32_t seed, Surface surf = Surface::Clay) {
    MatchConfig c;
    c.seed = seed;
    c.surface = surf;
    c.ai[0] = c.ai[1] = 1;
    c.profile[0].skill = c.profile[1].skill = .7f;
    return c;
}

// Pseudo-random but repeatable human.
static PlayerInput noise(Rng& r) {
    PlayerInput in;
    in.mx = r.unit() * 2 - 1;
    in.mz = r.unit() * 2 - 1;
    in.buttons = (r.next() & 7) == 0 ? uint8_t(1u << (r.next() % 3)) : 0;
    return in;
}

static void determinism() {
    puts("same seed, same match");
    MatchState a, b;
    initMatch(a, aiMatch(7));
    initMatch(b, aiMatch(7));
    PlayerInput in[2];
    for (int i = 0; i < 120 * 60; ++i) { step(a, in); step(b, in); }
    CHECK(hashState(a) == hashState(b));
    MatchState c;
    initMatch(c, aiMatch(8));
    for (int i = 0; i < 120 * 60; ++i) step(c, in);
    CHECK(hashState(a) != hashState(c));
}

static void rollback() {
    puts("rewinding to a snapshot and replaying the inputs reproduces the present");
    MatchConfig c = aiMatch(3);
    c.ai[0] = 0;
    MatchState s;
    initMatch(s, c);
    Rng r;
    for (int i = 0; i < 120 * 90; ++i) {
        MatchState snap = s;
        std::vector<PlayerInput> log;
        for (int k = 0; k < 8; ++k, ++i) {
            PlayerInput in[2];
            in[0] = noise(r);
            log.push_back(in[0]);
            step(s, in);
        }
        for (auto& l : log) { PlayerInput in[2]; in[0] = l; step(snap, in); }
        if (hashState(s) != hashState(snap)) { CHECK(!"diverged"); return; }
    }
    CHECK(true);
}

static void shots() {
    puts("shot solver clears the net and lands on target");
    Rng r;
    int bad = 0, net = 0;
    for (int i = 0; i < 400; ++i) {
        const Vec3 from{(r.unit() - .5f) * 9, .4f + r.unit() * 1.4f, 9 + r.unit() * 5};
        const float tx = (r.unit() - .5f) * 7.4f, tz = -(6 + r.unit() * 5.2f);
        Ball b;
        b.p = from;
        b.v = solveShot(from, tx, tz, 18 + r.unit() * 16, r.unit() * 400 - 150, 0, .2f, b.w);
        bool cleared = false;
        for (int k = 0; k < 900 && !(b.p.y <= kBallR && b.v.y < 0); ++k) {
            const float z = b.p.z;
            integrateBall(b, kDt);
            if (z > 0 && b.p.z <= 0) cleared = b.p.y > netHeight(b.p.x);
        }
        net += !cleared;
        bad += hypot2(b.p.x - tx, b.p.z - tz) > .35f;
    }
    CHECK(net == 0);
    CHECK(bad == 0);
}

static void spin() {
    puts("topspin dips and kicks, slice floats and skids, clay bites more than grass");
    auto fly = [](float w, Surface s, float& range, float& vyOut, float& vzOut) {
        Ball b;
        b.p = {0, 1, 0};
        b.v = {0, 3, 22};
        b.w = {w, 0, 0};
        while (!(b.p.y <= kBallR && b.v.y < 0)) integrateBall(b, kDt);
        range = b.p.z;
        bounceBall(b, surfaceParams(s));
        vyOut = b.v.y;
        vzOut = b.v.z;
    };
    float rt, yt, zt, rs, ys, zs, rg, yg, zg;
    fly(280, Surface::Clay, rt, yt, zt);
    fly(-180, Surface::Clay, rs, ys, zs);
    fly(0, Surface::Grass, rg, yg, zg);
    CHECK(rt < rs - 3);
    CHECK(yt > ys);
    CHECK(zt > zs);
    float rc, yc, zc;
    fly(0, Surface::Clay, rc, yc, zc);
    CHECK(zg > zc && yg < yc);
}

static void scoring() {
    puts("matches finish with legal scores on every surface");
    for (int surf = 0; surf < 3; ++surf) {
        MatchConfig c = aiMatch(40 + surf, Surface(surf));
        c.gamesPerSet = 2;
        MatchState s;
        initMatch(s, c);
        PlayerInput in[2];
        uint32_t seen = 0;
        int pts = 0, games = 0;
        while (s.phase != PointPhase::MatchOver && s.tick < 120u * 3000) {
            step(s, in);
            if (!s.score.tiebreak && (s.score.points[0] > 4 || s.score.points[1] > 4)) { CHECK(!"illegal score"); return; }
            for (; seen < s.eventCount; ++seen) {
                const EventType t = s.events[seen % kEventRing].type;
                pts += t == EventType::PointEnd;
                games += t == EventType::GameEnd || t == EventType::SetEnd;
            }
        }
        CHECK(s.phase == PointPhase::MatchOver);
        CHECK(s.score.winner >= 0 && s.score.sets[s.score.winner] == 1);
        CHECK(games == s.score.history[0][0] + s.score.history[0][1]);
        CHECK(pts >= games * 4);
    }
}

static void sane() {
    puts("nothing leaves the arena or goes NaN under random input");
    MatchConfig c = aiMatch(11);
    c.ai[0] = c.ai[1] = 0;
    MatchState s;
    initMatch(s, c);
    Rng r;
    for (int i = 0; i < 120 * 240; ++i) {
        PlayerInput in[2] = {noise(r), noise(r)};
        step(s, in);
        const bool ok = absf(s.ball.p.x) < 11 && absf(s.ball.p.z) < 20 && s.ball.p.y > 0 && s.ball.p.y < 30 &&
                        s.pl[0].p.z > 0 && s.pl[1].p.z < 0 && s.pl[0].stamina >= 0 && s.pl[0].stamina <= 1;
        if (!ok) {
            printf("  tick %d ball %.2f %.2f %.2f v %.1f %.1f %.1f p0z %.2f p1z %.2f\n", i, s.ball.p.x, s.ball.p.y, s.ball.p.z,
                   s.ball.v.x, s.ball.v.y, s.ball.v.z, s.pl[0].p.z, s.pl[1].p.z);
            CHECK(!"out of bounds");
            return;
        }
    }
    CHECK(s.hitCount > 0);
}

static void servePower() {
    puts("a well-timed serve is faster and goes in");
    auto serve = [](float at, float& speed) {
        MatchConfig c = aiMatch(5);
        c.ai[0] = c.ai[1] = 0;
        MatchState s;
        initMatch(s, c);
        const int sv = s.score.server;
        PlayerInput in[2];
        while (s.pl[sv].phase != PlayerPhase::ServeReady) step(s, in);
        for (int k = 0; k < 60; ++k) step(s, in);
        in[sv].buttons = kBtnTopspin;
        step(s, in);
        in[sv].buttons = 0;
        while (s.pl[sv].phase == PlayerPhase::Toss && s.pl[sv].phaseT < at) step(s, in);
        in[sv].buttons = kBtnTopspin;
        for (int k = 0; k < 200 && !s.hitCount; ++k) step(s, in);
        speed = s.pl[sv].lastSpeed;
        while (s.ball.bounces == 0 && s.phase == PointPhase::Serve) step(s, in);
        return s.phase == PointPhase::Rally;
    };
    float good, late;
    CHECK(serve(1.02f, good));
    serve(1.09f, late);
    CHECK(good > late + 6);
    serve(0.80f, late);
    CHECK(good > late + 6);
    CHECK(good > 40 && good < 60);
}

// However badly the swing is timed, the ball is met where a body can reach it.
static void serveHeight() {
    puts("every serve is struck at a height a player can reach");
    float lo = 9, hi = 0;
    int struck = 0;
    for (float at = 0.54f; at < 1.12f; at += 0.02f) {
        MatchConfig c = aiMatch(7);
        c.ai[0] = c.ai[1] = 0;
        MatchState s;
        initMatch(s, c);
        const int sv = s.score.server;
        PlayerInput in[2];
        while (s.pl[sv].phase != PlayerPhase::ServeReady) step(s, in);
        for (int k = 0; k < 60; ++k) step(s, in);
        in[sv].buttons = kBtnTopspin;
        step(s, in);
        in[sv].buttons = 0;
        while (s.pl[sv].phaseT < at) step(s, in);
        in[sv].buttons = kBtnTopspin;
        float y = 0;
        for (int k = 0; k < 90 && !s.hitCount; ++k) y = s.ball.p.y, step(s, in);
        if (!s.hitCount) continue;
        ++struck;
        lo = std::min(lo, y);
        hi = std::max(hi, y);
    }
    printf("  %d struck, between %.2f and %.2f m\n", struck, lo, hi);
    CHECK(struck > 25);
    CHECK(lo > 2.35f && hi < 2.85f);
}

// Early, set and charged must beat late and stretched: the promise the whole game makes.
static void positioning() {
    puts("early feet hit harder than late feet");
    double q[2] = {}, v[2] = {};
    int n[2] = {};
    MatchState s;
    for (int seed = 0; seed < 6; ++seed) {
        initMatch(s, aiMatch(60 + seed));
        PlayerInput in[2];
        float charge[2] = {};
        uint32_t seen = 0;
        while (s.phase != PointPhase::MatchOver && s.tick < 120u * 600) {
            for (int i = 0; i < 2; ++i) charge[i] = s.pl[i].charge;
            step(s, in);
            for (; seen < s.eventCount; ++seen) {
                const Event& e = s.events[seen % kEventRing];
                if (e.type != EventType::Hit || ShotKind(e.detail) != ShotKind::Topspin) continue;
                const int k = charge[e.player] > .7f ? 1 : charge[e.player] < .3f ? 0 : -1;
                if (k >= 0) { q[k] += s.pl[e.player].quality; v[k] += s.pl[e.player].lastSpeed; n[k]++; }
            }
        }
    }
    CHECK(n[0] > 20 && n[1] > 20);
    CHECK(q[1] / n[1] > q[0] / n[0] + .15);
    CHECK(v[1] / n[1] > v[0] / n[0] + 3);
}

int main() {
    determinism(); rollback(); shots(); spin(); scoring(); sane(); servePower(); serveHeight(); positioning();
    printf("%d checks, %d failed\n", checks, failures);
    return failures != 0;
}
