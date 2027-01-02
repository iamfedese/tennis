#pragma once
#include "CoreMinimal.h"
#include "Animation/AnimInstance.h"
#include "Animation/AnimInstanceProxy.h"
#include "AthleteAnim.generated.h"

// Carries the finished pose to the thread that skins the body.
USTRUCT()
struct FAthleteAnimProxy : public FAnimInstanceProxy
{
	GENERATED_BODY()

	FAthleteAnimProxy() {}
	explicit FAthleteAnimProxy(UAnimInstance* Instance) : FAnimInstanceProxy(Instance) {}

protected:
	virtual void PreUpdate(UAnimInstance* Instance, float DeltaSeconds) override;
	virtual bool Evaluate(FPoseContext& Output) override;

private:
	TArray<FTransform> Bones;
};

// An animation instance with no animation blueprint: the pose comes straight from the shared body motion. Clothing, hair and
// face shapes attached to the body work as with any other animation.
UCLASS(Transient, NotBlueprintable)
class UAthleteAnim : public UAnimInstance
{
	GENERATED_BODY()

public:
	TArray<FTransform> Bones;  // one per mesh bone, relative to its parent

protected:
	virtual FAnimInstanceProxy* CreateAnimInstanceProxy() override { return new FAthleteAnimProxy(this); }
};
