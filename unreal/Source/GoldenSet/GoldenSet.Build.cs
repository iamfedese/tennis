using System.IO;
using UnrealBuildTool;

public class GoldenSet : ModuleRules
{
	public GoldenSet(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		CppStandard = CppStandardVersion.Default;

		// The match itself and the players' movement live outside the engine, in /core, shared with the browser build.
		PublicIncludePaths.Add(Path.GetFullPath(Path.Combine(ModuleDirectory, "../../../core/include")));
		// Every machine must round the same way or online play and replays fall apart.
		FPSemantics = FPSemanticsMode.Precise;
		bUseUnity = false;

		PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore", "DeveloperSettings" });
	}
}
