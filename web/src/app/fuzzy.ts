/** Forgiving name matching: every word must appear somewhere; failing that, a word's letters in order. */

export const queryWords = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

function subsequence(hay: string, word: string): number {
  // Too short a word would match nearly everything.
  if (word.length < 3) return -1;
  let from = 0;
  let last = -1;
  let gaps = 0;
  for (const ch of word) {
    const i = hay.indexOf(ch, from);
    if (i < 0) return -1;
    if (last >= 0) gaps += i - last - 1;
    last = i;
    from = i + 1;
  }
  return gaps > word.length * 2 ? -1 : Math.max(1, 40 - gaps);
}

/** Higher is better; -1 = no match. `hay` must be lower case. */
export function scoreWords(hay: string, words: string[]): number {
  let total = 0;
  for (const w of words) {
    const i = hay.indexOf(w);
    if (i >= 0) {
      const boundary = i === 0 || /[\s\-_/.]/.test(hay[i - 1]!);
      total += 100 - Math.min(i, 50) + (boundary ? 30 : 0);
    } else {
      const s = subsequence(hay, w);
      if (s < 0) return -1;
      total += s;
    }
  }
  return total - hay.length * 0.05;
}
