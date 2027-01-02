#pragma once
#include "tennis/body.h"

namespace tennis::body {

// A hand closed round a racket handle, worked out from the player's own hand.
struct Grip {
    Quat pose[5][3];   // finger, joint; each turns from the bone before it
    V3 at, along;      // where the handle passes through the hand, and which way
};
Grip makeGrip(const V3* rest, int side);

}  // namespace tennis::body
