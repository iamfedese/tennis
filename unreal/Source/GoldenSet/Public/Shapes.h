// Building blocks made from the engine's own basic shapes, so the project runs before any art exists.
#pragma once
#include "CoreMinimal.h"

class UInstancedStaticMeshComponent;
class UMaterialInstanceDynamic;
class UStaticMesh;

namespace Shapes
{
	UStaticMesh* Cube();
	UStaticMesh* Sphere();
	UStaticMesh* Cylinder();
	UMaterialInstanceDynamic* Paint(UObject* Outer, const FLinearColor& Color);
	// Adds a set of instances of one shape in one colour to an actor.
	UInstancedStaticMeshComponent* Set(AActor* Owner, USceneComponent* Parent, UStaticMesh* Mesh, const FLinearColor& Color, bool bShadow = true);
	FTransform RodBetween(const FVector& A, const FVector& B, double Radius);
	void Rod(UInstancedStaticMeshComponent* To, const FVector& A, const FVector& B, double Radius);
	void Box(UInstancedStaticMeshComponent* To, const FVector& Centre, const FVector& Size);
}
