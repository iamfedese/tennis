"""Measures every tennis stroke in a content folder and prints the lines for Config/DefaultGame.ini.

In the editor:  Tools > Execute Python Script, or in the Python console:
    import measure_strokes; measure_strokes.run("/Game/NameOfThePack")
The racket has to sit right in the hand first (Project Settings > Game > Golden Set > Racket)."""
import os
import sys

import unreal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stroke_math as sm  # noqa: E402

STEP = 1.0 / 120.0


def strings_track(clip, settings):
    options = unreal.AnimPoseEvaluationOptions()
    socket = settings.get_editor_property("racket_socket")
    grip = unreal.Transform(settings.get_editor_property("racket_position"), settings.get_editor_property("racket_rotation"))
    track = []
    for i in range(int(clip.get_play_length() / STEP) + 1):
        pose = unreal.AnimPoseExtensions.get_anim_pose_at_time(clip, i * STEP, options)
        hand = unreal.AnimPoseExtensions.get_bone_pose(pose, socket, unreal.AnimPoseSpaces.WORLD)
        root = unreal.AnimPoseExtensions.get_bone_pose(pose, "root", unreal.AnimPoseSpaces.WORLD)
        p = root.inverse_transform_location(hand.transform_location(grip.transform_location(unreal.Vector(0, 0, 48))))
        track.append((-p.x / 100.0, p.z / 100.0, p.y / 100.0))  # Epic's bodies face +Y, so +X is their left
    return track


def run(folder):
    settings = unreal.get_default_object(unreal.load_class(None, "/Script/GoldenSet.GoldenSetSettings"))
    lines, skipped = [], []
    for path in unreal.EditorAssetLibrary.list_assets(folder, recursive=True):
        clip = unreal.EditorAssetLibrary.load_asset(path)
        if not isinstance(clip, unreal.AnimSequence):
            continue
        kind = sm.classify(clip.get_name())
        if not kind:
            skipped.append(clip.get_name())
            continue
        track = strings_track(clip, settings)
        i = sm.find_contact(track, STEP, kind[0])
        if i is None:
            skipped.append(clip.get_name() + " (no contact found)")
            continue
        lines.append(sm.config_line(path, kind[0], kind[1], i * STEP, track[i]))
    unreal.log("Strokes found: %d. Paste into Config/DefaultGame.ini:\n%s" % (len(lines), "\n".join(lines)))
    if skipped:
        unreal.log("Not used: " + ", ".join(skipped))
    return lines


if __name__ == "__main__" and len(sys.argv) > 1:
    run(sys.argv[1])
