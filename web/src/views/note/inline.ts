/** Inline markup of note table cells, without DOM (shared with tests). */

/** Longer cells stay plain text: the inline pattern is quadratic on input like 60,000 "[" (seconds of blocking). */
export const MAX_INLINE_CHARS = 2000;

/** Inline markup matches of a table cell; none for cells over MAX_INLINE_CHARS. */
export function inlineMatches(text: string): RegExpExecArray[] {
  if (text.length > MAX_INLINE_CHARS) return [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|~~[^~]+~~|==[^=]+==|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  return [...text.matchAll(re)] as RegExpExecArray[];
}

