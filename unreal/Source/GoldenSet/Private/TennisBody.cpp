// Compiles the engine-independent body motion into this module. Nothing from Unreal belongs in this file.
#if defined(__clang__)
#pragma clang fp contract(off)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Weverything"
#elif defined(_MSC_VER)
#pragma warning(push, 0)
#pragma fp_contract(off)
#endif

#include "../../../../core/body/recordings.cpp"
#include "../../../../core/body/grip.cpp"
#include "../../../../core/body/solid.cpp"
#include "../../../../core/body/body.cpp"

#if defined(__clang__)
#pragma clang diagnostic pop
#elif defined(_MSC_VER)
#pragma warning(pop)
#endif
