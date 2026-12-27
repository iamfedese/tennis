#pragma once
#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/HUD.h"
#include "GoldenSetGameMode.generated.h"

class AMatchDirector;

UCLASS()
class AGoldenSetGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AGoldenSetGameMode();
	virtual void StartPlay() override;
	AMatchDirector* GetDirector() const { return Director; }

private:
	UPROPERTY()
	TObjectPtr<AMatchDirector> Director;
};

// Plain text until the real scoreboard is designed.
UCLASS()
class AGoldenSetHUD : public AHUD
{
	GENERATED_BODY()

public:
	virtual void DrawHUD() override;
};
