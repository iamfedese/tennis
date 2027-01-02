#pragma once
#include "CoreMinimal.h"
#include "BodyRig.h"
#include "GameFramework/Actor.h"
#include "tennis/body.h"
#include "Athlete.generated.h"

class UInstancedStaticMeshComponent;
class URacket;
class USkeletalMeshComponent;

// A player on court. The match says where and when; the shared body motion in /core says how every bone moves.
UCLASS()
class AAthlete : public AActor
{
	GENERATED_BODY()

public:
	AAthlete();

	// Loads the body named in the project settings. Name: whose way of moving to use.
	void Dress(const FString& Name, const FLinearColor& Kit);
	void Follow(const tennis::MatchState& State, const tennis::View& View, int32 Who, float DeltaSeconds);
	void OnHit();
	void OnOpponentHit();

	bool HasBody() const { return bHasBody; }
	bool HasMotion() const { return Mover.IsValid(); }
	FString StrokeName() const;
	FVector HeldBall();       // where the ball is while this player has it
	FVector Strings() const;  // centre of the strings
	USkeletalMeshComponent* GetBody() const { return Body; }

private:
	void DrawFigure(const tennis::body::Pose& Pose);

	UPROPERTY()
	TObjectPtr<USkeletalMeshComponent> Body;
	UPROPERTY()
	TObjectPtr<URacket> Racket;
	UPROPERTY()
	TObjectPtr<UInstancedStaticMeshComponent> Limbs;
	UPROPERTY()
	TObjectPtr<UInstancedStaticMeshComponent> Joints;

	FBodyRig Rig;
	TUniquePtr<tennis::body::Mover> Mover;
	tennis::body::Snapshot Snapshot;
	bool bHasBody = false;
};
