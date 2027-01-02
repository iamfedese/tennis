// The body on our own athlete and on one built like Epic's sample body: it must reach the ball, stay whole, stand on the
// court and never put the racket through itself. test_body motion.bin
#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>
#include "../body/solid.h"
#include "tennis/body.h"
#include "tennis/sample_body.h"
using namespace tennis;
using namespace tennis::body;

static int failures = 0, checks = 0;
#define CHECK(c) do { ++checks; if (!(c)) { ++failures; printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #c); } } while (0)

// Arms held straight at 45 degrees, palms to the thighs, other proportions.
static Skeleton otherBody() {
    Skeleton s;
    s.foreArmRoll = false;
    const V3 centre[] = {{0, .97, .01}, {0, 1.0, .01}, {0, 1.12, .0}, {0, 1.32, -.02}, {0, 1.51, .0}, {0, 1.61, .02}};
    for (int b = 0; b < 6; ++b) s.rest[b] = centre[b];
    for (int i : {0, 1}) {
        const double m = i ? -1 : 1;
        const V3 side[] = {{.015, 1.46, .03}, {.175, 1.45, -.01}, {.37, 1.26, -.015}, {.55, 1.08, .0}, {.10, .94, .0}, {.13, .51, .005}, {.16, .085, -.02}, {.18, .02, .12}};
        for (int b = 0; b < 8; ++b) s.rest[bone(i, b)] = {side[b].x * m, side[b].y, side[b].z};
        const V3 w = side[Hand], down{.60, -.80, 0};
        for (int f = 0; f < 4; ++f)
            for (int j = 0; j < 3; ++j) {
                const V3 p = w + down * (.095 - .004 * f + .034 * j) + V3{-.004 * j, 0, .03 - .021 * f};
                s.rest[finger(i, f, j)] = {p.x * m, p.y, p.z};
            }
        for (int j = 0; j < 3; ++j) {
            const V3 p = w + down * (.028 + .030 * j) + V3{-.018, 0, .025 + .012 * j};
            s.rest[finger(i, 4, j)] = {p.x * m, p.y, p.z};
        }
    }
    return s;
}

static void match(const char* name, const Skeleton& sk, const Recordings& rec, bool drill) {
    printf("%s, %s\n", name, drill ? "drill" : "match");
    int hits = 0, far = 0, inside = 0, frames = 0, sunk = 0, torn = 0, wild = 0;
    double sum = 0, deepest = -9;
    for (uint32_t seed = 1; seed <= (drill ? 1u : 3u); ++seed) {
        MatchConfig c;
        c.seed = seed, c.ai[0] = c.ai[1] = 1, c.profile[0].skill = c.profile[1].skill = .7f;
        Session s;
        drill ? s.startDrill(c) : s.startMatch(c);
        Mover who[2] = {{sk, rec, styleOf("velasco"), .2, .3}, {sk, rec, styleOf("osei"), .7, .6}};
        Snapshot snap[2];
        V3 before[2];
        Solid solid(sk.rest[bone(0, UpLeg)].y - sk.rest[bone(0, Foot)].y);
        struct Seen { Mover* who; V3 at[2]; bool hit[2]; } seen{who, {}, {}};
        for (int n = 0; n < 60 * 100; ++n) {
            seen.hit[0] = seen.hit[1] = false;
            s.advance(1 / 60.f, [](void* u, const Event& e, const MatchState&) {
                Seen& k = *static_cast<Seen*>(u);
                if (e.type != EventType::Hit) return;
                k.who[e.player].onHit(), k.who[1 - e.player].onOpponentHit();
                k.hit[e.player] = true, k.at[e.player] = {e.p.x, e.p.y, e.p.z};
            }, &seen);
            const View v = s.view();
            for (int i = 0; i < (drill ? 1 : 2); ++i) {
                if (v.body[i].cut) who[i].cut();
                snap[i].read(s.state(), v, i);
                const Pose& p = who[i].update(1 / 60.0, snap[i], {v.ball.x, v.ball.y, v.ball.z});
                for (int b = 0; b < kBones; ++b) {
                    wild += !(p.pos[b].length() < 4) || !(std::abs(p.rot[b].dot(p.rot[b]) - 1) < 1e-6);
                    const int up = parentOf(b);
                    if (up >= 0) torn += !(std::abs(distance(p.pos[b], p.pos[up]) - distance(sk.rest[b], sk.rest[up])) < 1e-6);
                }
                for (int f : {0, 1}) sunk += p.pos[bone(f, Foot)].y < sk.rest[bone(f, Foot)].y - .03;
                solid.build(p.pos, p.rot, 0);
                const double d = solid.racket(p.racketPos, p.racketRot);
                inside += d > .01, deepest = std::max(deepest, d), ++frames;
                const V3 strings = who[i].toWorld(who[i].strings());
                if (seen.hit[i]) {  // between this frame and the last the strings passed through the ball
                    const V3 a = before[i], ab = strings - a;
                    const double t = clamp((seen.at[i] - a).dot(ab) / std::max(1e-9, ab.lengthSq()), 0, 1), miss = distance(a + ab * t, seen.at[i]);
                    ++hits, sum += miss, far += miss > .15;
                }
                before[i] = strings;
            }
        }
    }
    printf("  %d hits, strings to ball %.1f cm on average, %d over 15 cm; racket in the body %.2f%% of the time, %.1f cm at most\n", hits, sum / hits * 100, far, inside * 100.0 / frames, deepest * 100);
    CHECK(wild == 0);
    CHECK(torn == 0);
    CHECK(sunk == 0);
    CHECK(hits > 20);
    CHECK(sum / hits < .06);
    CHECK(far <= hits / 12);
    CHECK(inside <= frames / 300);
}

// The numbers the Unreal test expects: where the strings are, every ten seconds of one match.
static void landmarks(const Recordings& rec) {
    puts("landmarks");
    MatchConfig c;
    c.seed = 2024, c.ai[0] = c.ai[1] = 1;
    Session s;
    s.startMatch(c);
    Mover who(sampleBody(), rec, styleOf("velasco"));
    Snapshot snap;
    for (int n = 1; n <= 60 * 40; ++n) {
        s.advance(1 / 60.f, [](void* u, const Event& e, const MatchState&) { if (e.type == EventType::Hit) e.player == 0 ? static_cast<Mover*>(u)->onHit() : static_cast<Mover*>(u)->onOpponentHit(); }, &who);
        const View v = s.view();
        if (v.body[0].cut) who.cut();
        snap.read(s.state(), v, 0);
        who.update(1 / 60.0, snap, {v.ball.x, v.ball.y, v.ball.z});
        if (n % 600 == 0) { const V3 p = who.toWorld(who.strings()); printf("  {%.4f, %.4f, %.4f},\n", p.x, p.y, p.z); }
    }
}

int main(int n, char** arg) {
    std::ifstream file(n > 1 ? arg[1] : "unreal/Content/GoldenSet/Motion/motion.bin", std::ios::binary);
    std::string bytes((std::istreambuf_iterator<char>(file)), {});
    Recordings rec;
    CHECK(!rec.load(bytes.data(), bytes.size() / 2));  // a cut-off file is refused, not half used
    CHECK(rec.load(bytes.data(), bytes.size()));
    if (!failures)
        for (bool drill : {true, false}) match("our athlete", sampleBody(), rec, drill), match("another body", otherBody(), rec, drill);
    if (!failures) landmarks(rec);
    printf("%d checks, %d failed\n", checks, failures);
    return failures != 0;
}
