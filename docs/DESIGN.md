# Design

## Decisions so far

The owner chose to start from these defaults. Any of them can still change; the first two get more expensive to change with time.

| Topic | Decision |
|---|---|
| Promise | The pace of Virtua Tennis 2 with the looks of a modern game |
| Engine | Unreal 5.8 for the shipped game. The rules and ball live in plain C++, so the engine can change |
| Platforms | PC first, then PS5 and Xbox, then Switch 2. Mobile is a separate, later version |
| Controls | Stick plus three buttons: topspin, slice, lob. Depth comes from position, charge, spin and fatigue |
| Errors | You miss only when stretched, late or greedy |
| Specials | No super meter. Diving saves and smashes are earned by position |
| First release | Exhibition, arcade ladder, local versus, a few training mini-games. World tour career next, then doubles |
| Online | Designed in from day one, launched later |
| Players | Eight original characters and invented tournaments. No real names or licences |
| Look | A TV broadcast, heightened: golden-hour clay, hard court at night, sweat and dust |
| Animation | Free recordings of real tennis players for the prototype, then our own capture session with a strong player |
| Business | Pay once. No microtransactions. Career works offline forever |

## Why it is built this way

**The simulation decides, the animation follows.** The core knows where and when the racket meets the ball before the swing starts. Recorded strokes are timed backwards from that moment. A small step, a bend of the knees and a higher or lower arm, solved ahead of time, put the strings on the ball. Controls stay instant and the contact still looks right.

**Deterministic from the first day.** Same inputs give the same match, bit for bit, in the native and browser builds. That is what rollback online play, replays and automated balance testing need, and it is very hard to add later.

**Clothing is real cloth.** Each kit is draped on its athlete offline, then solved live: thousands of points that hang, swing and rest on the moving body. In Unreal this becomes Chaos Cloth.

## Prototype against target

| | Prototype now | Shipped game |
|---|---|---|
| Bodies | Skin with light scattering, strand hair, a few face shapes | MetaHuman-class heads scanned or sculpted per athlete, full facial animation |
| Strokes | 16 recordings of real players, fitted to each ball and each athlete | About 400 captured clips with motion matching |
| Light | Bounced light baked in Cycles, live sun or four floodlights with shadows, AO, lens blur | Lumen, ray-traced shadows, volumetric dust |
| Crowd | About 8,000 cards rendered from 32 people, 5 poses each, lit per seat | Near rows in 3D, cards far away |
| Commentary, voices | None | Umpire and crowd recordings |

Speeds on screen are adjusted to read like broadcast figures. The simulation runs slower than real tennis so that you have time to react, as arcade tennis always has.

## Roadmap

1. **Feel.** Tune this prototype with real players until people ask for another match. Nothing else matters if this fails.
2. **Vertical slice in Unreal.** One court, two athletes, one match, at final quality. This is the piece to show publishers and platform holders.
3. **Capture.** One or two days with a strong player, planned from the list of motions the slice proves are needed.
4. **Content and modes.** Eight athletes, six courts, arcade ladder, mini-games.
5. **Online, then career, then doubles.**

## Open questions

- Budget, team size and target date. They decide how much of step 4 is realistic.
- A Windows PC. Development is on a Mac with an M2 Pro; the Windows release has to be built on Windows.
- Name. "Golden Set" is a real tennis term and needs a trademark search.
