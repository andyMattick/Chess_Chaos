# Graphics check, 2026-11-29

Owner: "make the boards and the world as 3d as we can", and run the app
through the graphics check. Screens were checked at phone (390×844), phone
sideways (844×390), tablet portrait (820×1180) and tablet landscape
(1180×820) with `scripts/screens.mjs`. That script takes a screenshot of
every main screen and lists tap targets under 40 px, anything drawn over
the board, and text under 12 px.

## What looked cheap before

- The board was flat, and the pieces were small cartoons that all looked
  alike from a distance. A gremlin knight and a gremlin bishop were hard to
  tell apart on a phone.
- The landscapes were only square colours plus a few doodles. Nothing was
  built around the board.
- Bot moves just appeared: the piece jumped and the turn came back, with
  nothing to watch.
- On a phone turned sideways, the board was taller than the screen, so your
  own pieces were off screen.
- "YOUR TURN!" and the game-over card covered the board.
- Many tap targets were under 40 px: the All places and Settings fold-outs,
  setting ticks (13 px), mode chips, Find my level, Hint, the move list
  (26 px) and the Wardrobe tabs.
- On a phone, map labels were under 12 px.
- When the font server could not be reached, headings fell back to a serif
  (already fixed on 2026-11-25).

## What changed

- **3D board** (`src/ui/three/`, hand-written WebGL 1, no new dependencies):
  - a small mat4 kit (`math.ts`), a flat-shaded mesh builder (`mesh.ts`), and
    a renderer (`renderer.ts`) with a sky and ground light, the sun, fog, and
    shadows
  - an orbit camera (`camera.ts`): drag to turn and tilt, pinch or wheel to
    zoom, two fingers or right-drag to pan
  - a rail under the board with turn left, tilt up, 🎯 reset, tilt down and
    turn right buttons
  - taps are picked to the right square from any angle (`layout.ts`): a piece
    you can see counts first, then the square under your finger
  - any board size or shape works: 2 to 4 seats, blocked squares (dark holes,
    or brick walls in mazes), and the three-player hexagon
  - per-square marks: tints, glows, targets, arrows, fog clouds, the
    king-of-the-hill ring, flags and lava. Card marks (🔥 🧨 💂, fairy-piece
    cards) and badges are labels over the canvas.
  - the art lives in `theme3d.ts` and `worlds.ts`, so an artist's set can
    replace it
- **Pieces**:
  - classic pieces are turned on a lathe like carved wood
  - every skin is a chunky 3D character wearing a big type hat (crown, tiara,
    mitre, turret, helmet), so you can tell a king from a queen from any side
  - third and fourth armies are recoloured
  - pieces slide with a small hop, knights jump, and captured pieces are
    knocked over, slide away and sink, with confetti
  - new pieces (promotions, drops) pop up instead of just appearing
- **Worlds**: every landscape is a floating toy island around the board.
  - Meadow: trees, flowers, fences and hills
  - Volcano: a smoking volcano with glowing lava
  - Glacier: snowy pines, ice blocks, a snowman and peaks
  - Beach: palms, umbrellas, crabs and the sea
  - Space: asteroids, crystals, planets and stars
  - Candy: lollipops, gumdrops, candy canes and cake hills
  - Swamp: reeds, lily pads, mushrooms and logs
- **Watchable bots** (`src/ui/pacing.ts`): every bot or online-opponent move
  plays in three steps of about 1 s each: the piece it picked lights up and
  lifts, then the target square is marked, then the move plays with its
  effects.
  - the status line says what is happening, and has a Skip button
  - tapping the board also skips
  - the new "Fast bots" setting shortens every step
  - the move list only shows moves the board has shown
- **Settings**: "Flat board" brings back the SVG board, which is also used
  when a device has no WebGL. "Fast bots" is off by default.
- **Fits and taps**:
  - on a phone turned sideways, the board sits beside everything else
  - the game-over card docks at the bottom (or the side on wide screens)
  - "YOUR TURN!" pops under the 3D board
  - all buttons, chips, tabs, move-list entries and fold-outs are at least
    40 px
  - map labels are 12 px or larger on a phone
- **Battery**: the board only redraws when something changes: a move, the
  camera, or an animation that is still running. Phones and 4-core devices
  use the low detail level, which has fewer segments, half the scenery,
  smaller shadows and a lower pixel ratio.

## Pictures

- `phone-game-before-after.jpg`: the game on a phone, before and after.
- `phone-sideways-before-after.jpg`: a phone turned sideways, before and after.
- `landscape-worlds.jpg`: the seven landscape worlds.
- `bot-move-steps.jpg`: a bot move, step by step: your move, the bot
  thinking, "goes here!", then the move played.

## Not done, or not checked here

- The Wardrobe's landscape cards are still flat swatches. A 3D preview of
  each card would need a WebGL context per card.
- This was checked in headless Chrome (software WebGL) only. It still needs
  a check on a real iPad, a cheap Android phone, and Safari.
