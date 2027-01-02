#include "Misc/AutomationTest.h"

#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "tennis/body.h"
#include "tennis/sample_body.h"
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

// A player has to move here as in the browser build. The places come from core/tests/test_body.cpp ("landmarks").
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FGoldenSetSameBody, "GoldenSet.SameMovementOnEveryMachine", EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FGoldenSetSameBody::RunTest(const FString& Parameters)
{
	using namespace tennis;
	TArray<uint8> Bytes;
	body::Recordings Motion;
	if (!TestTrue(TEXT("the recorded motion loads"), FFileHelper::LoadFileToArray(Bytes, *(FPaths::ProjectContentDir() / TEXT("GoldenSet/Motion/motion.bin"))) && Motion.load(Bytes.GetData(), Bytes.Num())))
	{
		return false;
	}
	const body::V3 Expected[] = {{-0.1235, 1.6740, 13.7838}, {2.0272, 1.1258, 12.2011}, {0.7094, 1.0363, 12.3742}, {3.1069, 1.0332, 11.9521}};
	MatchConfig Config;
	Config.seed = 2024;
	Config.ai[0] = Config.ai[1] = 1;
	tennis::Session Session;
	Session.startMatch(Config);
	body::Mover Mover(body::sampleBody(), Motion, body::styleOf("velasco"));
	body::Snapshot Snapshot;
	for (int32 Frame = 1; Frame <= 60 * 40; ++Frame)
	{
		Session.advance(1 / 60.f, [](void* To, const Event& E, const MatchState&)
		{
			if (E.type == EventType::Hit)
			{
				body::Mover* M = static_cast<body::Mover*>(To);
				E.player == 0 ? M->onHit() : M->onOpponentHit();
			}
		}, &Mover);
		const View Now = Session.view();
		if (Now.body[0].cut)
		{
			Mover.cut();
		}
		Snapshot.read(Session.state(), Now, 0);
		Mover.update(1 / 60.0, Snapshot, {Now.ball.x, Now.ball.y, Now.ball.z});
		if (Frame % 600 == 0)
		{
			const double Off = body::distance(Mover.toWorld(Mover.strings()), Expected[Frame / 600 - 1]);
			TestTrue(FString::Printf(TEXT("racket in the same place after %d seconds (off by %.2f cm)"), Frame / 60, Off * 100), Off < 0.01);
		}
	}
	return true;
}

#endif
