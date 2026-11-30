/**
 * Dev-only render counter for performance checks: `window.__aetherRenders` holds { name: count }.
 * Compiled out of production builds (import.meta.env.DEV is false there).
 */
export function countRender(name: string): void {
  if (!import.meta.env.DEV) return;
  const w = window as unknown as { __aetherRenders?: Record<string, number> };
  const r = (w.__aetherRenders ??= {});
  r[name] = (r[name] ?? 0) + 1;
}
