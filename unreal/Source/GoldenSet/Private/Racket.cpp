#include "Racket.h"

#include "Components/InstancedStaticMeshComponent.h"
#include "Shapes.h"

void URacket::Build(const FLinearColor& Color)
{
	const double HalfWide = 12.2, HalfTall = 15.8;
	UInstancedStaticMeshComponent* Frame = Shapes::Set(GetOwner(), this, Shapes::Cylinder(), Color);
	UInstancedStaticMeshComponent* Grip = Shapes::Set(GetOwner(), this, Shapes::Cylinder(), FLinearColor(0.8f, 0.8f, 0.78f));
	UInstancedStaticMeshComponent* Bed = Shapes::Set(GetOwner(), this, Shapes::Cylinder(), FLinearColor(0.75f, 0.75f, 0.6f), false);

	const auto Rim = [&](double Angle) { return FVector(0, FMath::Cos(Angle) * HalfWide, StringsAt + FMath::Sin(Angle) * HalfTall); };
	const int32 Steps = 40;
	for (int32 i = 0; i < Steps; ++i)
	{
		Shapes::Rod(Frame, Rim(i * UE_DOUBLE_TWO_PI / Steps), Rim((i + 1.08) * UE_DOUBLE_TWO_PI / Steps), 1.0);
	}
	for (const double Side : {-1.0, 1.0})
	{
		Shapes::Rod(Frame, FVector(0, Side * 1.0, 15), FVector(0, Side * 3.6, 26.5), 0.85);
		Shapes::Rod(Frame, FVector(0, Side * 3.6, 26.5), FVector(0, Side * 8.0, 36.2), 0.85);
	}
	Shapes::Rod(Frame, FVector(0, 0, 8), FVector(0, 0, 16.5), 1.5);
	Shapes::Rod(Grip, FVector(0, 0, -8), FVector(0, 0, 9), 1.7);

	for (int32 i = 1; i <= 16; ++i)
	{
		const double Y = (i / 17.0 * 2 - 1) * HalfWide, Reach = HalfTall * FMath::Sqrt(1 - FMath::Square(Y / HalfWide));
		Shapes::Rod(Bed, FVector(0.06, Y, StringsAt - Reach), FVector(0.06, Y, StringsAt + Reach), 0.07);
	}
	for (int32 i = 1; i <= 19; ++i)
	{
		const double Z = (i / 20.0 * 2 - 1) * HalfTall, Reach = HalfWide * FMath::Sqrt(1 - FMath::Square(Z / HalfTall));
		Shapes::Rod(Bed, FVector(-0.06, -Reach, StringsAt + Z), FVector(-0.06, Reach, StringsAt + Z), 0.07);
	}
}
