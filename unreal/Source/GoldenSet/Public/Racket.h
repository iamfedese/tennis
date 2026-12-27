#pragma once
#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "Racket.generated.h"

// A 27-inch racket at true size, built from rods. Origin in the palm, tip along +Z, strings facing X.
UCLASS()
class URacket : public USceneComponent
{
	GENERATED_BODY()

public:
	static constexpr double StringsAt = 48.0;  // cm from the palm to the middle of the strings

	void Build(const FLinearColor& Color);
	FVector Strings() const { return GetComponentTransform().TransformPosition(FVector(0, 0, StringsAt)); }
};
