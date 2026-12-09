# ASCII Knight

A winged knight with a sword, simulated every frame and drawn entirely in text characters on black.
It runs in the browser (WebGL2), with no build step and no dependencies.

**Live demo: https://theslwwt.github.io/ascii-knight/**

![ASCII Knight](media/preview.jpg)

## What it is

Not a video filter. The knight is a real 3D scene: five meshes (helmet, body, sword, wing, cape) rigged and
animated in code. Triangles are rasterised straight into a grid of text cells with a depth buffer, and a
second pass picks a character for every cell: a brightness ramp for filled areas, contour glyphs
(`/ \ | - _ ( )`) on the rims and inner edges, strokes for thin things. One full-screen shader pass then
draws the grid with a glyph atlas and a soft bloom.

- Wings beat, fold and are thrown open; light runs out along the feathers and their tips break up into dust.
- Cape and plume share one wind; the cape collides with the body.
- The head turns to follow the camera.
- Per-cell lighting with a shadow map, ambient occlusion and relief from the depth picture.
- Digital rain behind him, a halo above, a round floor that takes his shadow.

## Controls

| Input | Action |
|---|---|
| Drag | Turn the camera |
| Wheel, `+` / `-` | Zoom towards the pointer |
| Right-drag or Shift-drag | Move the view |
| Double-click or `0` | Reset the view |
| `F` | Flap the wings |
| `S` | Sword flare |
| `Space` | Pause |
| `H` | Hide or show the panel |

The panel sets bloom, character size, camera mode (sway, orbit, still), the look of the wings and a few
switches. The characters keep their size when you zoom: coming closer draws the knight with more of them.

## URL parameters

`?t=4` freezes the scene at that second. Others: `mode=still|orbit|sway`, `ui=0` (no panel), `hud=0`
(no status line), `char=0.85`, `bloom=0.42`, `zoom=`, `panx=`, `pany=`, `yaw=`, `pitch=`, `wings=0..8`,
`gap=0`, `rain=0`, `shadows=0`, `light=` (turn the key light round him), `seed=`,
`film=7.5` (one moment of the film in `src/film.js`).

Example: `?t=4&mode=still&ui=0&hud=0&zoom=2&pany=0.4`

## Run it locally

Any static server will do:

```
python -m http.server 8930 --bind 127.0.0.1
```

then open http://127.0.0.1:8930/. On Windows, `START.bat` does both.

## Layout

| Path | What |
|---|---|
| `index.html` | The page: shader pass, glyph atlas, panel, input |
| `src/core.js` | The whole scene, no DOM: cell buffer, camera, rig, lighting, character choice. Loads in the page and in Node |
| `src/film.js` | Camera takes for the film mode |
| `meshes/*.json` | The five parts as triangle lists |
| `tools/render.js` | A frame as plain text in the terminal, and milliseconds per frame: `node tools/render.js --size 240x68 --times 4 --still` |
| `tools/shot.sh` | A still of the page as PNG through headless Edge |
| `tools/film.py` | Renders the film frame by frame to an MP4 at any frame rate (headless Edge + ffmpeg) |
| `tools/bl_export.py` | Blender script that turns an FBX or GLB into `meshes/<name>.json` |

## How it was made

Built in conversation with an AI coding agent. Each part of the knight is a separate low-poly mesh
(geometry only, no textures), exported through Blender, then placed, rigged, coloured and lit in code.
Colour is set per material in code: greys and white, plus one deep red for the cape and the plume.

The whole story, step by step: what was asked for, what was built, what was borrowed and what did not work,
is in [MAKING_OF.md](MAKING_OF.md).

## Credits

The idea and the rendering mechanics follow [ascii-reef](https://github.com/a0s/ascii-reef) by a0s (MIT), a
macOS screen saver drawn the same way. This project is a separate implementation for the browser.

## License

MIT, see [LICENSE](LICENSE).
