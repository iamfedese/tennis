// Runs a match at a fixed 120 Hz inside an engine that draws at any frame rate, and offers a smooth
// view of it in between. Engine-independent, so it is tested without one.
#pragma once
#include "tennis/sim.h"

namespace tennis {

// What to draw this frame: the newest state, with the things that move blended to the present moment.
struct View {
    Vec3 ball;
    float ago = 0;  // seconds this view trails the newest state
    struct Body {
        float x = 0, z = 0, vx = 0, vz = 0;
        float timeToContact = 0, phaseT = 0;
        bool cut = false;  // jumped to a new place: do not glide or play footsteps
    } body[2];
};

class Session {
public:
    using EventFn = void (*)(void* user, const Event& e, const MatchState& s);

    void startMatch(const MatchConfig& cfg);
    // One player (0) against a ball machine: run, stop, hit, recover, over and over. For judging movement.
    void startDrill(const MatchConfig& cfg);
    bool drill() const { return drill_; }
    int feeds() const { return feeds_; }

    // Call once per frame before advance(). A press shorter than a tick is still seen by the match.
    void input(int who, const PlayerInput& in);
    // Returns the number of ticks run. A long hitch is dropped, not caught up.
    int advance(float seconds, EventFn onEvent = nullptr, void* user = nullptr);

    const MatchState& state() const { return cur_; }
    View view() const;

private:
    void begin();
    void drillTick();

    MatchState prev_, cur_;
    PlayerInput in_[2];
    uint8_t latched_[2] = {0, 0};
    float acc_ = 0;
    uint32_t seen_ = 0;
    bool drill_ = false, cut_[2] = {false, false};
    int feeds_ = 0;
    float feedT_ = 0;
};

}  // namespace tennis
