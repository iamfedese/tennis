#include "MatchDirector.h"

#include "Athlete.h"
#include "Camera/CameraComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "CourtStage.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "InputCoreTypes.h"
#include "Kismet/GameplayStatics.h"
#include "Shapes.h"
#include "tennis/unreal_space.h"

namespace
{
	FVector ToUnreal(const tennis::Vec3& V) { return FVector(V.x, V.y, V.z); }
	FVector Place(double X, double Y, double Z) { return ToUnreal(tennis::toUnrealPos({float(X), float(Y), float(Z)})); }
}

AMatchDirector::AMatchDirector()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PrePhysics;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));

	Camera = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
	Camera->SetupAttachment(RootComponent);
	Camera->SetConstraintAspectRatio(false);

	Ball = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Ball"));
	Ball->SetupAttachment(RootComponent);
	Ball->SetCollisionEnabled(ECollisionEnabled::NoCollision);
}

void AMatchDirector::BeginPlay()
{
	Super::BeginPlay();

	Ball->SetStaticMesh(Shapes::Sphere());
	Ball->SetMaterial(0, Shapes::Paint(Ball, FLinearColor(0.62f, 0.8f, 0.05f)));
	// A touch over real size, as in the browser version: a true-size ball is hard to follow from the stands.
	Ball->SetWorldScale3D(FVector(tennis::kBallR * 2 * 1.3));

	FActorSpawnParameters Spawn;
	Spawn.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	Stage = GetWorld()->SpawnActor<ACourtStage>(ACourtStage::StaticClass(), FTransform::Identity, Spawn);
	Stage->Build(bNight);
	const FLinearColor Kits[2] = {FLinearColor(0.7f, 0.06f, 0.025f), FLinearColor(0.03f, 0.12f, 0.5f)};
	const TCHAR* const Names[2] = {TEXT("velasco"), TEXT("osei")};
	for (int32 i = 0; i < 2; ++i)
	{
		Athletes[i] = GetWorld()->SpawnActor<AAthlete>(AAthlete::StaticClass(), FTransform::Identity, Spawn);
		Athletes[i]->Dress(Names[i], Kits[i]);
		Athletes[i]->GetBody()->AddTickPrerequisiteActor(this);  // pose the body after the match has moved it
	}
	Begin(EShow::Movement);
}

void AMatchDirector::Begin(EShow NewMode)
{
	Mode = NewMode;
	tennis::MatchConfig Config;
	Config.seed = Seed++;
	Config.surface = bNight ? tennis::Surface::Hard : tennis::Surface::Clay;
	Config.ai[0] = Mode == EShow::Match ? 0 : 1;
	Config.ai[1] = 1;
	Config.stats[0] = {0.62f, 0.86f, 0.60f, 0.70f, 0.45f, 0.72f, 0};
	Config.stats[1] = {0.82f, 0.55f, 0.90f, 0.55f, 0.84f, 0.74f, 0};
	Config.profile[0].skill = 0.7f;
	Config.profile[1].skill = Mode == EShow::Match ? 0.5f : 0.7f;
	if (Mode == EShow::Movement)
	{
		Session.startDrill(Config);
	}
	else
	{
		Session.startMatch(Config);
	}
	Athletes[1]->SetActorHiddenInGame(Mode == EShow::Movement);
	View = Mode == EShow::Movement ? 1 : 0;
	bCutCamera = true;
	ContactMiss = -1.0f;
	bMeasure = false;
	Message.Reset();
}

void AMatchDirector::ReadKeys()
{
	APlayerController* Player = GetWorld()->GetFirstPlayerController();
	if (!Player)
	{
		return;
	}
	if (Player->GetViewTarget() != this)
	{
		Player->SetViewTarget(this);
	}
	const auto Pressed = [Player](const FKey& Key) { return Player->WasInputKeyJustPressed(Key); };
	if (Pressed(EKeys::One)) Begin(EShow::Movement);
	if (Pressed(EKeys::Two)) Begin(EShow::Match);
	if (Pressed(EKeys::Three)) Begin(EShow::Watch);
	if (Pressed(EKeys::C) || Pressed(EKeys::Gamepad_Special_Left))
	{
		View = (View + 1) % 4;
		bCutCamera = true;
	}
	if (Pressed(EKeys::V))
	{
		Slow = Slow > 0.9f ? 0.25f : 1.0f;
		UGameplayStatics::SetGlobalTimeDilation(this, Slow);
	}
	if (Pressed(EKeys::N))
	{
		bNight = !bNight;
		Stage->Build(bNight);
		Begin(Mode);
	}
}

tennis::PlayerInput AMatchDirector::ReadStick() const
{
	tennis::PlayerInput Out;
	const APlayerController* Player = GetWorld()->GetFirstPlayerController();
	if (!Player)
	{
		return Out;
	}
	const auto Held = [Player](std::initializer_list<FKey> Keys)
	{
		for (const FKey& Key : Keys)
		{
			if (Player->IsInputKeyDown(Key))
			{
				return true;
			}
		}
		return false;
	};
	FVector2D Stick(Player->GetInputAnalogKeyState(EKeys::Gamepad_LeftX), Player->GetInputAnalogKeyState(EKeys::Gamepad_LeftY));
	if (Stick.Size() < 0.22)
	{
		Stick = FVector2D::ZeroVector;
	}
	Stick.X += int32(Held({EKeys::D, EKeys::Right, EKeys::Gamepad_DPad_Right})) - int32(Held({EKeys::A, EKeys::Left, EKeys::Gamepad_DPad_Left}));
	Stick.Y += int32(Held({EKeys::W, EKeys::Up, EKeys::Gamepad_DPad_Up})) - int32(Held({EKeys::S, EKeys::Down, EKeys::Gamepad_DPad_Down}));
	Out.mx = float(FMath::Clamp(Stick.X, -1.0, 1.0));
	Out.mz = float(FMath::Clamp(Stick.Y, -1.0, 1.0));
	if (Held({EKeys::J, EKeys::SpaceBar, EKeys::Gamepad_FaceButton_Bottom, EKeys::Gamepad_RightTrigger})) Out.buttons |= tennis::kBtnTopspin;
	if (Held({EKeys::K, EKeys::Gamepad_FaceButton_Right, EKeys::Gamepad_FaceButton_Left})) Out.buttons |= tennis::kBtnSlice;
	if (Held({EKeys::L, EKeys::Gamepad_FaceButton_Top})) Out.buttons |= tennis::kBtnLob;
	return Out;
}

void AMatchDirector::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	MessageAge += DeltaSeconds;
	if (bMeasure)
	{
		bMeasure = false;
		ContactMiss = float(FMath::PointDistToSegment(HitAt, StringsBefore, Athletes[0]->Strings()));
	}
	ReadKeys();
	if (Mode == EShow::Match)
	{
		Session.input(0, ReadStick());
	}
	Session.advance(DeltaSeconds, [](void* Self, const tennis::Event& Event, const tennis::MatchState&) { static_cast<AMatchDirector*>(Self)->OnEvent(Event); }, this);

	const tennis::View Now = Session.view();
	for (int32 i = 0; i < 2; ++i)
	{
		Athletes[i]->Follow(Session.state(), Now, i, DeltaSeconds);
	}
	PlaceBall(Now, DeltaSeconds);
	AimCamera(Now, DeltaSeconds);
}

void AMatchDirector::PlaceBall(const tennis::View& Now, float DeltaSeconds)
{
	const tennis::MatchState& S = Session.state();
	FVector At = ToUnreal(tennis::toUnrealPos(Now.ball));
	const tennis::PlayerPhase Serving = S.pl[S.score.server].phase;
	if (S.ball.held && (Serving == tennis::PlayerPhase::ServeReady || (Serving == tennis::PlayerPhase::Toss && !S.ball.live)))
	{
		At = HeldOffset = Athletes[S.score.server]->HeldBall();
		bWasHeld = true;
	}
	else
	{
		if (bWasHeld)
		{
			HeldOffset -= At;
			HeldOffset = HeldOffset.Size() > 70 ? FVector::ZeroVector : HeldOffset;
		}
		else
		{
			HeldOffset *= FMath::Exp(-16.0 * DeltaSeconds);
		}
		bWasHeld = false;
		At += HeldOffset;
	}
	Ball->SetWorldLocation(At);
	const FVector Spin = ToUnreal(tennis::toUnrealSpin(S.ball.w));
	if (Spin.SizeSquared() > 1.0)
	{
		Ball->AddWorldRotation(FQuat(Spin.GetSafeNormal(), Spin.Size() * DeltaSeconds));
	}
}

void AMatchDirector::OnEvent(const tennis::Event& Event)
{
	using tennis::EventType;
	const tennis::MatchState& S = Session.state();
	if (Event.type == EventType::Hit)
	{
		// The racket is still where the last frame drew it, just before contact. The next frame shows it just
		// after, and somewhere between the two it should have passed through the ball.
		Athletes[Event.player]->OnHit();
		Athletes[1 - Event.player]->OnOpponentHit();
		if (Event.player == 0)
		{
			bMeasure = true;
			HitAt = ToUnreal(tennis::toUnrealPos(Event.p));
			StringsBefore = Athletes[0]->Strings();
		}
	}
	if (Mode == EShow::Movement)
	{
		return;
	}
	switch (Event.type)
	{
	case EventType::Fault: Say(TEXT("Fault")); break;
	case EventType::Let: Say(TEXT("Let")); break;
	case EventType::GameEnd: Say(Event.player == 0 ? TEXT("Game, red") : TEXT("Game, blue")); break;
	case EventType::MatchEnd: Say(Event.player == 0 ? TEXT("Red wins") : TEXT("Blue wins")); break;
	case EventType::PointEnd:
		switch (S.end)
		{
		case tennis::PointEnd::Out: Say(TEXT("Out")); break;
		case tennis::PointEnd::Net: Say(TEXT("Net")); break;
		case tennis::PointEnd::DoubleFault: Say(TEXT("Double fault")); break;
		case tennis::PointEnd::Ace: Say(TEXT("Ace")); break;
		default: Say(TEXT("Winner")); break;
		}
		break;
	default: break;
	}
}

void AMatchDirector::Say(const FString& Text)
{
	Message = Text;
	MessageAge = 0;
}

void AMatchDirector::AimCamera(const tennis::View& Now, float DeltaSeconds)
{
	const double X = Now.body[0].x, Z = Now.body[0].z;
	FVector At, To;
	double Tall = 36;  // degrees, top to bottom
	float Pull = 3.6f;
	switch (View)
	{
	case 1:  // walking beside the player: the one to judge footwork by
		At = Place(X + 5.2, 1.35, Z - 1.6);
		To = Place(X, 0.98, Z - 0.2);
		Tall = 30;
		Pull = 6;
		break;
	case 2:  // in front, by the net
		At = Place(X * 0.75, 1.5, Z - 6.5);
		To = Place(X, 0.95, Z);
		Tall = 30;
		Pull = 6;
		break;
	case 3:  // behind the shoulder
		At = Place(X * 0.9 + 0.7, 2.1, Z + 4.4);
		To = Place(X * 0.8, 1.0, Z - 4);
		Tall = 44;
		Pull = 6;
		break;
	default:  // broadcast, the same framing as the browser version
	{
		const double Near = FMath::Clamp(Z - 12.0, -9.0, 2.5);
		At = Place(X * 0.38 + Now.ball.x * 0.05, 6.5 + Near * 0.12, 22.8 + Near * 0.6);
		To = Place(X * 0.26 + Now.ball.x * 0.09, 0.6, 4.4 + Near * 0.35);
		break;
	}
	}
	const double Ease = bCutCamera || Now.body[0].cut ? 1.0 : 1.0 - FMath::Exp(-Pull * DeltaSeconds);
	bCutCamera = false;
	CameraAt = FMath::Lerp(CameraAt, At, Ease);
	CameraTo = FMath::Lerp(CameraTo, To, Ease);
	Camera->SetWorldLocationAndRotation(CameraAt, (CameraTo - CameraAt).Rotation());

	// Unreal wants the angle from side to side.
	int32 Wide = 16, High = 9;
	if (const APlayerController* Player = GetWorld()->GetFirstPlayerController())
	{
		Player->GetViewportSize(Wide, High);
	}
	const double Aspect = High > 0 ? double(Wide) / High : 16.0 / 9.0;
	Camera->SetFieldOfView(float(FMath::RadiansToDegrees(2.0 * FMath::Atan(FMath::Tan(FMath::DegreesToRadians(Tall / 2)) * Aspect))));
}
