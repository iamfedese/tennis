# Golden Set (working title)

An arcade tennis game in the spirit of the great arcade tennis games: quick to pick up, deep once you learn to position, charge and place.

This repository holds the first playable prototype. It runs in a browser so the feel can be tuned quickly. The same C++ simulation is meant to go into Unreal Engine for the PC and console game.

![Clay at golden hour](docs/media/clay.jpg)
![Hard court at night](docs/media/night.jpg)
![Serve](docs/media/serve.jpg)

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
| `unreal/` | The Unreal Engine version, just started: see its [README](unreal/README.md) |
| `tools/characters/` | Builds each athlete: body, face shapes, cloth, strand hair, painted kit and skin |
| `tools/arena/` | Models both stadiums, bakes their light in Cycles, photographs the crowd and court staff, cleans the sky |
| `tools/phone.py` | Makes the smaller pictures phones load (`web/assets/m`); run it after changing any picture |
| `tools/squeeze.py` | Packs the binary files small enough for the web |
| `core/body/` | How a player's whole body moves, for Unreal. The browser's own version is `web/src/anim.js`; change both together |
| `core/cloth/` | The live cloth solver. Purely visual, it never touches the match |
| `tools/motion/` | Turns motion capture into running loops (`build_motion.py`) and tennis strokes (`build_strokes.py`), and packs both for Unreal (`pack_motion.py`) |
| `docs/DESIGN.md` | Decisions, targets and roadmap |

## Build and test

```bash
cmake -B build && cmake --build build && ./build/test_sim && ./build/test_present && ./build/test_body
```

```bash
./web/build.sh && node web/test/parity.mjs
```

`node web/test/motion.mjs 60` plays a match and measures the players' movement: joint speeds, sliding feet, distance from strings to ball. `web/dev-anim.html?kind=serve&v=side` shows any stroke of it frame by frame.

`node web/test/clash.mjs` counts how often the racket or an arm enters the body. `node web/test/body.mjs 60` checks that the C++ body used by Unreal moves exactly like the browser's.

`./build/balance 24 1 0.7 0.7` plays 24 AI matches on clay and prints rally lengths and how points end. The browser build needs Emscripten. Rebuilding athletes or stadiums needs Python with `bpy`, `numpy`, `scipy` and `pillow`, and the CC0 body data described in `THIRD_PARTY.md`; the built files are already in `web/assets`.

The game starts at full quality and steps down by itself on a machine that cannot keep up: first seats and shadows, then ambient occlusion, then resolution. `?q=lo` starts at the bottom, `?q=hi` stays at the top.

For a reproducible still, add `?t=9&venue=clay&p=velasco,arato&seed=3` to the address. `cam=0,-1.2,1.35,-1.9,1.15,34` adds a close-up of player 0.
