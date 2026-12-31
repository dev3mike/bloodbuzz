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
| Look | Mouse | Right stick | Drag |
| Fly | Hold left button, or WASD | Right trigger, or left stick | Tap a spot, hold Fly, or left thumb |
| Land and drink | Click with skin in the sights | Right trigger | Tap skin |
| Sip on the heartbeat | Click | Right trigger | Tap |
| Dash, dodge | Shift or right button | Left trigger | Tap when a hand comes, or Dash |
| Take off | WASD | Left stick | Left thumb or Dash |
| Rise, sink | Space, C | Shoulder buttons | Look up or down |
| Pause | Esc | Menu | Pause button |

Skimming surfaces, buzzing past ears, sipping on the beat and last-moment dodges build a chain that multiplies the points.

Collect 4 mg of blood to be able to leave through the window. You have three lives.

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
| `src/assets` | Packed models and textures (`full`, and `small` for phones) and recorded voices |
| `src/render` | Shaders, effects and post-processing |
| `src/audio`, `src/input`, `src/ui` | Sound, controls and interface |
| `art/blender` | Blender scripts that generate the models |
| `tools` | Asset packing and browser tests |

The packed models and textures are included, so Blender is only needed to change them. See [docs/ASSETS.md](docs/ASSETS.md).

## Licence

Code: [MIT](LICENSE). The dog and cat models are CC BY 4.0 and require attribution. See [docs/ASSETS.md](docs/ASSETS.md).
