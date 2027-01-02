// Golden Set - gameplay simulation.
//
// Engine-independent: no rendering, audio, files, clock or allocation. Feed it two
// PlayerInputs per 1/120 s tick and read MatchState back. MatchState is plain data, so
// saving, rolling back and replaying are all just memcpy.
//
// World space, metres: x across the court, y up, z along it, origin on the ground under
// the net. Player 0 owns z > 0, player 1 owns z < 0.
// Player space (inputs, serve and aim): x is the player's own right, z is toward the net.
#pragma once
#include "tennis/math.h"

namespace tennis {

constexpr float kDt = 1.f / 120.f;
constexpr float kHalfLength = 11.885f;
constexpr float kHalfWidth = 4.115f;  // singles
constexpr float kServiceLine = 6.40f;
constexpr float kBallR = 0.0335f;
constexpr float kNetPostX = 5.029f;

float netHeight(float x);

enum Button : uint8_t { kBtnTopspin = 1, kBtnSlice = 2, kBtnLob = 4 };

struct PlayerInput {
    float mx = 0, mz = 0;  // stick, player space, length <= 1
    uint8_t buttons = 0;
};

enum class Surface : uint8_t { Hard, Clay, Grass };

struct SurfaceParams {
    float restitution, friction;  // ball
    float accel, brake;           // player; low brake = sliding
};
SurfaceParams surfaceParams(Surface s);

struct PlayerStats {  // 0..1
    float speed = .5f, power = .5f, control = .5f, serve = .5f, net = .5f, stamina = .5f;
    uint8_t leftHanded = 0;
};

struct AiProfile {
    float skill = .5f;       // reading of the ball, timing, aim
    float aggression = .5f;  // corner hunting
    float netRush = .2f;     // how often a short ball becomes an approach
};

enum class ShotKind : uint8_t { Topspin, Slice, Lob, Drop, Volley, Smash, Serve, DiveSave };
enum class Stroke : uint8_t { Forehand, Backhand, Overhead };

enum class PlayerPhase : uint8_t {
    Free,      // running on the stick
    Armed,     // shot button pressed, still running to the ball
    Commit,    // feet planted for a contact point that has been chosen; stick aims
    Follow,    // follow-through
    Dive,      // full-stretch save
    GetUp,
    ServeReady,
    Toss,
};

struct Ball {
    Vec3 p, v, w;  // w: spin, rad/s
    uint8_t bounces = 0;
    int8_t hitter = -1;
    uint8_t live = 0;     // counts for the point
    uint8_t held = 1;     // in the server's hand
    uint8_t isServe = 0;
    uint8_t cord = 0;     // clipped the tape
};

struct Player {
    Vec3 p;
    float vx = 0, vz = 0;
    PlayerPhase phase = PlayerPhase::Free;
    ShotKind shot = ShotKind::Topspin;
    Stroke stroke = Stroke::Forehand;
    uint8_t button = 0, prevButtons = 0;
    float phaseT = 0;     // seconds in phase
    float charge = 0;     // 0..1
    float planted = 0;    // seconds set before contact
    float stamina = 1;
    Vec3 contact;         // where racket meets ball
    float timeToContact = 0;
    float stanceX = 0, stanceZ = 0;
    float aimX = 0, aimZ = 0;
    float quality = 0;    // of last shot
    float lastSpeed = 0;  // m/s of last shot
    // AI scratch, kept in state so a rollback restores it
    float aiX = 0, aiZ = 0, aiAimX = 0, aiAimZ = 0, aiReact = 0, aiLead = 0, aiNoise = 0;
    uint8_t aiButton = 0, aiApproach = 0;
    uint16_t aiHitSeen = 0xffff;
};

enum class PointPhase : uint8_t { PreServe, Serve, Rally, PointOver, MatchOver };
enum class PointEnd : uint8_t { None, Winner, Out, Net, DoubleFault, Ace };

struct Score {
    uint8_t points[2] = {0, 0};
    uint8_t games[2] = {0, 0};
    uint8_t sets[2] = {0, 0};
    uint8_t history[5][2] = {};
    uint8_t server = 0, faults = 0, tiebreak = 0, tbFirst = 0;
    int8_t winner = -1;
};

struct MatchConfig {
    Surface surface = Surface::Clay;
    uint8_t gamesPerSet = 3, setsToWin = 1;
    uint8_t ai[2] = {0, 1};
    PlayerStats stats[2];
    AiProfile profile[2];
    uint32_t seed = 1;
};

enum class EventType : uint8_t {
    None, Hit, Bounce, NetCord, NetHit, Fault, Let, PointEnd, GameEnd, SetEnd, MatchEnd, Toss, Dive, Whiff
};
struct Event {
    EventType type = EventType::None;
    int8_t player = -1;
    uint8_t detail = 0;
    float power = 0;
    Vec3 p;
};
constexpr int kEventRing = 16;

struct MatchState {
    MatchConfig cfg;
    uint32_t tick = 0;
    Rng rng;
    Ball ball;
    Player pl[2];
    Score score;
    PointPhase phase = PointPhase::PreServe;
    PointEnd end = PointEnd::None;
    int8_t pointWinner = -1;
    float phaseT = 0;
    uint16_t hitCount = 0;    // ever
    uint16_t rally = 0;       // this point
    Vec3 landing;             // where the ball in flight will first bounce
    float landingT = 0;
    Event events[kEventRing];
    uint32_t eventCount = 0;  // total; newest is events[(eventCount-1) % kEventRing]
};

void initMatch(MatchState& s, const MatchConfig& cfg);
void step(MatchState& s, const PlayerInput in[2]);
uint32_t hashState(const MatchState& s);  // gameplay fields only

// Where and when this player will probably meet the ball. For animation: real players turn and take the racket
// back as soon as they read the shot, long before the match commits to the stroke. Never feeds back into the match.
struct Expected {
    bool ok = false, volley = false;
    Stroke stroke = Stroke::Forehand;
    float time = 0;
    Vec3 contact;
};
Expected expectHit(const MatchState& s, int who);

// Exposed for tests, tools and AI
void integrateBall(Ball& b, float dt);
bool bounceBall(Ball& b, const SurfaceParams& sp);
Vec3 solveShot(Vec3 from, float tx, float tz, float speed, float topspin, float sidespin,
               float netClearance, Vec3& spinOut);
PlayerInput aiInput(MatchState& s, int who);
// Puts a ball in play as if `who` had just hit it from `from`, landing at world (tx, tz). For drills.
void feedBall(MatchState& s, int who, Vec3 from, float tx, float tz, float speed, float topspin);

}  // namespace tennis
