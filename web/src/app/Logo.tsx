/** The product's mark: two overlapping panes. Colors come from the `--logo-*` tokens (brand colors per light/dark). */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="24 24 208 208" aria-hidden="true" focusable="false">
      <path fill="var(--logo-back)" d="M64 24 H112 A40 40 0 0 1 152 64 V152 A40 40 0 0 1 112 192 H64 A40 40 0 0 1 24 152 V64 A40 40 0 0 1 64 24 Z" />
      <path fill="var(--logo-front)" d="M144 64 H192 A40 40 0 0 1 232 104 V192 A40 40 0 0 1 192 232 H144 A40 40 0 0 1 104 192 V104 A40 40 0 0 1 144 64 Z" />
      <path fill="var(--logo-overlap)" d="M144 64 H152 V152 A40 40 0 0 1 112 192 H104 V104 A40 40 0 0 1 144 64 Z" />
    </svg>
  );
}
