// Compiles the engine-independent match into this module. Nothing from Unreal belongs in this file.
#if defined(__clang__)
#pragma clang fp contract(off)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Weverything"
#elif defined(_MSC_VER)
#pragma warning(push, 0)
#pragma fp_contract(off)
#endif

#include "../../../../core/src/sim.cpp"
#include "../../../../core/src/session.cpp"
#include "../../../../core/src/swing.cpp"

#if defined(__clang__)
#pragma clang diagnostic pop
#elif defined(_MSC_VER)
#pragma warning(pop)
#endif
