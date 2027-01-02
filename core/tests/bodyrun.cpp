// Plays a match with computer players and writes down where every bone of both bodies is, 60 times a second, for
// web/test/body.mjs to compare with the browser's version.
// bodyrun motion.bin skeletons.txt seed surface seconds player0 player1 [1: player 0 is steered] > poses.bin
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include "tennis/body.h"
using namespace tennis;

int main(int n, char** arg) {
    if (n < 8) return 2;
    std::ifstream file(arg[1], std::ios::binary), bones(arg[2]);
    const std::string bytes((std::istreambuf_iterator<char>(file)), {});
    body::Recordings rec;
    if (!rec.load(bytes.data(), bytes.size())) return 3;
    body::Skeleton sk[2];
    for (auto& k : sk)
        for (body::V3& v : k.rest)
            if (!(bones >> v.x >> v.y >> v.z)) return 4;

    MatchConfig c;
    c.seed = uint32_t(std::atoi(arg[3])), c.surface = Surface(std::atoi(arg[4]));
    c.gamesPerSet = 6, c.setsToWin = 3, c.ai[0] = c.ai[1] = 1;
    c.profile[0].skill = c.profile[1].skill = 0.7f, c.profile[1].aggression = 0.25f + 0.7f * 0.5f;
    const bool steer = n > 8 && arg[8][0] == '1';
    if (steer) c.ai[0] = 0;
    int tick = 0;
    MatchState s;
    initMatch(s, c);
    body::Mover who[2] = {{sk[0], rec, body::styleOf(arg[6])}, {sk[1], rec, body::styleOf(arg[7])}};
    body::Snapshot snap[2];
    uint32_t seen = s.eventCount;
    PlayerInput in[2];
    for (int f = 0; f < std::atoi(arg[5]) * 60; ++f) {
        for (int k = 0; k < 2; ++k) {
            const MatchState was = s;
            if (steer) {  // the same fidgeting as web/test/play.js
                const float mx[] = {1, 0, -1, 1, -1, 0, 1}, mz[] = {0, 1, 0, 0, -1, 0, 1};
                in[0] = {mx[tick / 50 % 7], mz[tick / 65 % 7], uint8_t(tick % 170 < 8 ? 1 : 0)};
                ++tick;
            }
            step(s, in);
            for (int i = 0; i < 2; ++i)
                if (hypot2(s.pl[i].p.x - was.pl[i].p.x, s.pl[i].p.z - was.pl[i].p.z) > 0.6f) who[i].cut();
            for (; seen < s.eventCount; ++seen) {
                const Event& e = s.events[seen % kEventRing];
                if (e.type == EventType::Hit) who[e.player].onHit(), who[1 - e.player].onOpponentHit();
            }
        }
        View v;
        v.ball = s.ball.p;
        for (int i = 0; i < 2; ++i) {
            const Player& p = s.pl[i];
            v.body[i].x = p.p.x, v.body[i].z = p.p.z, v.body[i].vx = p.vx, v.body[i].vz = p.vz;
            v.body[i].timeToContact = p.timeToContact, v.body[i].phaseT = p.phaseT;
        }
        for (int i = 0; i < 2; ++i) {
            snap[i].read(s, v, i);
            const body::Pose& p = who[i].update(1 / 60.0, snap[i], {v.ball.x, v.ball.y, v.ball.z});
            for (const body::V3& q : p.pos) std::fwrite(&q, 8, 3, stdout);
            for (const body::Quat& q : p.rot) std::fwrite(&q, 8, 4, stdout);
            std::fwrite(&p.racketPos, 8, 3, stdout);
            std::fwrite(&p.racketRot, 8, 4, stdout);
        }
        const int sv = s.score.server;
        bool bounced;
        if (s.ball.held && !(s.pl[sv].phase == PlayerPhase::Toss && s.ball.live)) who[sv].ballHeld(bounced);
    }
}
