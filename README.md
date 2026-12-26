# Golden Set (working title)

An arcade tennis game in the spirit of the great arcade tennis games: quick to pick up, deep once you learn to position, charge and place.

This repository holds the first playable prototype. It runs in a browser so the feel can be tuned quickly. The same C++ simulation is meant to go into Unreal Engine for the PC and console game.

![Clay at golden hour](docs/media/clay.jpg)
![Hard court at night](docs/media/night.jpg)

## Play it

```bash
npx http-server web -p 8123 -c-1
```

Then open http://localhost:8123. Any static file server works; opening the file directly does not.

| | Move and aim | Topspin | Slice | Lob |
|---|---|---|---|---|
| Keyboard | WASD or arrows | J, Space | K | L |
| Gamepad | Left stick | A, RT | B, X | Y |
| Touch | On-screen stick | Top | Slice | Lob |

Hold a shot button before the ball arrives to charge. The stick picks the corner while you swing. For the serve, press once to toss and again to hit; the best moment is just after the ball peaks.

## Layout

| Path | What it is |
|---|---|
| `core/` | The game: ball flight, spin, bounce, shots, movement, AI, scoring. C++17, no dependencies, deterministic at 120 ticks per second |
| `core/tests/` | Rule and physics tests, an AI-versus-AI balance tool, and the hash check used for native/browser parity |
| `web/` | The browser build: rendering, animation, crowd, sound, menus |
| `tools/characters/` | Builds each athlete: body, simulated clothing, textures, one GLB file |
| `tools/motion/` | Cuts seamless movement loops from motion capture |
| `docs/DESIGN.md` | Decisions, targets and roadmap |

## Build and test

```bash
cmake -B build && cmake --build build && ./build/test_sim
```

```bash
./web/build.sh && node web/test/parity.mjs
```

`./build/balance 24 1 0.7 0.7` plays 24 AI matches on clay and prints rally lengths and how points end. The browser build needs Emscripten. Rebuilding athletes needs Python with `bpy`, `numpy` and `pillow`, and the CC0 body data described in `THIRD_PARTY.md`; the built files are already in `web/assets`.

For a reproducible still, add `?t=9&venue=clay&p=velasco,arato&seed=3` to the address. `cam=0,-1.2,1.35,-1.9,1.15,34` adds a close-up of player 0.
