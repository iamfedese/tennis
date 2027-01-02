#include "Athlete.h"

#include "AthleteAnim.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "GoldenSetSettings.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "Racket.h"
#include "Shapes.h"
#include "tennis/sample_body.h"
#include "tennis/unreal_space.h"

DEFINE_LOG_CATEGORY_STATIC(LogAthlete, Log, All);

namespace
{
	using namespace tennis;

	FVector Place(const body::V3& V)  // from the body's space to the actor's
	{
		const body::V3 P = BodyAxes().place(V);
		return FVector(P.x, P.y, P.z);
	}
	FQuat Turn(const body::Quat& Q)
	{
		const body::Quat T = BodyAxes().turn(Q);
		return FQuat(T.x, T.y, T.z, T.w);
	}
	FVector ToWorld(const body::V3& V)
	{
		const Vec3 P = toUnrealPos({float(V.x), float(V.y), float(V.z)});
		return FVector(P.x, P.y, P.z);
	}

	// The recordings are read once and shared by everyone on court.
	const body::Recordings* Recordings()
	{
		static const TUniquePtr<body::Recordings> Loaded = []()
		{
			const FString File = FPaths::ProjectContentDir() / TEXT("GoldenSet/Motion/motion.bin");
			TArray<uint8> Bytes;
			TUniquePtr<body::Recordings> Out = MakeUnique<body::Recordings>();
			if (!FFileHelper::LoadFileToArray(Bytes, *File) || !Out->load(Bytes.GetData(), Bytes.Num()))
			{
				UE_LOG(LogAthlete, Error, TEXT("Cannot read the recorded motion: %s"), *File);
				Out.Reset();
			}
			return Out;
		}();
		return Loaded.Get();
	}

	struct FLimb { int32 From, To; double Radius; };
	TArray<FLimb> FigureLimbs()
	{
		using namespace tennis::body;
		TArray<FLimb> Out = {{Hips, Spine1, 12.5}, {Spine1, Spine2, 13.5}, {Spine2, Neck, 11.0}, {Neck, Head, 5.5}};
		for (const int32 Side : {0, 1})
		{
			const auto B = [Side](int32 Bone) { return bone(Side, Bone); };
			Out.Append({{Spine2, B(Arm), 6.0}, {B(Arm), B(ForeArm), 4.6}, {B(ForeArm), B(Hand), 3.6}, {Hips, B(UpLeg), 9.0}, {B(UpLeg), B(Leg), 7.6}, {B(Leg), B(Foot), 4.8}, {B(Foot), B(ToeBase), 4.0}});
			for (int32 Finger = 0; Finger < 5; ++Finger)
			{
				Out.Append({{B(Hand), finger(Side, Finger, 0), 1.3}, {finger(Side, Finger, 0), finger(Side, Finger, 1), 1.0}, {finger(Side, Finger, 1), finger(Side, Finger, 2), 0.9}});
			}
		}
		return Out;
	}
}

AAthlete::AAthlete()
{
	PrimaryActorTick.bCanEverTick = false;  // the match director moves us
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));

	Body = CreateDefaultSubobject<USkeletalMeshComponent>(TEXT("Body"));
	Body->SetupAttachment(RootComponent);
	Body->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Body->VisibilityBasedAnimTickOption = EVisibilityBasedAnimTickOption::AlwaysTickPoseAndRefreshBones;

	Racket = CreateDefaultSubobject<URacket>(TEXT("Racket"));
	Racket->SetupAttachment(RootComponent);
}

void AAthlete::Dress(const FString& Name, const FLinearColor& Kit)
{
	for (const FSoftObjectPath& Path : GetDefault<UGoldenSetSettings>()->Bodies)
	{
		// Loading something that is not there would fill the log with warnings.
		const bool bExists = Path.IsValid() && FPackageName::DoesPackageExist(Path.GetLongPackageName());
		USkeletalMesh* Mesh = bExists ? Cast<USkeletalMesh>(Path.TryLoad()) : nullptr;
		if (Mesh && Rig.Build(*Mesh))
		{
			Body->SetSkeletalMeshAsset(Mesh);
			Body->SetRelativeRotation(Rig.ToActor());
			Body->SetAnimInstanceClass(UAthleteAnim::StaticClass());
			bHasBody = true;
			break;
		}
	}
	if (!bHasBody)
	{
		Limbs = Shapes::Set(this, RootComponent, Shapes::Cylinder(), Kit);
		Joints = Shapes::Set(this, RootComponent, Shapes::Sphere(), Kit);
	}
	if (const body::Recordings* Motion = Recordings())
	{
		const float Start = FMath::FRand(), Breath = FMath::FRand();  // so that two players do not move in step
		Mover = MakeUnique<body::Mover>(bHasBody ? Rig.Skeleton() : body::sampleBody(), *Motion, body::styleOf(TCHAR_TO_UTF8(*Name)), Start, Breath);
	}
	Racket->Build(Kit);
	UE_LOG(LogAthlete, Log, TEXT("%s: body %s, motion %s"), *Name, bHasBody ? *Body->GetSkeletalMeshAsset()->GetName() : TEXT("missing, drawing a figure"), HasMotion() ? TEXT("ready") : TEXT("missing"));
}

void AAthlete::Follow(const MatchState& State, const View& View, int32 Who, float DeltaSeconds)
{
	const tennis::View::Body& B = View.body[Who];
	SetActorLocationAndRotation(ToWorld({B.x, 0, B.z}), FRotator(0, Who == 0 ? 0 : 180, 0), false, nullptr, B.cut ? ETeleportType::ResetPhysics : ETeleportType::None);
	if (!Mover)
	{
		return;
	}
	if (B.cut)
	{
		Mover->cut();
	}
	Snapshot.read(State, View, Who);
	const body::Pose& Pose = Mover->update(DeltaSeconds, Snapshot, {View.ball.x, View.ball.y, View.ball.z});
	Racket->SetRelativeLocationAndRotation(Place(Pose.racketPos), Turn(Pose.racketRot));
	if (!bHasBody)
	{
		DrawFigure(Pose);
	}
	else if (UAthleteAnim* Anim = Cast<UAthleteAnim>(Body->GetAnimInstance()))
	{
		Rig.Solve(Pose, Anim->Bones);
	}
}

// A jointed wooden figure: enough to judge the movement by until a body has been imported.
void AAthlete::DrawFigure(const body::Pose& Pose)
{
	static const TArray<FLimb> Figure = FigureLimbs();
	TArray<FTransform> Rods, Balls;
	const auto Ball = [&Balls](const FVector& At, double Radius) { Balls.Add(FTransform(FQuat::Identity, At, FVector(Radius / 50.0))); };
	for (const FLimb& Limb : Figure)
	{
		const FVector A = Place(Pose.pos[Limb.From]), B = Place(Pose.pos[Limb.To]);
		Rods.Add(Shapes::RodBetween(A, B, Limb.Radius));
		Ball(A, Limb.Radius);
		Ball(B, Limb.Radius);
	}
	Ball(Place(Pose.pos[body::Head] + Pose.rot[body::Head] * body::V3{0, 0.09, 0.02}), 11.0);
	if (Limbs->GetInstanceCount() == 0)
	{
		Limbs->AddInstances(Rods, false);
		Joints->AddInstances(Balls, false);
		return;
	}
	Limbs->BatchUpdateInstancesTransforms(0, Rods, false, true, true);
	Joints->BatchUpdateInstancesTransforms(0, Balls, false, true, true);
}

void AAthlete::OnHit()
{
	if (Mover)
	{
		Mover->onHit();
	}
}

void AAthlete::OnOpponentHit()
{
	if (Mover)
	{
		Mover->onOpponentHit();
	}
}

FString AAthlete::StrokeName() const
{
	return Mover ? FString(UTF8_TO_TCHAR(Mover->strokeName())) : FString();
}

FVector AAthlete::HeldBall()
{
	bool bBounced = false;
	return Mover ? ToWorld(Mover->toWorld(Mover->ballHeld(bBounced))) : GetActorLocation() + FVector(0, 0, 100);
}

FVector AAthlete::Strings() const
{
	return Racket->Strings();
}
