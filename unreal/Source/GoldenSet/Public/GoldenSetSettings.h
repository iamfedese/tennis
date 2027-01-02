#pragma once
#include "CoreMinimal.h"
#include "Engine/DeveloperSettings.h"
#include "GoldenSetSettings.generated.h"

UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "Golden Set"))
class UGoldenSetSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	// Skeletal meshes to try, in order. Any human body with Epic's bone names or ours will do; it needs no animations.
	UPROPERTY(Config, EditAnywhere, Category = "Athletes")
	TArray<FSoftObjectPath> Bodies;

	virtual FName GetCategoryName() const override { return TEXT("Game"); }
};
