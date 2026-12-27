#include "Athlete.h"

#include "Animation/AnimInstance.h"
#include "Animation/AnimMontage.h"
#include "Animation/AnimSequence.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "GoldenSetSettings.h"
#include "Misc/PackageName.h"
#include "Racket.h"
#include "Shapes.h"
#include "tennis/unreal_space.h"

DEFINE_LOG_CATEGORY_STATIC(LogAthlete, Log, All);

namespace
{
	constexpr float HalfHeight = 92.0f;
	const FName StrokeSlot(TEXT("DefaultSlot"));

	FVector ToUnreal(const tennis::Vec3& V) { return FVector(V.x, V.y, V.z); }

	// Loading something that is not there would fill the log with warnings.
	template <class PathType>
	bool Exists(const PathType& Path)
	{
		return Path.IsValid() && FPackageName::DoesPackageExist(Path.GetLongPackageName());
	}
}

UAthleteMovement::UAthleteMovement()
{
	PrimaryComponentTick.bCanEverTick = false;
	PrimaryComponentTick.bStartWithTickEnabled = false;
	GravityScale = 0;
}

void UAthleteMovement::Report(const FVector& NewVelocity, float DeltaSeconds)
{
	MovementMode = MOVE_Walking;
	const FVector Change = (NewVelocity - Velocity) / FMath::Max(DeltaSeconds, 0.001f);
	Velocity = NewVelocity;
	// Running animations read this as "is the player asking to move?"
	Acceleration = NewVelocity.SizeSquared2D() > FMath::Square(20.0) ? NewVelocity.GetSafeNormal2D() * 1500.0 + Change * 0.2 : FVector::ZeroVector;
}

AAthlete::AAthlete(const FObjectInitializer& Init)
	: Super(Init.SetDefaultSubobjectClass<UAthleteMovement>(ACharacter::CharacterMovementComponentName))
{
	PrimaryActorTick.bCanEverTick = false;  // the match director moves us
	AutoPossessAI = EAutoPossessAI::Disabled;
	bUseControllerRotationYaw = false;
	GetCapsuleComponent()->InitCapsuleSize(34.0f, HalfHeight);
	GetCapsuleComponent()->SetCollisionEnabled(ECollisionEnabled::NoCollision);

	StandIn = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("StandIn"));
	StandIn->SetupAttachment(RootComponent);
	StandIn->SetCollisionEnabled(ECollisionEnabled::NoCollision);

	Racket = CreateDefaultSubobject<URacket>(TEXT("Racket"));
	Racket->SetupAttachment(RootComponent);
}

void AAthlete::Dress(const FLinearColor& Kit)
{
	const UGoldenSetSettings* Settings = GetDefault<UGoldenSetSettings>();
	USkeletalMeshComponent* Body = GetMesh();
	bSidesteps = Settings->bRunningHasSidesteps;

	for (const FSoftObjectPath& Path : Settings->Bodies)
	{
		if (USkeletalMesh* Asset = Exists(Path) ? Cast<USkeletalMesh>(Path.TryLoad()) : nullptr)
		{
			Body->SetSkeletalMeshAsset(Asset);
			bHasBody = true;
			break;
		}
	}
	MeshHome = FVector(0, 0, -HalfHeight);
	Body->SetRelativeLocationAndRotation(MeshHome, FRotator(0, -90, 0));  // Epic's bodies face +Y

	if (bHasBody)
	{
		for (const FSoftClassPath& Path : Settings->Running)
		{
			if (UClass* Class = Exists(Path) ? Path.TryLoadClass<UAnimInstance>() : nullptr)
			{
				Body->SetAnimInstanceClass(Class);
				bHasRunning = true;
				break;
			}
		}
		if (UAnimInstance* Anim = Body->GetAnimInstance())
		{
			Anim->SetRootMotionMode(ERootMotionMode::IgnoreRootMotion);  // the match moves the player, not the recording
		}

		const USkeleton* Skeleton = Body->GetSkeletalMeshAsset()->GetSkeleton();
		for (const FStrokeRecording& Stroke : Settings->Strokes)
		{
			UAnimSequence* Clip = Exists(Stroke.Clip.ToSoftObjectPath()) ? Stroke.Clip.LoadSynchronous() : nullptr;
			if (!Clip || Clip->GetSkeleton() != Skeleton)
			{
				UE_LOG(LogAthlete, Warning, TEXT("Stroke skipped, %s: %s"), Clip ? TEXT("recorded for a different skeleton") : TEXT("not found"), *Stroke.Clip.ToString());
				continue;
			}
			Clip->bForceRootLock = true;
			Recordings.Add(Clip);
			tennis::StrokeClip C;
			C.motion = tennis::Motion(uint8(Stroke.Motion));
			C.shots = uint8(Stroke.Shots);
			C.length = Clip->GetPlayLength();
			C.contact = FMath::Clamp(Stroke.Contact, 0.0f, C.length);
			C.at = {float(Stroke.At.X), float(Stroke.At.Y), float(Stroke.At.Z)};
			Clips.Add(C);
		}
	}
	else
	{
		StandIn->SetStaticMesh(Shapes::Cylinder());
		StandIn->SetRelativeScale3D(FVector(0.42, 0.42, HalfHeight * 2 / 100.0));
		StandIn->SetMaterial(0, Shapes::Paint(StandIn, Kit));
	}

	if (bHasBody)
	{
		Racket->AttachToComponent(Body, FAttachmentTransformRules::KeepRelativeTransform, Settings->RacketSocket);
		Racket->SetRelativeLocationAndRotation(Settings->RacketPosition, Settings->RacketRotation);
	}
	else
	{
		Racket->SetRelativeLocationAndRotation(FVector(25, 40, 5), FRotator(-35, 0, 40));
	}
	Racket->Build(Kit);

	UE_LOG(LogAthlete, Log, TEXT("Body %s, running %s, %d strokes"), bHasBody ? TEXT("yes") : TEXT("no"), bHasRunning ? TEXT("yes") : TEXT("no"), Clips.Num());
}

void AAthlete::Follow(const tennis::MatchState& State, const tennis::View& View, int32 Who, float DeltaSeconds)
{
	const tennis::View::Body& B = View.body[Who];
	Frame = Tracker.update(State, View, Who, Clips.GetData(), Clips.Num(), DeltaSeconds);
	BodyYaw = tennis::turnBody(BodyYaw, State, View, Who, bSidesteps, DeltaSeconds);

	const FRotator FacingNet(0, Who == 0 ? 0 : 180, 0);
	const FRotator Facing(0, FacingNet.Yaw + FMath::RadiansToDegrees(BodyYaw), 0);
	const FVector Place = ToUnreal(tennis::toUnrealPos({B.x, 0, B.z})) + FVector(0, 0, HalfHeight);
	SetActorLocationAndRotation(Place, Facing, false, nullptr, B.cut ? ETeleportType::ResetPhysics : ETeleportType::TeleportPhysics);
	CastChecked<UAthleteMovement>(GetCharacterMovement())->Report(ToUnreal(tennis::toUnrealPos({B.vx, 0, B.vz})), DeltaSeconds);

	// Ease the body over so that the strings reach the ball.
	const FVector Nudge = FacingNet.RotateVector(FVector(Frame.nudge.z, Frame.nudge.x, Frame.nudge.y) * tennis::kCm);
	GetMesh()->SetRelativeLocation(MeshHome + Facing.UnrotateVector(Nudge));

	UAnimInstance* Anim = GetMesh()->GetAnimInstance();
	if (!Anim)
	{
		return;
	}
	if (Frame.started && Recordings.IsValidIndex(Frame.clip))
	{
		// Played at zero speed and placed by hand each frame, so contact cannot drift from the match.
		Playing = Anim->PlaySlotAnimationAsDynamicMontage(Recordings[Frame.clip], StrokeSlot, 0.14f, 0.28f, 1.0f, 1, -1.0f, Frame.time);
		if (Playing)
		{
			Playing->bEnableAutoBlendOut = false;
			Anim->Montage_SetPlayRate(Playing, 0.0f);
		}
	}
	if (Playing && Frame.stopped)
	{
		Anim->Montage_Stop(0.28f, Playing);
		Playing = nullptr;
	}
	else if (Playing && Frame.clip >= 0)
	{
		Anim->Montage_SetPosition(Playing, Frame.time);
	}
}

FString AAthlete::StrokeName() const
{
	return Recordings.IsValidIndex(Frame.clip) ? Recordings[Frame.clip]->GetName() : FString();
}

FVector AAthlete::FreeHand() const
{
	return bHasBody ? GetMesh()->GetSocketLocation(TEXT("hand_l")) : GetActorTransform().TransformPosition(FVector(35, -25, 10));
}

FVector AAthlete::Strings() const
{
	return Racket->Strings();
}
