import { SceneScript } from '../providers/interfaces.js';

export interface ChapterSlot {
  index: number;
  startSceneNumber: number;
  endSceneNumber: number;
  startSec: number;
  timestamp: string;
  excerpt: string;
}

export interface ChapterPlan {
  slots: ChapterSlot[];
  totalDurationSec: number;
  formattedTotal: string;
}

/**
 * Formats seconds into YouTube chapter timestamp format (`m:ss` or `h:mm:ss`).
 */
export function formatYouTubeTimestamp(totalSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;

  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Deterministically computes 3 to 7 YouTube chapter start slots across ALL scenes.
 * Enforces YouTube chapter rules:
 * - First chapter always starts at 0:00
 * - Strictly ascending timestamps under totalDurationSec
 * - Covers the entire video (including scenes beyond index 35)
 */
export function buildChapterPlan(scenes: SceneScript[], totalOverrideSec?: number): ChapterPlan {
  if (!scenes || scenes.length === 0) {
    const dur = Math.max(0, totalOverrideSec || 0);
    return {
      slots: [],
      totalDurationSec: dur,
      formattedTotal: formatYouTubeTimestamp(dur),
    };
  }

  const starts: number[] = [];
  let cursor = 0;
  for (const s of scenes) {
    starts.push(cursor);
    cursor += Math.max(1, s.durationSeconds || 5);
  }

  const totalDurationSec = totalOverrideSec && totalOverrideSec > 0 ? totalOverrideSec : cursor;
  const formattedTotal = formatYouTubeTimestamp(totalDurationSec);

  let targetCount: number;
  if (totalDurationSec < 20) {
    targetCount = Math.min(2, scenes.length);
  } else if (totalDurationSec <= 75) {
    targetCount = Math.min(4, Math.max(3, scenes.length));
  } else {
    targetCount = Math.min(7, Math.max(5, Math.round(totalDurationSec / 55)));
    targetCount = Math.min(targetCount, scenes.length);
  }

  // YouTube requires >= 10s between chapters on regular videos
  const minGapSec = totalDurationSec > 75 ? 10 : 3;
  const maxStartSec = Math.max(0, totalDurationSec - 3);

  const chosenIndices: number[] = [0];
  let prevTime = 0;

  for (let k = 1; k < targetCount; k++) {
    const idealTime = (k * totalDurationSec) / targetCount;
    const prevIdx = chosenIndices[chosenIndices.length - 1];
    const remainingNeeded = targetCount - 1 - k;
    const maxCandidateIdx = scenes.length - 1 - remainingNeeded;

    let pickedIdx = -1;
    for (let idx = prevIdx + 1; idx <= maxCandidateIdx; idx++) {
      const t = starts[idx];
      if (t >= prevTime + minGapSec && t <= maxStartSec && t >= idealTime - 4) {
        pickedIdx = idx;
        break;
      }
    }

    // Fallback: pick first scene satisfying minimum gap and ceiling
    if (pickedIdx === -1) {
      for (let idx = prevIdx + 1; idx <= maxCandidateIdx; idx++) {
        const t = starts[idx];
        if (t >= prevTime + minGapSec && t <= maxStartSec) {
          pickedIdx = idx;
          break;
        }
      }
    }

    if (pickedIdx !== -1) {
      chosenIndices.push(pickedIdx);
      prevTime = starts[pickedIdx];
    }
  }

  const slots: ChapterSlot[] = chosenIndices.map((startIdx, slotIdx) => {
    const nextStartIdx = slotIdx + 1 < chosenIndices.length ? chosenIndices[slotIdx + 1] : scenes.length;
    const combinedNarration = scenes
      .slice(startIdx, nextStartIdx)
      .map((s) => (s.narrationText || '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ');

    return {
      index: slotIdx + 1,
      startSceneNumber: scenes[startIdx].sceneNumber,
      endSceneNumber: scenes[nextStartIdx - 1].sceneNumber,
      startSec: starts[startIdx],
      timestamp: formatYouTubeTimestamp(starts[startIdx]),
      excerpt: combinedNarration.substring(0, 220),
    };
  });

  return {
    slots,
    totalDurationSec,
    formattedTotal,
  };
}

/**
 * Formats the exact chapter ranges for the LLM prompt so every scene in the video is represented.
 */
export function buildChapterPromptBlock(plan: ChapterPlan): string {
  if (plan.slots.length === 0) {
    return 'No scenes available.';
  }
  return plan.slots
    .map(
      (slot) =>
        `Chapter ${slot.index} [${slot.timestamp}] (Scenes ${slot.startSceneNumber}-${slot.endSceneNumber}): "${slot.excerpt}"`
    )
    .join('\n');
}

function cleanChapterTitle(rawTitle: string, fallbackExcerpt: string): string {
  let cleaned = (rawTitle || '')
    // Strip any accidental timestamp prefix like "0:00 - ", "01:23:", etc.
    .replace(/^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\s*[-–—:|]*\s*/g, '')
    .replace(/\n+/g, ' ')
    .trim();

  if (!cleaned) {
    const words = fallbackExcerpt.split(/\s+/).filter(Boolean).slice(0, 6);
    cleaned = words.length > 0 ? words.join(' ') : 'Key Moment';
  }
  return cleaned.length > 65 ? `${cleaned.substring(0, 62).trim()}...` : cleaned;
}

/**
 * Merges deterministic timestamps from ChapterPlan with LLM-generated chapter titles,
 * strips any hallucinated timestamp lines from the LLM description, and injects the exact chapter list.
 */
export function assembleSeoDescription(
  rawDescription: string,
  plan: ChapterPlan,
  llmChapterTitles?: string[]
): string {
  const safeDesc = (rawDescription || '').trim();

  // Extract fallback titles from any timestamp lines if LLM forgot `chapterTitles`
  const extractedFromDesc: string[] = [];
  const keptLines: string[] = [];

  for (const line of safeDesc.split('\n')) {
    const trimmed = line.trim();
    const isTimestampLine = /^(?:[-*•]\s*)?(?:\d{1,2}:)?\d{1,2}:\d{2}\b/.test(trimmed);
    const isChapterHeader = /^(?:⏱️|📌)?\s*(?:chapters|timestamps|video chapters)\s*:?\s*$/i.test(trimmed);

    if (isTimestampLine) {
      extractedFromDesc.push(trimmed);
    } else if (!isChapterHeader) {
      keptLines.push(line);
    }
  }

  // Collapse excess blank lines created after removing old timestamps
  const cleanBody = keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (plan.slots.length === 0) {
    return cleanBody;
  }

  const chapterLines = plan.slots.map((slot, idx) => {
    const rawCandidate =
      (Array.isArray(llmChapterTitles) && llmChapterTitles[idx]) ||
      extractedFromDesc[idx] ||
      '';
    const title = cleanChapterTitle(rawCandidate, slot.excerpt);
    return `${slot.timestamp} - ${title}`;
  });

  const chaptersSection = `⏱️ Chapters:\n${chapterLines.join('\n')}`;

  if (!cleanBody) {
    return chaptersSection;
  }

  // Insert chapters right before trailing hashtags if present, otherwise after the body
  const hashtagBlockMatch = cleanBody.match(/(\n\n(?:#\S+\s*)+)$/);
  if (hashtagBlockMatch && hashtagBlockMatch.index !== undefined) {
    const beforeHashtags = cleanBody.substring(0, hashtagBlockMatch.index).trim();
    const hashtagsTail = hashtagBlockMatch[1].trim();
    return `${beforeHashtags}\n\n${chaptersSection}\n\n${hashtagsTail}`;
  }

  return `${cleanBody}\n\n${chaptersSection}`;
}
