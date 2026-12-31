# Bloodbuzz

A first-person mosquito game for the browser, built with Three.js. Fly in through a torn window screen, bite a family of four, dodge their hands and escape with the blood.

Inspired by [this reel](https://www.instagram.com/reel/Dhl1mlHtbPC/).

## Play

```bash
npm install
npm run dev
```

| Action | Keyboard and mouse | Gamepad | Touch |
|---|---|---|---|
| Fly | WASD | Left stick | Left thumb |
| Look | Mouse | Right stick | Right thumb |
| Rise, sink | Space, C | Shoulder buttons | Arrows |
| Land and drink | Hold left button | Right trigger | Drop button |
| Dash | Shift | Left trigger | Wing button |
| Pause | Esc | Menu | Pause button |

Collect 3 mg of blood to be able to leave through the window. You have three lives.

`npm run build` writes a static site to `dist/`.

## Test

```bash
npm run check
```

This runs the type check and unit tests. Two more scripts run the game in Chromium. They need `npm run dev -- --port 5387` in another terminal, and either `npx playwright install chromium` or a `BROWSER` variable with the path to Chromium.

```bash
node tools/shot.mjs /tmp/out tools/pilot.js    # plays a full game
node tools/shot.mjs /tmp/out tools/strikes.js  # checks that every slap lands
```

## Structure

| Path | Contents |
|---|---|
| `src/app.ts` | Game loop |
| `src/sim` | Game rules, independent of rendering |
| `src/world` | Room, people and pets |
| `src/render` | Shaders, effects and post-processing |
| `src/audio`, `src/input`, `src/ui` | Sound, controls and interface |
| `art/blender` | Blender scripts that generate the models |
| `tools` | Asset packing and browser tests |

The packed models and textures are included, so Blender is only needed to change them. See [docs/ASSETS.md](docs/ASSETS.md).

## Licence

Code: [MIT](LICENSE). The dog and cat models are CC BY 4.0 and require attribution. See [docs/ASSETS.md](docs/ASSETS.md).
