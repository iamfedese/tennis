// C ABI for the browser build. JS reads MatchState through a flat float view.
#include <emscripten/emscripten.h>
#include "tennis/sim.h"
using namespace tennis;

static MatchState S;
static MatchState saved[4];
static PlayerInput in[2];
static float view[160];
static Event evOut;

#define API extern "C" EMSCRIPTEN_KEEPALIVE

static void writeView() {
    float* v = view;
    *v++ = float(S.tick); *v++ = float(S.phase); *v++ = S.phaseT; *v++ = float(S.end);           // 0-3
    *v++ = float(S.pointWinner); *v++ = float(S.hitCount); *v++ = float(S.rally); *v++ = float(S.eventCount); // 4-7
    const Ball& b = S.ball;
    *v++ = b.p.x; *v++ = b.p.y; *v++ = b.p.z; *v++ = b.v.x; *v++ = b.v.y; *v++ = b.v.z;          // 8-13
    *v++ = b.w.x; *v++ = b.w.y; *v++ = b.w.z; *v++ = b.live; *v++ = b.held; *v++ = b.hitter;     // 14-19
    *v++ = b.bounces; *v++ = b.isServe; *v++ = S.landing.x; *v++ = S.landing.z;                  // 20-23
    const Score& c = S.score;
    *v++ = c.points[0]; *v++ = c.points[1]; *v++ = c.games[0]; *v++ = c.games[1];                // 24-27
    *v++ = c.sets[0]; *v++ = c.sets[1]; *v++ = c.server; *v++ = c.faults; *v++ = c.tiebreak; *v++ = c.winner; // 28-33
    for (int i = 0; i < 3; ++i) { *v++ = c.history[i][0]; *v++ = c.history[i][1]; }              // 34-39
    for (int i = 0; i < 2; ++i) {                                                                // 40, 70
        const Player& p = S.pl[i];
        v = view + 40 + i * 30;
        *v++ = p.p.x; *v++ = p.p.z; *v++ = p.vx; *v++ = p.vz;                                    // 0-3
        *v++ = float(p.phase); *v++ = p.phaseT; *v++ = float(p.shot); *v++ = float(p.stroke);    // 4-7
        *v++ = p.charge; *v++ = p.stamina; *v++ = p.contact.x; *v++ = p.contact.y; *v++ = p.contact.z; // 8-12
        *v++ = p.timeToContact; *v++ = p.aimX; *v++ = p.aimZ; *v++ = p.quality; *v++ = p.lastSpeed;    // 13-17
        *v++ = p.stanceX; *v++ = p.stanceZ; *v++ = p.button;                                     // 18-20
        const Expected e = expectHit(S, i);
        *v++ = e.ok; *v++ = e.time; *v++ = float(e.stroke); *v++ = e.contact.x; *v++ = e.contact.y; *v++ = e.contact.z; *v++ = e.volley; // 21-27
    }
}

API void tn_init(uint32_t seed, int surface, int games, int sets, int ai0, int ai1, float skill, float skill0) {
    MatchConfig c;
    c.seed = seed;
    c.surface = Surface(surface);
    c.gamesPerSet = uint8_t(games);
    c.setsToWin = uint8_t(sets);
    c.ai[0] = uint8_t(ai0);
    c.ai[1] = uint8_t(ai1);
    c.profile[0].skill = skill0;
    c.profile[1].skill = skill;
    c.profile[1].aggression = 0.25f + skill * 0.5f;
    initMatch(S, c);
    writeView();
}
API void tn_stats(int i, float speed, float power, float control, float serve, float net, float stamina, int left) {
    S.cfg.stats[i] = {speed, power, control, serve, net, stamina, uint8_t(left)};
}
API void tn_input(int i, float mx, float mz, int buttons) { in[i] = {mx, mz, uint8_t(buttons)}; }
API void tn_step(int n) { while (n-- > 0) step(S, in); writeView(); }
API float* tn_view() { return view; }
API uint32_t tn_hash() { return hashState(S); }
API void tn_save(int slot) { saved[slot & 3] = S; }
API void tn_load(int slot) { S = saved[slot & 3]; writeView(); }
API int tn_event_type(uint32_t k) { evOut = S.events[k % kEventRing]; return int(evOut.type); }
API float tn_event_f(int f) {
    switch (f) {
        case 0: return evOut.player;
        case 1: return evOut.detail;
        case 2: return evOut.power;
        case 3: return evOut.p.x;
        case 4: return evOut.p.y;
        default: return evOut.p.z;
    }
}
