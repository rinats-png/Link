import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_SETTINGS, type Settings } from '@shared/types';
import { CHROMA_RANGE, CUSTOM_PALETTE, DEFAULT_PALETTE, HUE_TRACK, PALETTES, paletteHue, paletteTokens, type PaletteChoice } from '../lib/palette';
import { accentTokens, resolvedTheme, useSettings } from '../store/settings';

const asStyle = (tokens: Record<string, string>) => tokens as CSSProperties;

/**
 * Colour worlds: a live preview built from the same tokens (scoped on the preview element), tiles that are previews
 * themselves, and a hue slider for an own world. Hover/focus shows a world in the preview, click/Enter applies it.
 */
export function PalettePicker({ save }: { save: (patch: Partial<Settings>) => void }) {
  const settings = useSettings((s) => s.settings);
  const theme = resolvedTheme(settings);
  const current: PaletteChoice = settings.palette ?? { id: DEFAULT_PALETTE };
  const [peek, setPeek] = useState<PaletteChoice | null>(null);
  const [draft, setDraft] = useState<{ hue: number; chroma: number } | null>(null);
  const hue = draft?.hue ?? paletteHue(current);
  const chroma = draft?.chroma ?? (current.id === CUSTOM_PALETTE ? (current.chroma ?? 1) : 1);
  const custom: PaletteChoice = { id: CUSTOM_PALETTE, hue, chroma };
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);

  const accent = accentTokens(settings, theme);
  const shown = peek ?? (draft ? custom : current);
  const shownName = PALETTES.find((p) => p.id === shown.id)?.name ?? PALETTES[0]!.name;
  const preview = { ...paletteTokens(shown, theme), ...accent };

  const choose = (id: string) => save({ palette: id === CUSTOM_PALETTE ? custom : { id } });
  const commit = () => {
    if (!draft) return;
    save({ palette: { id: CUSTOM_PALETTE, hue: draft.hue, chroma: draft.chroma } });
    setDraft(null);
  };
  const onTileKey = (e: KeyboardEvent, i: number) => {
    const n = PALETTES.length;
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    tiles.current[(to + n) % n]?.focus();
  };
  const isDefault = current.id === DEFAULT_PALETTE && settings.accent === DEFAULT_SETTINGS.accent;

  return (
    <div className="field">
      <label id="palette-label">Farbwelt</label>
      <MiniApp style={asStyle(preview)} name={shownName} />

      <div className="pal-tiles" role="radiogroup" aria-labelledby="palette-label" onMouseLeave={() => setPeek(null)}>
        {PALETTES.map((p, i) => {
          const choice = p.id === CUSTOM_PALETTE ? custom : { id: p.id };
          const checked = current.id === p.id;
          return (
            <button
              key={p.id}
              ref={(el) => {
                tiles.current[i] = el;
              }}
              className="pal-tile"
              role="radio"
              aria-checked={checked}
              aria-label={`${p.name}: ${p.sub}`}
              tabIndex={checked ? 0 : -1}
              style={asStyle(paletteTokens(choice, theme))}
              onMouseEnter={() => setPeek(choice)}
              onFocus={() => setPeek(choice)}
              onBlur={() => setPeek(null)}
              onKeyDown={(e) => onTileKey(e, i)}
              onClick={() => choose(p.id)}
            >
              <span className="pal-tile-art" aria-hidden>
                <span className="pal-tile-bar" />
                <span className="pal-tile-card">
                  <i />
                  <i />
                </span>
                <span className="pal-tile-acc" />
              </span>
              <span className="pal-tile-name">{p.name}</span>
            </button>
          );
        })}
      </div>

      <div className="pal-custom">
        <label className="pal-slider">
          <span>Farbton</span>
          <input
            type="range"
            className="pal-hue"
            style={{ background: HUE_TRACK }}
            min={0}
            max={360}
            step={1}
            value={Math.round(hue)}
            aria-label="Farbton der eigenen Farbwelt"
            aria-valuetext={`${Math.round(hue)} Grad`}
            onChange={(e) => setDraft({ hue: Number(e.target.value), chroma })}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
        </label>
        <label className="pal-slider">
          <span>Farbigkeit</span>
          <input
            type="range"
            min={CHROMA_RANGE[0]}
            max={CHROMA_RANGE[1]}
            step={0.05}
            value={chroma}
            aria-label="Farbigkeit der eigenen Farbwelt"
            aria-valuetext={`${Math.round(chroma * 100)} Prozent`}
            onChange={(e) => setDraft({ hue, chroma: Number(e.target.value) })}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
        </label>
      </div>

      <div className="pal-foot">
        <span className="hint">Die Regler leiten eine eigene Farbwelt aus einem Farbton ab, gut lesbar in Hell und Dunkel.</span>
        <button className="btn ghost sm" disabled={isDefault} onClick={() => save({ palette: { id: DEFAULT_PALETTE }, accent: DEFAULT_SETTINGS.accent })}>
          <RotateCcw size={14} strokeWidth={1.75} />
          Auf Standard zurücksetzen
        </button>
      </div>
    </div>
  );
}

/** A miniature of the app: sidebar, glass card with three text levels, a bubble, the accent button, a working dot. */
function MiniApp({ style, name }: { style: CSSProperties; name: string }) {
  return (
    <div className="pal-preview" style={style} role="img" aria-label={`Vorschau: ${name}`} data-palette-preview={name}>
      <div className="pp-side">
        <span className="pp-row is-active">Board</span>
        <span className="pp-row">Erster Chat</span>
      </div>
      <div className="pp-main">
        <div className="pp-card">
          <strong>Ideen</strong>
          <span className="pp-t2">Was ich mit Aether ausprobieren will.</span>
          <span className="pp-t3">vor 2 Minuten</span>
        </div>
        <div className="pp-bubble">Lies Ideen.md und sag mir, womit ich anfangen soll.</div>
        <div className="pp-foot">
          <span className="pp-status">
            <span className="dot" data-status="working" />
            arbeitet
          </span>
          <span className="pp-btn">Senden</span>
        </div>
      </div>
    </div>
  );
}
