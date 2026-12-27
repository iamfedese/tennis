#include "Misc/AutomationTest.h"

#include "tennis/sim.h"

#if WITH_DEV_AUTOMATION_TESTS

// The same numbers core/tests/hashrun.cpp prints on Linux and the browser build produces. If this fails, the
// compiler is rounding differently here and online matches between machines would drift apart.
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGoldenSetSameMatch, "GoldenSet.SameMatchOnEveryMachine", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGoldenSetSameMatch::RunTest(const FString& Parameters)
{
	const uint32 Expected[] = {3301097022u, 1544777103u, 781860461u, 2117726792u, 2373461499u, 2531521443u, 2467220184u, 3477580820u, 1345984433u, 3406938969u};
	tennis::MatchConfig Config;
	Config.seed = 2024;
	Config.surface = tennis::Surface::Clay;
	Config.ai[0] = Config.ai[1] = 1;
	Config.gamesPerSet = 3;
	Config.profile[0].skill = 0.6f;
	Config.profile[1].skill = 0.7f;
	Config.profile[1].aggression = 0.25f + 0.7f * 0.5f;
	tennis::MatchState State;
	tennis::initMatch(State, Config);
	const tennis::PlayerInput Input[2];
	for (int32 Half = 0; Half < 10; ++Half)
	{
		for (int32 i = 0; i < 120 * 30; ++i)
		{
			tennis::step(State, Input);
		}
		TestTrue(FString::Printf(TEXT("the same after %d seconds"), (Half + 1) * 30), tennis::hashState(State) == Expected[Half]);
	}
	return true;
}

#endif
