# Third-party material

| What | Used for | Terms |
|---|---|---|
| three.js 0.180 | Browser renderer, in `web/vendor/three` | MIT, licence file included |
| Skies and ground scans: `abandoned_tank_farm_02`, `the_sky_is_on_fire`, `forrest_ground_03`, `sandstone_cracks` | Sky, clay and stone, reworked, in `web/assets/arena` | CC0. HDRI Haven and Texture Haven (now Poly Haven), taken from the `aframe-enviropacks` npm package |
| MakeHuman community hair and clothes | The crowd and the court staff | CC0. By MargaretToigo, Cortu, RehmanPolanski, culturalibre and sonntag78, from the same HumanForge copy |
| MakeHuman body, morphs, skins, hair, shoes, base garments | Source data for the athletes in `web/assets/players` and `web/assets/tex`, and for the crowd and staff | CC0. Taken from the copy packed by the HumanForge project; none of its code is used here |
| CMU Graphics Lab Motion Capture Database | Walk, jog, run, shuffle and backpedal in `web/assets/motion.json`, and packed in `unreal/Content/GoldenSet/Motion/motion.bin` | Free for use in commercial products. The motion data itself may not be resold, even converted. Credit: "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217." |
| Tennis-MoCap | Forehand, backhand, slice, volley, serve, smash, ready stance and standing about, in `web/assets/strokes.json`, and packed in `unreal/Content/GoldenSet/Motion/motion.bin` | **CC BY-SA 3.0.** Commercial use is allowed with the credit below. Both files are adaptations (cut, cleaned, fitted to our players, racket added), and the strokes in them are themselves shared under CC BY-SA 3.0. The rest of the game is not. Credit: Pulgarin-Giraldo J.D., Alvarez-Meza A.M., Melo-Betancourt L.G., Ramos-Bermudez S., Castellanos-Dominguez G., "A Similarity Indicator for Differentiating Kinematic Performance Between Qualified Tennis Players", LNCS 10125, pp. 309-317, 2017, https://doi.org/10.1007/978-3-319-52277-7_38. https://creativecommons.org/licenses/by-sa/3.0/ |

The stroke recordings are kept in data files of their own so they can be swapped for our own capture. Do that before a console or store release: share-alike terms and console copy protection do not mix well, and our own session with a strong player will also give more variety.

Everything else, including the clothing simulation, textures, stadiums, sounds and names, was made for this project. Players, tournaments and sponsors are invented.

Before any public release: have a lawyer clear the title and the invented names, and re-check the terms above.
