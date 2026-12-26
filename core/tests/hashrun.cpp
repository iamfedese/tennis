// Prints state hashes for a fixed match; compare with web/test/parity.mjs (same numbers = same game).
#include <cstdio>
#include "tennis/sim.h"
using namespace tennis;
int main() {
    MatchConfig c;
    c.seed = 2024; c.surface = Surface::Clay; c.ai[0] = c.ai[1] = 1; c.gamesPerSet = 3;
    c.profile[0].skill = .6f; c.profile[1].skill = .7f; c.profile[1].aggression = .25f + .7f * .5f;
    MatchState s; initMatch(s, c);
    PlayerInput in[2];
    for (int m = 0; m < 10; ++m) { for (int i = 0; i < 120 * 30; ++i) step(s, in); printf("%u\n", hashState(s)); }
}
