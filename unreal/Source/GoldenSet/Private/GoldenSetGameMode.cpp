#include "GoldenSetGameMode.h"

#include "Athlete.h"
#include "Engine/Canvas.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "MatchDirector.h"

AGoldenSetGameMode::AGoldenSetGameMode()
{
	DefaultPawnClass = nullptr;  // the match director reads the controls itself
	HUDClass = AGoldenSetHUD::StaticClass();
}

void AGoldenSetGameMode::StartPlay()
{
	Super::StartPlay();
	Director = GetWorld()->SpawnActor<AMatchDirector>();
}

void AGoldenSetHUD::DrawHUD()
{
	Super::DrawHUD();
	const AGoldenSetGameMode* Game = GetWorld()->GetAuthGameMode<AGoldenSetGameMode>();
	const AMatchDirector* Director = Game ? Game->GetDirector() : nullptr;
	if (!Director || !Canvas || !Director->Athlete(0))
	{
		return;
	}
	const float Scale = FMath::Max(Canvas->ClipY / 1080.0f, 0.5f) * 1.5f;
	float Y = 36.0f * Scale;
	const auto Line = [&](const FString& Text, const FLinearColor& Color)
	{
		DrawText(Text, FLinearColor(0, 0, 0, 0.6f), 37.5f * Scale, Y + 1.5f * Scale, GEngine->GetMediumFont(), Scale);
		DrawText(Text, Color, 36.0f * Scale, Y, GEngine->GetMediumFont(), Scale);
		Y += 20.0f * Scale;
	};
	const FLinearColor White(0.95f, 0.95f, 0.93f), Quiet(0.95f, 0.95f, 0.93f, 0.7f);
	const tennis::MatchState& S = Director->State();
	const AAthlete* One = Director->Athlete(0);

	if (Director->Show() == EShow::Movement)
	{
		Line(TEXT("Movement test"), White);
		const FString Stroke = One->StrokeName();
		Line(Stroke.IsEmpty() ? FString(TEXT("Running")) : Stroke, Quiet);
		if (Director->LastMiss() >= 0)
		{
			Line(FString::Printf(TEXT("Racket to ball at contact: %.0f cm"), Director->LastMiss()), Quiet);
		}
	}
	else
	{
		static const TCHAR* const Names[4] = {TEXT("0"), TEXT("15"), TEXT("30"), TEXT("40")};
		for (int32 i = 0; i < 2; ++i)
		{
			const int32 Me = S.score.points[i], Them = S.score.points[1 - i];
			const TCHAR* Points = Me >= 3 && Them >= 3 ? (Me > Them ? TEXT("AD") : TEXT("40")) : Names[FMath::Min(Me, 3)];
			const FString Shown = S.score.tiebreak ? FString::FromInt(Me) : FString(Points);
			Line(FString::Printf(TEXT("%s %s   %d   %s"), S.score.server == i ? TEXT("*") : TEXT(" "), i == 0 ? TEXT("Red ") : TEXT("Blue"), int32(S.score.games[i]), *Shown), White);
		}
		if (Director->CallAge() < 1.6f)
		{
			Line(Director->Call(), White);
		}
	}
	if (!One->HasBody())
	{
		Line(TEXT("Drawing a figure. For a real body add Epic's Third Person content (see unreal/README.md)"), FLinearColor(1, 0.75f, 0.2f));
	}
	if (!One->HasMotion())
	{
		Line(TEXT("Recorded motion is missing: run git pull again"), FLinearColor(1, 0.3f, 0.2f));
	}
	Y = Canvas->ClipY - 40.0f * Scale;
	Line(FString::Printf(TEXT("1 movement   2 play   3 watch   C camera   V slow motion%s   N day or night"), Director->Slowness() < 0.9f ? TEXT(" (on)") : TEXT("")), Quiet);
}
