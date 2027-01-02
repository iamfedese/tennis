"""Packs web/assets/motion.json and strokes.json into the one file the C++ body reads (core/body/recordings.cpp).

    python3 tools/motion/pack_motion.py

Run it after build_motion.py or build_strokes.py. The result holds the same recordings, so the same terms apply to it:
see THIRD_PARTY.md."""
import base64
import json
import os
import struct

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
OUT = os.path.join(ROOT, "unreal", "Content", "GoldenSet", "Motion", "motion.bin")
GAITS = ["walk", "jog", "run", "back", "shuffleL", "shuffleR"]
KINDS = ["forehand", "backhand", "serve", "ready", "idle", "smash", "fvolley", "bvolley", "slice", "chop"]
CENTRE = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"]
SIDE = ["Shoulder", "Arm", "ForeArm", "Hand", "UpLeg", "Leg", "Foot", "ToeBase"]
LIMB = ["Arm", "ForeArm", "Hand", "UpLeg", "Leg"]


def pack(motion, strokes):
    order = [motion["bones"].index(n) for n in CENTRE + ["Left" + b for b in SIDE] + ["Right" + b for b in SIDE]]
    frames, bones = motion["frames"], len(motion["bones"])
    out = [struct.pack("<4si", b"GSM1", frames)]
    for name in GAITS:
        c = motion["clips"][name]
        out.append(struct.pack("<3d", *c["speed"], c["time"]) + struct.pack(f"<{frames}d", *c["hip"]))
        out += [bytes(int(k) for k in side) for side in c["contact"]]
        q = [v for f in range(frames) for b in order for v in c["q"][(f * bones + b) * 4:(f * bones + b) * 4 + 4]]
        out.append(struct.pack(f"<{len(q)}h", *q))
    for side in ("Left", "Right"):
        for part in LIMB:
            out.append(struct.pack("<3d", *motion["rest"][side + part]))
    clips = [c for c in strokes["clips"] if c["kind"] in KINDS]  # there is a spare one-handed backhand nobody plays yet
    out.append(struct.pack("<2di", strokes["rate"], strokes["scale"], len(clips)))
    for c in clips:
        out.append(struct.pack("<3i2d", KINDS.index(c["kind"]), bool(c.get("loop")), c["n"], c["t0"], c.get("release") or 0))
        data = base64.b64decode(c["data"])
        assert len(data) == c["n"] * 100
        out.append(data)
    return b"".join(out)


if __name__ == "__main__":
    load = lambda n: json.load(open(os.path.join(ROOT, "web", "assets", n + ".json")))
    data = pack(load("motion"), load("strokes"))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, "wb").write(data)
    print(f"{os.path.normpath(OUT)}: {len(data) / 1024:.0f} KB")
