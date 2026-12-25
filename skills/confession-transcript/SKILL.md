---
name: confession-transcript
description: Automatically transcribe an uploaded Bengali confession audio (or format a story) into exact MM:SS - MM:SS timestamped lines plus matching image prompts for Transcript Studio and AI Image Studio.
---

# Confession Audio & Script Formatter (`@fisfisbangla`)

## When to Activate
- Whenever the user uploads an audio file for a confession story without extra instructions, OR asks to prepare a confession story for audio/video.

## Rules & Output Format
1. **If an Audio File is Uploaded**:
   - Listen to the full audio and check quality (pronunciation, pacing, cuts).
   - Output a single copy-pasteable code block in **`MM:SS - MM:SS <Bangla Line>`** format (matching `Transcript Studio` input, ~8–15 seconds per line).
   - Keep Bengali spelling clean (no censored `*` inside words, convert standalone English numbers to Bengali words where appropriate).
   - Also provide a matching **Batch Image Prompts** block (one prompt per line, English, `no text`, moody West Bengal / lofi storytelling tone) ready for **AI Image Studio**.

2. **If a Raw Story Text is Pasted**:
   - Put a **strong 3-second Hook** at line 1 of `Part 1` (before the anonymous intro).
   - Fix any typos/censored `*` characters and convert English abbreviations/numbers (`HS`, `UI/UX`, `4`, `21`) into smooth spoken Bengali so Google AI Speech (`Kira` voice) reads naturally.
   - Split into balanced **100–130 word Parts** (`Part 1`, `Part 2`, `Part 3`, ...) where `Part 1` works standalone for **Reels/Shorts** and all parts combined work for **YouTube**, ending with an audience question + `@fisfisbangla` Reels CTA.
   - Save into `confession-stories-audio-ready.md` when requested.
