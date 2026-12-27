#include "CourtStage.h"

#include "Components/DirectionalLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/PostProcessComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/SpotLightComponent.h"
#include "Shapes.h"
#include "tennis/sim.h"

ACourtStage::ACourtStage()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));

	Sun = CreateDefaultSubobject<UDirectionalLightComponent>(TEXT("Sun"));
	Sun->SetupAttachment(RootComponent);
	Sun->SetMobility(EComponentMobility::Movable);
	Sun->SetAtmosphereSunLight(true);

	Sky = CreateDefaultSubobject<USkyAtmosphereComponent>(TEXT("Sky"));
	Sky->SetupAttachment(RootComponent);

	SkyLight = CreateDefaultSubobject<USkyLightComponent>(TEXT("SkyLight"));
	SkyLight->SetupAttachment(RootComponent);
	SkyLight->SetMobility(EComponentMobility::Movable);
	SkyLight->bRealTimeCapture = true;

	Haze = CreateDefaultSubobject<UExponentialHeightFogComponent>(TEXT("Haze"));
	Haze->SetupAttachment(RootComponent);

	Look = CreateDefaultSubobject<UPostProcessComponent>(TEXT("Look"));
	Look->SetupAttachment(RootComponent);
	Look->bUnbound = true;
	// Enough blur to read as film, little enough to judge movement.
	Look->Settings.bOverride_MotionBlurAmount = true;
	Look->Settings.MotionBlurAmount = 0.25f;
}

void ACourtStage::Build(bool bNight)
{
	for (USceneComponent* Old : Built)
	{
		if (Old)
		{
			Old->DestroyComponent();
		}
	}
	Built.Reset();
	Floodlights.Reset();

	const double Cm = 100.0;
	const double HalfLength = tennis::kHalfLength * Cm, HalfSingles = tennis::kHalfWidth * Cm, Service = tennis::kServiceLine * Cm;
	const double HalfDoubles = 548.5, Post = tennis::kNetPostX * Cm;

	const FLinearColor Surround = bNight ? FLinearColor(0.012f, 0.045f, 0.055f) : FLinearColor(0.33f, 0.095f, 0.032f);
	const FLinearColor Playing = bNight ? FLinearColor(0.012f, 0.04f, 0.14f) : FLinearColor(0.38f, 0.115f, 0.04f);

	// Ground. Its top is exactly at zero, and it can be stood on so feet find the floor.
	UInstancedStaticMeshComponent* Ground = Shapes::Set(this, RootComponent, Shapes::Cube(), Surround);
	Ground->SetCollisionProfileName(TEXT("BlockAll"));
	Shapes::Box(Ground, FVector(0, 0, -50), FVector(6000, 4400, 100));
	UInstancedStaticMeshComponent* Court = Shapes::Set(this, RootComponent, Shapes::Cube(), Playing, false);
	Shapes::Box(Court, FVector(0, 0, 0.05), FVector(HalfLength * 2, HalfDoubles * 2, 0.1));

	// Lines: measured to the outside edge, as on a real court.
	UInstancedStaticMeshComponent* Lines = Shapes::Set(this, RootComponent, Shapes::Cube(), FLinearColor(0.86f, 0.86f, 0.82f), false);
	const auto Along = [&](double Y, double FromX, double ToX) { Shapes::Box(Lines, FVector((FromX + ToX) / 2, Y, 0.2), FVector(ToX - FromX, 5, 0.2)); };
	const auto Across = [&](double X, double HalfY, double Width) { Shapes::Box(Lines, FVector(X, 0, 0.2), FVector(Width, HalfY * 2, 0.2)); };
	for (const double Side : {-1.0, 1.0})
	{
		Along(Side * (HalfSingles - 2.5), -HalfLength, HalfLength);
		Along(Side * (HalfDoubles - 2.5), -HalfLength, HalfLength);
		Across(Side * (HalfLength - 5), HalfDoubles, 10);
		Across(Side * (Service - 2.5), HalfSingles, 5);
		Shapes::Box(Lines, FVector(Side * (HalfLength - 15), 0, 0.2), FVector(10, 5, 0.2));
	}
	Along(0, -Service, Service);

	// Net: real cords 4.5 cm apart, with the sag the match uses.
	UInstancedStaticMeshComponent* Cords = Shapes::Set(this, RootComponent, Shapes::Cylinder(), FLinearColor(0.01f, 0.01f, 0.01f), false);
	UInstancedStaticMeshComponent* Tape = Shapes::Set(this, RootComponent, Shapes::Cube(), FLinearColor(0.85f, 0.85f, 0.83f));
	const auto Top = [&](double Y) { return tennis::netHeight(float(Y / Cm)) * Cm; };
	const int32 Columns = FMath::RoundToInt32(Post * 2 / 4.5);
	for (int32 i = 0; i <= Columns; ++i)
	{
		const double Y = -Post + Post * 2 * i / Columns;
		Shapes::Rod(Cords, FVector(0, Y, 1), FVector(0, Y, Top(Y) - 2), 0.12);
	}
	const int32 Spans = 32;
	for (int32 i = 0; i < Spans; ++i)
	{
		const double Y0 = -Post + Post * 2 * i / Spans, Y1 = -Post + Post * 2 * (i + 1) / Spans;
		for (int32 Row = 0; Row < 21; ++Row)
		{
			const double K = Row / 21.0;
			Shapes::Rod(Cords, FVector(0, Y0, 1 + (Top(Y0) - 3) * K), FVector(0, Y1, 1 + (Top(Y1) - 3) * K), 0.12);
		}
		const FVector A(0, Y0, Top(Y0) - 2.5), B(0, Y1, Top(Y1) - 2.5);
		Tape->AddInstance(FTransform(FRotationMatrix::MakeFromY(B - A).ToQuat(), (A + B) * 0.5, FVector(0.015, (B - A).Size() / 100.0 + 0.002, 0.05)));
	}
	Shapes::Box(Tape, FVector(0, 0, 45), FVector(1.2, 5, 90));
	UInstancedStaticMeshComponent* Posts = Shapes::Set(this, RootComponent, Shapes::Cylinder(), FLinearColor(0.02f, 0.03f, 0.03f));
	for (const double Side : {-1.0, 1.0})
	{
		Shapes::Rod(Posts, FVector(0, Side * Post, 0), FVector(0, Side * Post, 107), 4);
	}

	// A plain wall around the arena, so there is a horizon to judge speed against.
	UInstancedStaticMeshComponent* Walls = Shapes::Set(this, RootComponent, Shapes::Cube(), bNight ? FLinearColor(0.01f, 0.02f, 0.05f) : FLinearColor(0.02f, 0.07f, 0.05f));
	for (const double Side : {-1.0, 1.0})
	{
		Shapes::Box(Walls, FVector(Side * 2010, 0, 60), FVector(20, 2240, 120));
		Shapes::Box(Walls, FVector(0, Side * 1110, 60), FVector(4040, 20, 120));
	}
	Built = {Ground, Court, Lines, Cords, Tape, Posts, Walls};

	Sun->SetWorldRotation(FRotator(bNight ? 25.0 : -19.0, 128.0, 0.0));
	Sun->SetIntensity(bNight ? 0.0f : 9.0f);
	Sun->SetVisibility(!bNight);
	Haze->SetFogDensity(bNight ? 0.004f : 0.008f);
	SkyLight->SetIntensity(bNight ? 0.4f : 1.0f);

	if (bNight)
	{
		for (int32 i = 0; i < 4; ++i)
		{
			const FVector From(i & 1 ? 1700.0 : -1700.0, i & 2 ? 1500.0 : -1500.0, 2400.0);
			USpotLightComponent* Lamp = NewObject<USpotLightComponent>(this);
			Lamp->SetupAttachment(RootComponent);
			Lamp->SetMobility(EComponentMobility::Movable);
			Lamp->SetIntensityUnits(ELightUnits::Candelas);
			Lamp->SetIntensity(9000.0f);
			Lamp->SetAttenuationRadius(8000.0f);
			Lamp->SetOuterConeAngle(42.0f);
			Lamp->SetInnerConeAngle(26.0f);
			Lamp->SetSourceRadius(60.0f);
			Lamp->SetUseTemperature(true);
			Lamp->SetTemperature(5600.0f);
			Lamp->RegisterComponent();
			AddInstanceComponent(Lamp);
			Lamp->SetWorldLocationAndRotation(From, (FVector(From.X * 0.25, 0, 0) - From).Rotation());
			Floodlights.Add(Lamp);
			Built.Add(Lamp);
		}
	}
}
