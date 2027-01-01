# Assets

## Third-party

| Use | Source | Licence | Changes |
|---|---|---|---|
| Dog | [Sleeping dog 01](https://sketchfab.com/3d-models/sleeping-dog-01-91e169740c91489bbd9cec755c4fdcca) by thuberchs | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Cut out, simplified and retextured |
| Cat | [3d modelling my cat: Fripouille](https://sketchfab.com/3d-models/3d-modelling-my-cat-fripouille-0ab14bf98e754f8d90fe1bf1c84ca66c) by guillaume bolis | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | New skeleton, pose and animation |
| People, clothes, hair | [MakeHuman](http://www.makehumancommunity.org) and its community asset packs | CC0 | Posed and combined |
| Surface textures | [Poly Haven](https://polyhaven.com) | CC0 | Resized and recoloured |
| Voices | Generated with [Qwen3-TTS](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice) from the lines in `src/audio/lines.json` | Apache 2.0 (model) | Trimmed, levelled and pitched |

If you publish the game, keep the dog and cat credits. They are shown on the in-game Credits page.

The room, furniture, props, wall pictures, mosquito and sound effects are original and covered by the MIT licence.

## Rebuilding

The scripts were written for Blender 5.2 on macOS and render with Metal. For another GPU, change `compute_device_type` in `art/blender`. For another Blender location, set `BLENDER`.

Only the pet source files are included. Download the rest first:

- **Textures**, to `art/vendor/polyhaven/`, as `<name>_diff.jpg`, `<name>_nor_gl.jpg` and `<name>_rough.jpg`: `white_plaster_02`, `wood_floor`, `wool_boucle`, `brown_leather`, `ribbed_corduroy`, `knitted_fleece`, `hessian_230`, `curly_teddy_natural`, `dirty_carpet`, `denmin_fabric_02`
- **MakeHuman packs**, each unpacked to its own folder in `art/vendor/packs/`: `makehuman_system_assets`, `bodyparts05`, `eyebrows01`, `eyelashes01`, `faceunits01`, `glasses01`, `hair01`, `pants01`, `poses01`, `shirts01`, `skins01`, `skins02`
- **MPFB**, the MakeHuman extension for Blender

Then run:

```bash
tools/people.sh
tools/pets.sh
blender -b --python-exit-code 1 -P art/blender/room.py -- bake 500
blender -b --python-exit-code 1 -P art/blender/room.py -- bake 500 both night
blender -b --python-exit-code 1 -P art/blender/room.py -- bake 500 both morning
node tools/pack.mjs
```

The light is baked once for each time of day.

The voices are separate. After changing `src/audio/lines.json`, record them again with Python, `qwen_tts` and ffmpeg. Everything runs locally:

```bash
python tools/voices.py                  # all lines
python tools/voices.py bitten_dad_0     # one line
```
