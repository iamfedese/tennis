#include "AthleteAnim.h"

#include "Animation/AnimNodeBase.h"

void FAthleteAnimProxy::PreUpdate(UAnimInstance* Instance, float DeltaSeconds)
{
	FAnimInstanceProxy::PreUpdate(Instance, DeltaSeconds);
	Bones = CastChecked<UAthleteAnim>(Instance)->Bones;
}

bool FAthleteAnimProxy::Evaluate(FPoseContext& Output)
{
	Output.ResetToRefPose();
	const FBoneContainer& Container = Output.Pose.GetBoneContainer();
	for (const FCompactPoseBoneIndex Index : Output.Pose.ForEachBoneIndex())
	{
		const int32 Bone = Container.MakeMeshPoseIndex(Index).GetInt();
		if (Bones.IsValidIndex(Bone))
		{
			Output.Pose[Index] = Bones[Bone];
		}
	}
	return true;
}
