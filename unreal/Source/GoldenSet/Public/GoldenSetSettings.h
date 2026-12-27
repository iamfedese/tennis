#pragma once
#include "CoreMinimal.h"
#include "Engine/DeveloperSettings.h"
#include "GoldenSetSettings.generated.h"

class UAnimSequence;

UENUM()
enum class EStrokeMotion : uint8 { Forehand, Backhand, Overhead, Serve, Dive };

// One recorded stroke, and where in it the ball is met.
USTRUCT()
struct FStrokeRecording
{
	GENERATED_BODY()

	UPROPERTY(Config, EditAnywhere, Category = "Stroke")
	TSoftObjectPtr<UAnimSequence> Clip;

	UPROPERTY(Config, EditAnywhere, Category = "Stroke")
	EStrokeMotion Motion = EStrokeMotion::Forehand;

	// Which shots it suits, one bit each: topspin 1, slice 2, lob 4, drop 8, volley 16, smash 32, serve 64, dive 128.
	UPROPERTY(Config, EditAnywhere, Category = "Stroke")
	int32 Shots = 255;

	// Seconds from the start of the recording to contact.
	UPROPERTY(Config, EditAnywhere, Category = "Stroke")
	float Contact = 0.7f;

	// Centre of the strings at contact, metres from the feet: X to the player's right, Y up, Z toward the net.
	UPROPERTY(Config, EditAnywhere, Category = "Stroke")
	FVector At = FVector(0.9, 1.0, 0.5);
};

UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "Golden Set"))
class UGoldenSetSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	// Skeletal meshes to try, in order.
	UPROPERTY(Config, EditAnywhere, Category = "Athletes")
	TArray<FSoftObjectPath> Bodies;

	// Animation blueprints for running, in order. Each must have a slot named DefaultSlot for the strokes.
	UPROPERTY(Config, EditAnywhere, Category = "Athletes")
	TArray<FSoftClassPath> Running;

	// Turn on when the running movements include sideways and backward steps.
	UPROPERTY(Config, EditAnywhere, Category = "Athletes")
	bool bRunningHasSidesteps = false;

	UPROPERTY(Config, EditAnywhere, Category = "Athletes")
	TArray<FStrokeRecording> Strokes;

	UPROPERTY(Config, EditAnywhere, Category = "Racket")
	FName RacketSocket = TEXT("hand_r");

	// How the racket sits in the hand. The racket points along its own Z, the strings face its own X.
	UPROPERTY(Config, EditAnywhere, Category = "Racket")
	FVector RacketPosition = FVector(-8.0, 3.0, 0.0);

	UPROPERTY(Config, EditAnywhere, Category = "Racket")
	FRotator RacketRotation = FRotator::ZeroRotator;

	virtual FName GetCategoryName() const override { return TEXT("Game"); }
};
