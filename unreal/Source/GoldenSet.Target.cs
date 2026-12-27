using UnrealBuildTool;

public class GoldenSetTarget : TargetRules
{
	public GoldenSetTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("GoldenSet");
	}
}
