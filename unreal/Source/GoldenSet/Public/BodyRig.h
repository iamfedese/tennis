#pragma once
#include "CoreMinimal.h"
#include "tennis/body.h"
#include "tennis/unreal_space.h"

class USkeletalMesh;

// Connects any human skeleton in Unreal to the shared body motion in /core. It finds the bones by name (Epic's or our own),
// measures where they are when the body stands at rest, and turns a pose into one transform per bone.
class FBodyRig
{
public:
	// False, with the reason in the log, when the mesh is not a human body it understands.
	bool Build(const USkeletalMesh& Mesh);
	const tennis::body::Skeleton& Skeleton() const { return Rest; }

	// One transform per bone of the mesh, each relative to its parent.
	void Solve(const tennis::body::Pose& Pose, TArray<FTransform>& Out);

	// How to turn the mesh so that it faces the actor's X.
	FQuat ToActor() const;

private:
	FQuat Turn(const tennis::body::Quat& Q) const;

	tennis::body::Skeleton Rest;
	tennis::BodyAxes Axes;
	TArray<int32> Parents;
	TArray<int32> BoneOf;      // which of the shared bones each mesh bone is, or INDEX_NONE
	TArray<float> Roll;        // how much of the forearm's twist a mesh bone takes; negative: the right arm's
	TArray<FTransform> RestLocal, RestWorld, World;
};
