"""Finds the moment of contact in a recorded stroke. Plain Python, so it can be tested without Unreal.

Positions are metres in the player's own space: (right, up, forward), measured from the feet."""

# bits as in ShotKind: topspin 1, slice 2, lob 4, drop 8, volley 16, smash 32, serve 64, dive 128
WORDS = [  # first match wins; the more specific words come first
    (("serve", "service"), "Serve", 64),
    (("smash", "overhead"), "Overhead", 32 | 4),
    (("dive", "diving", "lunge"), "Dive", 128),
]
SPIN = [
    (("volley",), 16),
    (("slice", "backspin", "chop"), 2 | 8),
    (("drop",), 8),
    (("lob",), 4),
]


def classify(name):
    """(motion, shots) from the file name, or None if it does not look like a stroke."""
    n = name.lower().replace("_", " ").replace("-", " ")
    if any(w in n for w in ("idle", "walk", "run", "jog", "ready", "celebrat", "split step", "receive")):
        return None
    for words, motion, shots in WORDS:
        if any(w in n for w in words):
            return motion, shots
    compact = n.replace(" ", "")
    motion = "Forehand" if "forehand" in compact else "Backhand" if "backhand" in compact else None
    if not motion:
        return None
    for words, shots in SPIN:
        if any(w in n for w in words):
            return motion, shots
    return motion, 1 | 4


def smooth(track, n=2):
    out = []
    for i in range(len(track)):
        part = track[max(0, i - n):i + n + 1]
        out.append(tuple(sum(p[k] for p in part) / len(part) for k in range(3)))
    return out


def find_contact(track, dt, motion):
    """Index of contact in a list of string-bed positions sampled every dt seconds.

    The strings are fastest as they go through the ball. Wind-ups and recoveries can be quick too, so a
    frame also has to look like that kind of stroke: in front of the body, and overhead for a serve."""
    if len(track) < 5:
        return None
    t = smooth(track)
    speed = [0.0] * len(t)
    for i in range(1, len(t) - 1):
        speed[i] = sum((t[i + 1][k] - t[i - 1][k]) ** 2 for k in range(3)) ** 0.5 / (2 * dt)
    high = max(p[1] for p in t)
    best, score = None, 0.0
    for i in range(1, len(t) - 1):
        right, up, forward = t[i]
        going_forward = t[i + 1][2] > t[i - 1][2]
        if not going_forward or forward < 0.0:
            continue
        if motion in ("Serve", "Overhead"):
            fits = max(0.0, 1.0 - (high - up) * 2.5)
        else:
            fits = max(0.0, 1.0 - max(0.0, up - 1.7) * 2.0)
            if (right > 0) != (motion == "Forehand") and motion in ("Forehand", "Backhand"):
                fits *= 0.4
        if speed[i] * fits > score:
            best, score = i, speed[i] * fits
    return best


def config_line(path, motion, shots, seconds, at):
    return ('+Strokes=(Clip="%s",Motion=%s,Shots=%d,Contact=%.3f,At=(X=%.3f,Y=%.3f,Z=%.3f))'
            % (path, motion, shots, seconds, at[0], at[1], at[2]))
