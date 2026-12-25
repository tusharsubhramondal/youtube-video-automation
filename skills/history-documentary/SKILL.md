---
name: history-documentary
description: Turn a Bangla history narration (script.txt and voice.mp3) into a scene-wise documentary with images, maps, captions and an FFmpeg render.
---
 
# History documentary
 
## Inputs
script.txt, voice.mp3, assets/ (photos or public-domain/stock video clips the user is allowed to use).
 
## Steps (stop for approval after 1 and 2)
1. Split the script into scenes of one idea each. Get timings from voice.mp3 with a speech-to-text tool such as Whisper if available; otherwise estimate and say so. Write output/storyboard.md: number, start, end, narration, visual type (image, map, text card, archive), prompt, file name.
2. Generate 2 sample images with your image tool. Style: cinematic historical illustration, muted sepia, 16:9, no text. Wait for approval.
3. Make the remaining images as output/scenes/01.png, 02.png and so on. If image generation is unavailable or the quota ends, list the missing files with their prompts.
4. Draw maps and Bangla text with code, not with the image model. Base map borders on a real map source.
5. Render 1920x1080 (or 1080x1920 for Shorts), 30 fps with FFmpeg: slow zoom, crossfades, voice, optional low-volume ambient BGM (10-15%), and export output/subtitles.srt (or burn Bangla subtitles in Noto Sans Bengali if requested).
6. Check extracted frames for broken letters, wrong dates and cropping.
 
## Accuracy
Do not add facts to the script. List doubtful claims in output/fact_check.md. Label AI images "kalponik chitro". No graphic violence or bodies. Do not present AI images of real people as photographs. Record asset sources in output/credits.txt.