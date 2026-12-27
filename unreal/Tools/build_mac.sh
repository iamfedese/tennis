#!/bin/bash
# Builds the editor version of the game on a Mac, checks it plays the same match as every other machine,
# then opens it. Usage: unreal/Tools/build_mac.sh [test|open]
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
engine="${UE_ROOT:-/Users/Shared/Epic Games/UE_5.8}"
[ -d "$engine" ] || { echo "Unreal Engine is not at: $engine"; echo "Set UE_ROOT to the folder that holds Engine/."; exit 1; }
project="$here/GoldenSet.uproject"
"$engine/Engine/Build/BatchFiles/Mac/Build.sh" GoldenSetEditor Mac Development -project="$project" -waitmutex
editor="$engine/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor"
case "${1:-open}" in
  test) "$editor" "$project" -ExecCmds="Automation RunTests GoldenSet; Quit" -unattended -nopause -nullrhi -nosplash -log ;;
  open) open -a "$engine/Engine/Binaries/Mac/UnrealEditor.app" --args "$project" ;;
esac
