# How it was made

ASCII Knight was built in conversation with an AI coding agent: I described what I wanted in plain words,
looked at the result, said what was wrong, and the agent changed the code. This is a short record of that
conversation: what I asked for, what was built, what was borrowed and from whom, and what did not work.
My requests are given here cleaned up and shortened; the originals were spoken and informal.

## Where the idea came from

I saw a post about [ascii-reef](https://github.com/a0s/ascii-reef) by a0s (MIT): a macOS screen saver, an
underwater reef drawn entirely in text characters, also built with an AI agent. My first request was:

> Study how he did it. I want to repeat it with a different subject, and take over all the mechanics.

The agent read the repository and listed the mechanics. These are what this project borrows:

- The picture is a grid of text cells with a depth buffer; a cell is twice as tall as it is wide.
- Everything in the scene is a real 3D mesh, moved in code every frame. Nothing is a filter over a picture.
- A second pass chooses the character for each cell: a brightness ramp for filled areas, contour glyphs
  on the rim of an object, strokes for things too thin to fill.
- One GPU pass draws the grid from a glyph atlas and adds a glow.
- The working loop: render a frame to an image, look at it, fix what is wrong, repeat.
- A shape needs to be three or four characters thick before it reads at all.

No code was copied. ascii-reef is written in Swift for Metal; this is a separate implementation in
JavaScript for WebGL2, with its own lighting, rig and scene.

## The brief

> On a black background, in white code with a few tones: a knight in a helmet holding a sword, wings
> spread. A real 3D scene. A light bloom. Show me some concept pictures first, then put up a page.

Four concept pictures were generated and one pose chosen: the knight standing with the sword planted in
front of him.

## The steps

| I asked for | What was done |
|---|---|
| A first version | The knight built from simple shapes in code (tubes, lofts, balls), 56 feathers per wing. |
| "The shapes are too simple. Can each part be a proper mesh: helmet, body, sword, wing, cape, then rigged and animated?" | Each part made as its own low-poly mesh, geometry only, no textures. A page showed the reference picture of every part before any mesh was made. Parts are placed in code; rigid parts turn, the wing bends from root to tip, the cape and the plume wave. |
| "Do the characters take colour from a texture, or can you paint it?" | Painted in code, per material. Textures would cost more and only add noise at this size. |
| More life: wings beating, cape and plume in the wind, the head following the camera, an effect now and then | One wind drives the cape and the plume. The head turns after the camera as far as a neck allows. Now and then the wings fold and are thrown open, or the sword flares. |
| "Let me zoom. The colours are bright but flat, there is no depth." | Wheel zoom and pan. Light worked out per cell, a shadow map, ambient occlusion from the depth picture, and for every material a ramp from deep shadow to light instead of one tint. |
| "No colours. Grey and white. Not an orb under him, a flat round floor. A halo. And some ambience: digital rain." | Everything turned grey and white. A round floor that takes his shadow, a halo over the head, rain of characters behind him. |
| "Bring back one colour: deep royal-red velvet on the cape and the plume. And the cape must not pass through his legs." | One red ramp for those two parts only. The cape is kept behind a map of how far back the body reaches. |
| "The sword is dull." | The small wings on its guard nearly doubled and beat with the big ones; two rings of light stand behind the guard. |
| "Shapes merge, the silhouette does not read." | A dark gap is left wherever something stands in front of something else, like an ink outline. |
| "The pattern on the wings is wrong: blotches lying across the feathers." | The cause was in the drawing, not the light (see below). The wings are now lit along the feathers: dark at the shoulder, white at the tips, light running outwards. |
| "Play with the wings." | Several looks tried: plain feathers, flowing light, streams of code, line drawing, dust, a fan of rays, hand-built feathers. Kept: flowing light with the tips of the feathers breaking up into dust. |
| "Footage without any interface, about twenty seconds, as smooth as possible." | A film mode: camera moves along a curve through key positions, and every frame is rendered offline and encoded, so the film can run at 120 frames a second although the scene cannot. |
| "The characters are too small to see that they are characters." | Character size raised step by step from 55% to 85%. |
| "The demo is slow." | See the last section. |

## What did not work

- **Gold on the armour.** Small gold pieces looked wrong, and mixing gold into steel across the screen gave
  blotches. The armour became plain steel.
- **Blue for the sword and the wings.** Removed entirely. One accent colour was enough.
- **Glowing red eyes in the visor.** Looked bad at this size. Removed.
- **Lanes of light and a shaft of light from above.** Both read as an unwanted glare. Removed; the rain
  stayed.
- **Ripples running over the floor.** Removed; the floor is still.
- **Blotches on the wings.** The wing mesh is a thin sheet whose faces point both ways. The normal between
  two such faces comes out short, the test for a fold then marked whole patches as contour lines, and
  cast shadows and occlusion added more. The fix was to stop lighting the wing by its mesh at all.
- **The guard wings of the sword snapping upwards.** They followed the flare directly, and the flare starts
  in a single frame. Anything that moves now follows a smoothed copy of it.
- **Zoom as a magnifier.** One version enlarged the same characters when the camera came closer, so a
  close-up looked like the wide shot. A helmet made of eight rows of large characters was hard to read.
  Removed: characters keep their size, and closer shows more detail.

## Speed

The whole scene is computed on the CPU: about 43,000 triangles are placed, bent and drawn into the grid
every frame, and again into the shadow map. Two changes made a frame about a quarter cheaper without
changing a single character of the picture: the beat of the wing is worked out for 96 places along its span
and read from that table for every vertex, and the live page draws the shadow map over two frames, half of
the parts in each. On the machine it was built on, one frame of the scene takes about 10 ms on a grid of
240 by 68 characters.

## What I would tell someone repeating this

- Ask for a way to look at single frames early. Most of the work here was: change, render a still, look.
- Say what is wrong in your own words and let the agent find the cause. "Blotches across the feathers"
  turned out to be a bug in contour detection, not a matter of taste.
- Ask to see options side by side before choosing: wing looks, character sizes, sword designs.
- Keep one accent colour. Every second colour made the picture worse.
