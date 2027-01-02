# Golden Set in Unreal

The Unreal 5.8 version. The match itself (ball, rules, shots, computer opponent) is the same C++ in `/core` that runs the browser build; this project draws it.

**State: written without Unreal at hand, never compiled or run in it.** The parts shared with `/core` are tested, and the code that moves a body's bones has been tried against stand-ins for Unreal's types. Expect fixes on the first build.

## First run on a Mac

1. Install Xcode and Unreal Engine 5.8.4 or a later 5.8.
2. Build and open:

   ```bash
   unreal/Tools/build_mac.sh
   ```

3. In the editor: Content Drawer > Add > Add Feature or Content Pack > Third Person. This brings in Epic's sample body, Manny. Without it the players are jointed figures that move the same way.
4. Press Play.

Check that this machine plays the same match, with the same movement, as every other:

```bash
unreal/Tools/build_mac.sh test
```

| Key | |
|---|---|
| 1, 2, 3 | Movement test, play a match, watch a match |
| C | Next camera: broadcast, beside, in front, behind |
| V | Quarter speed |
| N | Clay at golden hour, hard court at night |
| WASD, J, K, L | Move and aim, topspin, slice, lob. A gamepad works too |

The project opens on the movement test: a ball machine sends one player wide, short and deep, and they run, stop, hit and recover.

## How the players move

`core/body` holds the whole body motion: recorded running and strokes, the step and bend that bring the strings to the ball, the serve routine, the grip, feet that stay planted, and a racket that goes round the body instead of through it. It is the browser version's movement, moved to C++; `web/test/body.mjs` checks that the two give the same pose, frame by frame.

It needs no animations from the engine, a store or the body itself. `BodyRig` reads where a body's joints are at rest, so any human skeletal mesh with Epic's bone names, or ours, can be put in `Bodies` under Project Settings > Game > Golden Set. Epic's Manny comes first; a MetaHuman body should work the same way.

The recordings are in `Content/GoldenSet/Motion/motion.bin`, made by `tools/motion/pack_motion.py`. Run it again after changing `web/assets/strokes.json` or `motion.json`.

The movement test shows how many centimetres the strings missed the ball by.

## Never commit store content

This repository is public. Epic's sample characters and bought packs may be used in the game but not handed out as files. `.gitignore` blocks everything in `Content/` except `Content/GoldenSet/`.

## Not here yet

Stadium, crowd, our own athletes, clothing, faces, sound, menus, left-handed players.
