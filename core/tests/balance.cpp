// Plays AI-vs-AI matches and prints what kind of tennis comes out. Usage: balance [matches] [surface]
#include <cstdio>
#include <cstdlib>
#include "tennis/sim.h"
using namespace tennis;
int main(int argc, char** argv) {
    const int n = argc > 1 ? atoi(argv[1]) : 40;
    const int surf = argc > 2 ? atoi(argv[2]) : 1;
    const float sk0 = argc > 3 ? float(atof(argv[3])) : .7f, sk1 = argc > 4 ? float(atof(argv[4])) : .7f;
    int ends[6] = {}, points = 0, shots = 0, wins[2] = {}, faults = 0, serves = 0, kinds[8] = {}, dives = 0, rs = 0, hist[8] = {};
    long ticks = 0; double q = 0, spd = 0; int longest = 0;
    for (int m = 0; m < n; ++m) {
        MatchConfig c; c.seed = 100 + m; c.surface = Surface(surf); c.ai[0] = c.ai[1] = 1;
        c.profile[0].skill = sk0; c.profile[1].skill = sk1;
        MatchState s; initMatch(s, c);
        PlayerInput in[2]; uint32_t seen = 0;
        while (s.phase != PointPhase::MatchOver && s.tick < 120u * 1500) {
            step(s, in);
            for (; seen < s.eventCount; ++seen) {
                const Event& e = s.events[seen % kEventRing];
                if (e.type == EventType::PointEnd) {
                    points++; ends[e.detail]++; shots += s.rally; if (s.rally > longest) longest = s.rally;
                    int b = s.rally <= 1 ? 0 : s.rally <= 4 ? 1 : s.rally <= 8 ? 2 : s.rally <= 14 ? 3 : s.rally <= 25 ? 4 : 5; hist[b]++;
                }
                if (e.type == EventType::Fault) faults++;
                if (e.type == EventType::Dive) dives++;
                if (e.type == EventType::Hit) { kinds[e.detail]++; if (e.detail == 6) serves++; else { rs++; q += s.pl[e.player].quality; spd += s.pl[e.player].lastSpeed; } }
            }
        }
        ticks += s.tick; if (s.score.winner >= 0) wins[s.score.winner]++;
    }
    
    printf("matches %d  wins %d-%d  avg length %.1f min  points/match %.1f\n", n, wins[0], wins[1], ticks / 120. / 60 / n, double(points) / n);
    printf("rally avg %.1f max %d | 1:%d 2-4:%d 5-8:%d 9-14:%d 15-25:%d 26+:%d\n", double(shots) / points, longest, hist[0], hist[1], hist[2], hist[3], hist[4], hist[5]);
    printf("winner %d%% out %d%% net %d%% DF %d%% ace %d%% | first-serve fault %.0f%%\n", ends[1]*100/points, ends[2]*100/points, ends[3]*100/points, ends[4]*100/points, ends[5]*100/points, 100.*faults/serves);
    printf("quality %.2f speed %.1f m/s | top %d slice %d lob %d drop %d volley %d smash %d dive %d\n", q/rs, spd/rs, kinds[0], kinds[1], kinds[2], kinds[3], kinds[4], kinds[5], kinds[7]);
}
