#include "Shapes.h"

#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "GameFramework/Actor.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"

namespace Shapes
{
	// The engine's shapes are 100 cm across with the origin in the middle.
	UStaticMesh* Cube() { return LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")); }
	UStaticMesh* Sphere() { return LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Sphere.Sphere")); }
	UStaticMesh* Cylinder() { return LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cylinder.Cylinder")); }

	UMaterialInstanceDynamic* Paint(UObject* Outer, const FLinearColor& Color)
	{
		UMaterialInterface* Base = LoadObject<UMaterialInterface>(nullptr, TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial"));
		UMaterialInstanceDynamic* Material = UMaterialInstanceDynamic::Create(Base, Outer);
		if (Material)
		{
			Material->SetVectorParameterValue(TEXT("Color"), Color);
		}
		return Material;
	}

	UInstancedStaticMeshComponent* Set(AActor* Owner, USceneComponent* Parent, UStaticMesh* Mesh, const FLinearColor& Color, bool bShadow)
	{
		UInstancedStaticMeshComponent* Component = NewObject<UInstancedStaticMeshComponent>(Owner);
		Component->SetStaticMesh(Mesh);
		Component->SetMaterial(0, Paint(Component, Color));
		Component->SetCastShadow(bShadow);
		Component->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Component->SetupAttachment(Parent);
		Component->RegisterComponent();
		Owner->AddInstanceComponent(Component);
		return Component;
	}

	FTransform RodBetween(const FVector& A, const FVector& B, double Radius)
	{
		const FVector Along = B - A;
		const FQuat Turn = FRotationMatrix::MakeFromZ(Along).ToQuat();
		return FTransform(Turn, (A + B) * 0.5, FVector(Radius / 50.0, Radius / 50.0, Along.Size() / 100.0));
	}

	void Rod(UInstancedStaticMeshComponent* To, const FVector& A, const FVector& B, double Radius)
	{
		To->AddInstance(RodBetween(A, B, Radius));
	}

	void Box(UInstancedStaticMeshComponent* To, const FVector& Centre, const FVector& Size)
	{
		To->AddInstance(FTransform(FQuat::Identity, Centre, Size / 100.0));
	}
}
