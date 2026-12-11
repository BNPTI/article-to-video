import type { WordTiming } from './types.js';

const norm = (w: string) =>
  w
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9%]/g, '');

// Maps the script's own words onto recognized word timings (Needleman-Wunsch alignment),
// so captions show the exact script text with the recognizer's timing.
export function alignWords(scriptText: string, recognized: WordTiming[], spanStart: number, spanEnd: number): WordTiming[] {
  const words = scriptText.split(/\s+/).filter(Boolean);
  const rec = recognized.filter((r) => norm(r.word));
  const n = words.length;
  const m = rec.length;
  const cost = (i: number, j: number) => {
    const a = norm(words[i]);
    const b = norm(rec[j].word);
    if (a === b) return 0;
    if (a && b && (a.startsWith(b) || b.startsWith(a))) return 0.5;
    return 1.2;
  };
  const gap = 1;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) dp[i][0] = i * gap;
  for (let j = 1; j <= m; j++) dp[0][j] = j * gap;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      dp[i][j] = Math.min(dp[i - 1][j - 1] + cost(i - 1, j - 1), dp[i - 1][j] + gap, dp[i][j - 1] + gap);

  const timing: (WordTiming | null)[] = new Array(n).fill(null);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (dp[i][j] === dp[i - 1][j - 1] + cost(i - 1, j - 1)) {
      timing[i - 1] = { word: words[i - 1], start: rec[j - 1].start, end: rec[j - 1].end };
      i--;
      j--;
    } else if (dp[i][j] === dp[i - 1][j] + gap) i--;
    else j--;
  }

  // Interpolate words the recognizer missed between their aligned neighbors.
  const result: WordTiming[] = [];
  for (let k = 0; k < n; k++) {
    if (timing[k]) {
      result.push(timing[k]!);
      continue;
    }
    let next = k;
    while (next < n && !timing[next]) next++;
    const from = result.length ? result[result.length - 1].end : spanStart;
    const to = next < n ? timing[next]!.start : spanEnd;
    const count = next - k;
    const step = Math.max(0, to - from) / count;
    for (let q = 0; q < count; q++) result.push({ word: words[k + q], start: from + step * q, end: from + step * (q + 1) });
    k = next - 1;
  }
  // Keep times monotonic.
  for (let k = 1; k < result.length; k++) {
    if (result[k].start < result[k - 1].start) result[k].start = result[k - 1].start;
    if (result[k].end < result[k].start) result[k].end = result[k].start;
  }
  return result;
}

// Groups ElevenLabs character alignment into words.
export function wordsFromCharacters(chars: string[], starts: number[], ends: number[]): WordTiming[] {
  const words: WordTiming[] = [];
  let current: WordTiming | null = null;
  chars.forEach((ch, idx) => {
    if (/\s/.test(ch)) {
      if (current) words.push(current);
      current = null;
      return;
    }
    if (!current) current = { word: ch, start: starts[idx], end: ends[idx] };
    else {
      current.word += ch;
      current.end = ends[idx];
    }
  });
  if (current) words.push(current);
  return words;
}
