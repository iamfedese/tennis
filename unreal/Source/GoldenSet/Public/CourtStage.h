// The court, net, sky and lights. A stand-in at true size until the stadium is brought in.
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "CourtStage.generated.h"

class UDirectionalLightComponent;
class UExponentialHeightFogComponent;
class UPostProcessComponent;
class USkyAtmosphereComponent;
class USkyLightComponent;
class USpotLightComponent;

UCLASS()
class ACourtStage : public AActor
{
	GENERATED_BODY()

public:
	ACourtStage();

	// Clay at golden hour, or a hard court at night.
	void Build(bool bNight);

private:
	UPROPERTY()
	TObjectPtr<UDirectionalLightComponent> Sun;
	UPROPERTY()
	TObjectPtr<USkyAtmosphereComponent> Sky;
	UPROPERTY()
	TObjectPtr<USkyLightComponent> SkyLight;
	UPROPERTY()
	TObjectPtr<UExponentialHeightFogComponent> Haze;
	UPROPERTY()
	TObjectPtr<UPostProcessComponent> Look;
	UPROPERTY()
	TArray<TObjectPtr<USpotLightComponent>> Floodlights;
	UPROPERTY()
	TArray<TObjectPtr<USceneComponent>> Built;
};
