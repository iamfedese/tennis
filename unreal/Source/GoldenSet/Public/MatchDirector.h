#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "tennis/session.h"
#include "MatchDirector.generated.h"

class AAthlete;
class ACourtStage;
class UCameraComponent;
class UStaticMeshComponent;

UENUM()
enum class EShow : uint8
{
	Movement,  // one player running, stopping, hitting and recovering
	Match,     // you against the computer
	Watch,     // computer against computer
};

// Runs the match and puts it on screen: players, ball and camera all follow the simulation.
UCLASS()
class AMatchDirector : public AActor
{
	GENERATED_BODY()

public:
	AMatchDirector();
	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

	const tennis::MatchState& State() const { return Session.state(); }
	EShow Show() const { return Mode; }
	AAthlete* Athlete(int32 Who) const { return Athletes[Who]; }
	const FString& Call() const { return Message; }
	float CallAge() const { return MessageAge; }
	float Slowness() const { return Slow; }
	// Centimetres between strings and ball at the last contact, as drawn. Negative until a stroke has been hit.
	float LastMiss() const { return ContactMiss; }

private:
	void Begin(EShow NewMode);
	void ReadKeys();
	tennis::PlayerInput ReadStick() const;
	void OnEvent(const tennis::Event& Event);
	void PlaceBall(const tennis::View& View, float DeltaSeconds);
	void AimCamera(const tennis::View& View, float DeltaSeconds);
	void Say(const FString& Text);

	UPROPERTY()
	TObjectPtr<UCameraComponent> Camera;
	UPROPERTY()
	TObjectPtr<UStaticMeshComponent> Ball;
	UPROPERTY()
	TObjectPtr<ACourtStage> Stage;
	UPROPERTY()
	TObjectPtr<AAthlete> Athletes[2];

	tennis::Session Session;
	EShow Mode = EShow::Movement;
	int32 View = 0;
	bool bNight = false, bCutCamera = true;
	float Slow = 1.0f;
	FVector CameraAt = FVector::ZeroVector, CameraTo = FVector::ZeroVector;
	FString Message;
	float MessageAge = 100.0f;
	float ContactMiss = -1.0f;
	bool bMeasure = false;
	FVector HeldOffset = FVector::ZeroVector;  // eases the ball from the hand onto its flight
	bool bWasHeld = false;
	FVector HitAt = FVector::ZeroVector, StringsBefore = FVector::ZeroVector;
	uint32 Seed = 1;
};
