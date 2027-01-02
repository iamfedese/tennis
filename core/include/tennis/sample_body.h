// The joints of one of our own athletes at rest, for tests and for drawing a player before any body has been imported.
#pragma once
#include "tennis/body.h"

namespace tennis::body {

inline Skeleton sampleBody() {
    // metres; the right side mirrors the left
    static const V3 kLeft[bone(1, 0)] = {
        {-0.0022, 1.0639, 0.0138},  // Hips
        {0.0000, 1.1662, 0.0294},  // Spine
        {-0.0000, 1.2642, 0.0123},  // Spine1
        {-0.0000, 1.3980, -0.0490},  // Spine2
        {0.0000, 1.6157, 0.0149},  // Neck
        {0.0023, 1.6589, 0.0226},  // Head
        {0.0682, 1.5785, 0.0177},  // LeftShoulder
        {0.2278, 1.5066, 0.0219},  // LeftArm
        {0.4064, 1.2990, 0.0221},  // LeftForeArm
        {0.5475, 1.1638, 0.2229},  // LeftHand
        {0.1155, 1.0180, -0.0043},  // LeftUpLeg
        {0.1561, 0.5438, 0.0316},  // LeftLeg
        {0.2065, 0.0771, 0.0147},  // LeftFoot
        {0.2025, 0.0309, 0.1713},  // LeftToeBase
        {0.5798, 1.1207, 0.3350},  // LeftHandIndex1
        {0.5834, 1.1037, 0.3599},  // LeftHandIndex2
        {0.5828, 1.0852, 0.3800},  // LeftHandIndex3
        {0.5987, 1.1069, 0.3151},  // LeftHandMiddle1
        {0.6071, 1.0773, 0.3402},  // LeftHandMiddle2
        {0.6101, 1.0533, 0.3607},  // LeftHandMiddle3
        {0.6076, 1.0976, 0.2951},  // LeftHandRing1
        {0.6181, 1.0692, 0.3126},  // LeftHandRing2
        {0.6235, 1.0456, 0.3284},  // LeftHandRing3
        {0.6091, 1.0863, 0.2727},  // LeftHandPinky1
        {0.6162, 1.0645, 0.2825},  // LeftHandPinky2
        {0.6185, 1.0481, 0.2900},  // LeftHandPinky3
        {0.5493, 1.1569, 0.2752},  // LeftHandThumb1
        {0.5247, 1.1475, 0.2998},  // LeftHandThumb2
        {0.5098, 1.1330, 0.3372},  // LeftHandThumb3
    };
    Skeleton s;
    for (int b = 0; b < kBones; ++b) {
        s.rest[b] = kLeft[b < bone(1, 0) ? b : b - kPerSide];
        if (b >= bone(1, 0)) s.rest[b].x = -s.rest[b].x;
    }
    return s;
}

}  // namespace tennis::body
