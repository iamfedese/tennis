// Moves a player's whole body: running, strokes, serve routine, grip, footwork, and a racket that goes round the body
// instead of through it. Built on recordings of real players (see tools/motion). Presentation only: it reads the match
// and never changes it.
//
// It works on any human skeleton. All it needs is where the joints are when the body stands at rest, and what it gives
// back is how far every bone has turned from that rest, so there is nothing to convert between one body and another.
//
// Model space: metres, +y up, +z toward the net, +x the player's left, origin on the court under the player.
#pragma once
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>
#include "tennis/body_math.h"
#include "tennis/session.h"

namespace tennis::body {

// Every side (0 left, 1 right) has the same bones in the same order, counted from bone() below.
enum Bone : int { Hips, Spine, Spine1, Spine2, Neck, Head, kFirstSide };
enum SideBone : int { Shoulder, Arm, ForeArm, Hand, UpLeg, Leg, Foot, ToeBase, kFirstFinger, kPerSide = kFirstFinger + 15 };
constexpr int kBones = kFirstSide + 2 * int(kPerSide);
constexpr int bone(int side, int b) { return int(kFirstSide) + side * int(kPerSide) + b; }
// finger: 0 index, 1 middle, 2 ring, 3 pinky, 4 thumb. joint: 0 nearest the palm.
constexpr int finger(int side, int f, int joint) { return bone(side, kFirstFinger + f * 3 + joint); }
int parentOf(int b);           // -1 for the hips
std::string nameOf(int b);     // "LeftHandIndex1" and so on

struct Skeleton {
    V3 rest[kBones];           // joint positions at rest, model space
    bool foreArmRoll = true;   // the body has extra bones that share the twist of the forearm
};

// The recordings, shared by all players. Made by tools/motion/pack_motion.py.
class Recordings {
public:
    Recordings();
    ~Recordings();
    bool load(const void* data, size_t size);  // false: not a file this version understands
    struct Data;
    const Data& data() const { return *d_; }
private:
    std::unique_ptr<Data> d_;
};

// Which recordings a player moves like: forehand, backhand, serve, ready stance.
struct Style { int forehand = 0, backhand = 0, serve = 0, ready = 0; };
Style styleOf(const std::string& player);

// What the match says about one player right now. Keep one per player and read() it every frame.
struct Snapshot {
    double x = 0, z = 0, vx = 0, vz = 0;
    int side = 1;              // 1: plays from +z (player 0), -1: from -z
    PlayerPhase phase = PlayerPhase::Free;
    Stroke stroke = Stroke::Forehand;
    double phaseT = 0, ttc = 0;
    int button = 0;
    double stanceX = 0, stanceZ = 0;
    V3 contact, serveContact;
    bool volley = false, toServe = false;
    struct { bool on = false, volley = false; double ttc = 0; Stroke stroke = Stroke::Forehand; V3 contact; } soon;
    int mood = 0;              // 1 won the point, -1 lost it
    bool big = false, idle = false;

    void read(const MatchState& s, const View& v, int who);
private:
    bool volleyWas_ = false;
    PlayerPhase was_ = PlayerPhase::Free;
};

struct Pose {
    V3 root;                   // where the player stands in the world
    double facing = 0;         // turn of model space about +y to reach the world
    V3 pos[kBones];            // joints, model space
    Quat rot[kBones];          // turn of each bone from rest, model space
    Quat foreArmRoll[2];       // extra turn of the far end of the forearm, from the forearm
    V3 racketPos;              // middle of the palm; racket frame: +y to the tip, +z out of the strings
    Quat racketRot;
    double blink = 0, effort = 0, shout = 0, smile = 0, gazeX = 0, gazeY = 0;  // face
};

class Mover {
public:
    // start and breath (0..1) keep two players from moving in step.
    Mover(const Skeleton& sk, const Recordings& rec, Style style, double start = 0.5, double breath = 0.5);
    ~Mover();
    Mover(Mover&&) noexcept;

    void cut();                // the player jumped to a new place
    void onHit();              // this player has just struck the ball
    void onOpponentHit();
    const Pose& update(double dt, const Snapshot& s, V3 ball);

    const Pose& pose() const;
    V3 strings() const;        // centre of the strings, model space
    V3 ballHeld(bool& bounced);  // where the server's ball is, model space; bounced: it touched the court this frame
    V3 toWorld(V3 model) const;
    const char* strokeName() const;  // "" while running
    double strokeTime() const;       // seconds from contact
    bool footDown(int side) const;

private:
    struct Impl;
    std::unique_ptr<Impl> m_;
};

}  // namespace tennis::body
