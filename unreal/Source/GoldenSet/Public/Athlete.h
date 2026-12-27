#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "tennis/swing.h"
#include "Athlete.generated.h"

class UAnimMontage;
class UAnimSequence;
class URacket;
class UStaticMeshComponent;

// Movement is decided by the match. This only reports it, in the form running animations expect.
UCLASS()
class UAthleteMovement : public UCharacterMovementComponent
{
	GENERATED_BODY()

public:
	UAthleteMovement();
	void Report(const FVector& NewVelocity, float DeltaSeconds);
};

UCLASS()
class AAthlete : public ACharacter
{
	GENERATED_BODY()

public:
	explicit AAthlete(const FObjectInitializer& Init);

	// Loads the body, running movements and strokes named in the project settings.
	void Dress(const FLinearColor& Kit);
	void Follow(const tennis::MatchState& State, const tennis::View& View, int32 Who, float DeltaSeconds);

	bool HasBody() const { return bHasBody; }
	bool HasRunning() const { return bHasRunning; }
	int32 StrokeCount() const { return Clips.Num(); }
	const tennis::SwingFrame& Swing() const { return Frame; }
	FString StrokeName() const;
	FVector FreeHand() const;
	FVector Strings() const;

private:
	UPROPERTY()
	TObjectPtr<UStaticMeshComponent> StandIn;
	UPROPERTY()
	TObjectPtr<URacket> Racket;
	UPROPERTY()
	TArray<TObjectPtr<UAnimSequence>> Recordings;
	UPROPERTY()
	TObjectPtr<UAnimMontage> Playing;

	TArray<tennis::StrokeClip> Clips;
	tennis::SwingTracker Tracker;
	tennis::SwingFrame Frame;
	FVector MeshHome = FVector::ZeroVector;
	float BodyYaw = 0;
	bool bHasBody = false, bHasRunning = false, bSidesteps = false;
};
