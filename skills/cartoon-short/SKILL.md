# Cartoon Short & Long Video

## Inputs
- `script.txt` (`speaker: line` format, one line per dialogue beat)
- `voice/` (one audio file per line, or generated per-speaker via TTS)
- `channel name` (original channel name & optional handle)
- `format`: `short` (1080x1920, 9:16, 30 fps) or `long` (1920x1080, 16:9, 30 fps)

## Steps
1. **Shot List & Approval**: Write a shot list with `line`, `speaker`, `expression`, `camera` (`wide`, `medium`, `close`), and `seconds`. Wait for user approval before rendering.
2. **Original Flat-Vector Characters (SVG)**: Draw original flat-vector characters in SVG with separate `head`, `eyes`, `brows`, `mouth`, and `arms` groups. Reuse the exact same character parts in every shot.
3. **Layered Background (SVG)**: Draw one layered SVG background (`sky`, `buildings`, `shops`, `road`, `props`) that supports camera framing (`wide`, `medium`, `close`) and subtle zoom.
4. **Remotion Composition**: Build in Remotion at `1080x1920` (Short) or `1920x1080` (Long), `30 fps`. Time each shot from its audio file duration.
5. **Animation**:
   - Mouth open/closed driven by per-frame audio volume envelope
   - Periodic natural eye blinks
   - Small body bob / idle breathing
   - Expression changes (`neutral`, `happy`, `surprised`, `angry`, `sad`, `thinking`, `laughing`)
   - Slow camera zoom and cuts to close-up on reactions
6. **Captions**: Rounded cream box (`#FFF8E7`), `Noto Sans Bengali` font, highlighting the word being spoken in orange (`#F97316`).
7. **Audio & Cards**: Add light licensed/original SFX, a `1.5 s` hook card at the start, and an end card with the channel name.
8. **Render & Frame QA**: Render `output/short.mp4` (or `long.mp4`), then extract frames and check Bangla letters, cropping, and lip timing.

## Rules
- Original characters, jokes, and channel name only.
- Do not copy another creator's characters or watermark.
- No jokes that mock a religion or community.
