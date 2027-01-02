#include "BodyRig.h"

#include "Engine/SkeletalMesh.h"
#include "ReferenceSkeleton.h"

DEFINE_LOG_CATEGORY_STATIC(LogBodyRig, Log, All);

namespace
{
	using namespace tennis;

	body::V3 Plain(const FVector& V) { return {V.X, V.Y, V.Z}; }
	FVector Unreal(const body::V3& V) { return FVector(V.x, V.y, V.z); }

	// The name Epic's bodies use for one of our bones. Spines come with three bones or with five.
	FString EpicName(int32 Bone, bool bLongSpine)
	{
		static const TCHAR* const Long[] = {TEXT("pelvis"), TEXT("spine_01"), TEXT("spine_03"), TEXT("spine_05"), TEXT("neck_01"), TEXT("head")};
		static const TCHAR* const Short[] = {TEXT("pelvis"), TEXT("spine_01"), TEXT("spine_02"), TEXT("spine_03"), TEXT("neck_01"), TEXT("head")};
		static const TCHAR* const Limbs[] = {TEXT("clavicle"), TEXT("upperarm"), TEXT("lowerarm"), TEXT("hand"), TEXT("thigh"), TEXT("calf"), TEXT("foot"), TEXT("ball")};
		static const TCHAR* const Fingers[] = {TEXT("index"), TEXT("middle"), TEXT("ring"), TEXT("pinky"), TEXT("thumb")};
		if (Bone < body::kFirstSide)
		{
			return bLongSpine ? Long[Bone] : Short[Bone];
		}
		const bool bLeft = Bone < body::bone(1, 0);
		const TCHAR* const Side = bLeft ? TEXT("l") : TEXT("r");
		const int32 Part = Bone - body::bone(bLeft ? 0 : 1, 0);
		if (Part < body::kFirstFinger)
		{
			return FString::Printf(TEXT("%s_%s"), Limbs[Part], Side);
		}
		const int32 Joint = Part - body::kFirstFinger;
		return FString::Printf(TEXT("%s_0%d_%s"), Fingers[Joint / 3], Joint % 3 + 1, Side);
	}
}

bool FBodyRig::Build(const USkeletalMesh& Mesh)
{
	const FReferenceSkeleton& Ref = Mesh.GetRefSkeleton();
	const int32 Count = Ref.GetNum();
	RestLocal = Ref.GetRefBonePose();
	if (Count == 0 || RestLocal.Num() != Count)
	{
		UE_LOG(LogBodyRig, Warning, TEXT("%s has no skeleton"), *Mesh.GetName());
		return false;
	}
	Parents.SetNum(Count);
	RestWorld.SetNum(Count);
	BoneOf.Init(INDEX_NONE, Count);
	Roll.Init(0.0f, Count);
	for (int32 i = 0; i < Count; ++i)
	{
		Parents[i] = Ref.GetParentIndex(i);
		RestWorld[i] = Parents[i] >= 0 ? RestLocal[i] * RestWorld[Parents[i]] : RestLocal[i];
	}
	World = RestWorld;

	const bool bLongSpine = Ref.FindBoneIndex(TEXT("spine_05")) != INDEX_NONE;
	int32 At[body::kBones];
	FString Missing;
	for (int32 b = 0; b < body::kBones; ++b)
	{
		const FString Ours = UTF8_TO_TCHAR(body::nameOf(b).c_str()), Epics = EpicName(b, bLongSpine);
		At[b] = Ref.FindBoneIndex(FName(*Epics));
		if (At[b] == INDEX_NONE)
		{
			At[b] = Ref.FindBoneIndex(FName(*Ours));
		}
		if (At[b] == INDEX_NONE)
		{
			Missing += TEXT(" ") + Epics;
			continue;
		}
		BoneOf[At[b]] = b;
	}
	if (!Missing.IsEmpty())
	{
		UE_LOG(LogBodyRig, Warning, TEXT("%s cannot play tennis, bones not found:%s"), *Mesh.GetName(), *Missing);
		return false;
	}

	// Left and front are wherever this body's own shoulders say they are.
	FVector Left = RestWorld[At[body::bone(0, body::Arm)]].GetLocation() - RestWorld[At[body::bone(1, body::Arm)]].GetLocation();
	Left.Z = 0;
	Left = Left.GetSafeNormal();
	Axes.left = Plain(Left);
	Axes.up = {0, 0, 1};
	Axes.front = body::cross(Axes.up, Axes.left);
	for (int32 b = 0; b < body::kBones; ++b)
	{
		Rest.rest[b] = Axes.read(Plain(RestWorld[At[b]].GetLocation()));
	}

	// Extra bones along the forearm share its twist, so the skin does not wring at the wrist.
	Rest.foreArmRoll = false;
	const struct { const TCHAR* Name; float Share; } Twists[] = {
		{TEXT("lowerarm_twist_01_l"), 1.0f}, {TEXT("lowerarm_twist_02_l"), 0.5f}, {TEXT("LeftForeArmRoll"), 1.0f},
		{TEXT("lowerarm_twist_01_r"), -1.0f}, {TEXT("lowerarm_twist_02_r"), -0.5f}, {TEXT("RightForeArmRoll"), -1.0f}};
	for (const auto& Twist : Twists)
	{
		const int32 i = Ref.FindBoneIndex(FName(Twist.Name));
		if (i != INDEX_NONE)
		{
			Roll[i] = Twist.Share;
			Rest.foreArmRoll = true;
		}
	}
	UE_LOG(LogBodyRig, Log, TEXT("%s: %d bones, shoulders %.0f cm up, %s forearm twist"), *Mesh.GetName(), Count, Rest.rest[body::bone(0, body::Arm)].y * 100, Rest.foreArmRoll ? TEXT("with") : TEXT("no"));
	return true;
}

FQuat FBodyRig::Turn(const body::Quat& Q) const
{
	const body::Quat T = Axes.turn(Q);
	return FQuat(T.x, T.y, T.z, T.w);
}

FQuat FBodyRig::ToActor() const
{
	return FRotationMatrix::MakeFromXZ(Unreal(Axes.front), Unreal(Axes.up)).ToQuat().Inverse();
}

void FBodyRig::Solve(const body::Pose& Pose, TArray<FTransform>& Out)
{
	Out.SetNum(Parents.Num());
	for (int32 i = 0; i < Parents.Num(); ++i)
	{
		const int32 Parent = Parents[i], Bone = BoneOf[i];
		if (Bone != INDEX_NONE)
		{
			World[i].SetRotation(Turn(Pose.rot[Bone]) * RestWorld[i].GetRotation());
			World[i].SetLocation(Unreal(Axes.place(Pose.pos[Bone])));
		}
		else
		{
			World[i] = Parent >= 0 ? RestLocal[i] * World[Parent] : RestLocal[i];  // rides along with its parent
			if (Roll[i] != 0.0f)
			{
				const int32 Side = Roll[i] > 0 ? 0 : 1;
				const body::Quat Share = body::slerp(body::Quat{}, Pose.foreArmRoll[Side], FMath::Abs(Roll[i]));
				World[i].SetRotation(Turn(Pose.rot[body::bone(Side, body::ForeArm)] * Share) * RestWorld[i].GetRotation());
			}
		}
		Out[i] = Parent >= 0 ? World[i].GetRelativeTransform(World[Parent]) : World[i];
		Out[i].NormalizeRotation();
	}
}
