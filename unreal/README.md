# Golden Set in Unreal

The Unreal 5.8 version. The match itself (ball, rules, shots, computer opponent) is the same C++ in `/core` that runs the browser build; this project draws it.

**State: written without Unreal at hand, never compiled or run in it.** The parts shared with `/core` are tested. Expect fixes on the first build.

## First run on a Mac

1. Install Xcode and Unreal Engine 5.8.4 or a later 5.8.
2. Build and open:

   ```bash
   unreal/Tools/build_mac.sh
   ```

3. In the editor: Content Drawer > Add > Add Feature or Content Pack > Third Person. This brings in Epic's sample body and running movements. Without it the players are plain cylinders.
4. Press Play.

Check that this machine plays the same match as every other:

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

## Recorded strokes

Any animation made for Epic's standard body works.

1. Add the pack to the project.
2. Set how the racket sits in the hand: Project Settings > Game > Golden Set.
3. In the Python console, with `unreal/Tools` on the path:

   ```python
   import measure_strokes; measure_strokes.run("/Game/NameOfThePack")
   ```

4. Paste the lines it prints into `Config/DefaultGame.ini`.

The script finds the moment and place each stroke meets the ball. `core/src/swing.cpp` then chooses the best recording for each shot, starts it at the right time, adjusts its speed slightly, and eases the body over so the racket reaches the ball. The movement test shows how many centimetres the strings missed by.

## Never commit store content

This repository is public. Epic's sample characters and bought packs may be used in the game but not handed out as files. `.gitignore` blocks everything in `Content/` except `Content/GoldenSet/`.

## Not here yet

Stadium, crowd, our own athletes, clothing, sound, menus, arm adjustment so the hand itself reaches the ball, left-handed players, sideways steps (Epic's sample body only runs forward).
