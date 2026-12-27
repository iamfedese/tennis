// Fits recorded tennis strokes to the match.
//
// The match knows when and where racket meets ball before the swing begins. A recording has its own
// moment and place of contact. This decides which recording to use, when to start it and how fast to
// run it so both contacts happen together, and how far to nudge the body so the racket gets there.
//
// "Body space" here: x to the player's right, y up, z toward the net, metres, from the feet.
#pragma once
#include "tennis/session.h"

namespace tennis {

enum class Motion : uint8_t { Forehand, Backhand, Overhead, Serve, Dive };

struct StrokeClip {  // measured from the recording by unreal/Tools/measure_strokes.py
    Motion motion = Motion::Forehand;
    uint8_t shots = 0xff;    // bit per ShotKind this recording suits
    float length = 1.5f;     // seconds
    float contact = 0.7f;    // seconds from the start to contact
    Vec3 at{0.9f, 1.0f, 0.5f};  // centre of the strings at contact, body space, right-handed player
};

// Which shot is this swing going to be? The match only names it at contact.
ShotKind expectedShot(const MatchState& s, int who);

// Best recording, or -1 if none has the right motion.
int chooseClip(const StrokeClip* clips, int count, Motion motion, ShotKind shot, Vec3 contact);

struct SwingFrame {
    int clip = -1;       // -1: no stroke playing, show running
    bool started = false;  // first frame of a new stroke: begin it at `time`
    bool stopped = false;  // blend it out now
    float time = 0;      // position in the recording
    float rate = 1;      // speed to play it until the next frame
    Vec3 nudge;          // move the body by this, body space
    float sinceContact = -1;  // < 0 before contact
};

// One per player. Feed it every frame.
class SwingTracker {
public:
    void reset() { *this = SwingTracker{}; }
    const SwingFrame& update(const MatchState& s, const View& v, int who, const StrokeClip* clips, int count, float dt);

private:
    SwingFrame f_;
    Vec3 want_;       // nudge at contact
    float speed_ = 0;
};

// Which way the body points, radians, 0 = facing the net, positive = turned to the player's right.
// canStrafe: the running recordings include sideways and backward steps.
float turnBody(float yaw, const MatchState& s, const View& v, int who, bool canStrafe, float dt);

}  // namespace tennis
