import { useEffect, useState } from 'react';
import type { UsageBucket, UsageReport } from '@shared/types';
import { api } from '../lib/api';
import { request } from '../views/actions';
import { closePanel } from './store';
import { fmtCost, fmtCount, fmtDayLong, fmtDayShort, fmtTokens } from './format';

const RANGES = [7, 30, 90] as const;
const SHOWN = 6;

const tokensOf = (b: UsageBucket) => b.inputTokens + b.outputTokens;

export function UsagePanel({ title }: { title: string }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .usage(days)
        .then((r) => alive && (setReport(r), setError('')))
        .catch((e: Error) => alive && setError(e.message));
    void load();
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [days]);

  const empty = report !== null && report.total.turns === 0;

  return (
    <>
      <header className="panel-head">
        <h2>{title}</h2>
        <div className="segmented" role="group" aria-label="Zeitraum">
          {RANGES.map((r) => (
            <button key={r} aria-pressed={days === r} onClick={() => setDays(r)}>
              {r} Tage
            </button>
          ))}
        </div>
      </header>
      <div className="panel-body">
        {error && !report ? <p className="panel-note">Der Verbrauch ließ sich nicht laden: {error}</p> : null}
        {report && !empty ? <UsageBody report={report} /> : null}
        {empty ? (
          <div className="panel-empty" data-testid="usage-empty">
            <strong>Noch kein Verbrauch</strong>
            <span>Sobald ein Chat antwortet, siehst du hier Tokens und Kosten, je Tag, Modell, Ordner und Chat.</span>
          </div>
        ) : null}
        {report ? <p className="panel-foot">Kosten sind die Angaben der jeweiligen KI; manche melden keine.</p> : null}
      </div>
    </>
  );
}

function UsageBody({ report }: { report: UsageReport }) {
  const byCost = report.total.costUsd > 0;
  const metric = (b: UsageBucket) => (byCost ? b.costUsd : tokensOf(b));
  return (
    <>
      <div className="stats">
        <Stat label="Kosten" value={byCost ? fmtCost(report.total.costUsd) : '–'} />
        <Stat label="Tokens" value={fmtTokens(tokensOf(report.total))} />
        <Stat label="Züge" value={fmtCount(report.total.turns)} />
      </div>
      <DayChart days={report.byDay} byCost={byCost} metric={metric} />
      <Breakdown title="Nach Modell" rows={report.byModel} total={metric(report.total)} metric={metric} byCost={byCost} />
      <Breakdown title="Nach Ordner" rows={report.byFolder} total={metric(report.total)} metric={metric} byCost={byCost} />
      <Breakdown
        title="Nach Chat"
        rows={report.byChat}
        total={metric(report.total)}
        metric={metric}
        byCost={byCost}
        onPick={(b) => {
          closePanel();
          request('reveal', { path: b.key });
        }}
      />
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}

const W = 472;
const H = 132;
const TOP = 16;
const BOTTOM = 20;

function DayChart({ days, byCost, metric }: { days: UsageBucket[]; byCost: boolean; metric: (b: UsageBucket) => number }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = days.length;
  const max = Math.max(0, ...days.map(metric));
  const plot = H - TOP - BOTTOM;
  const cw = W / n;
  const bw = Math.min(26, Math.max(2, cw * 0.62));
  const y0 = H - BOTTOM;
  const h = hover === null ? null : days[hover]!;

  return (
    <section className="chart" aria-label={byCost ? 'Kosten je Tag' : 'Tokens je Tag'}>
      <div className="chart-hover" aria-live="off">
        {h ? (
          <>
            <b>{fmtDayLong(h.key)}</b>
            <span>
              {h.costUsd > 0 ? fmtCost(h.costUsd) : '–'} · {fmtTokens(tokensOf(h))} Tokens · {fmtCount(h.turns)} {h.turns === 1 ? 'Zug' : 'Züge'}
            </span>
          </>
        ) : (
          <span className="muted">{byCost ? 'Kosten' : 'Tokens'} je Tag · Tag überfahren für Einzelheiten</span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${n} Tage, höchster Wert ${byCost ? fmtCost(max) : fmtTokens(max)}`} onPointerLeave={() => setHover(null)}>
        <line x1={0} x2={W} y1={y0 + 0.5} y2={y0 + 0.5} stroke="var(--line-strong)" strokeWidth={1} />
        {days.map((d, i) => {
          const v = metric(d);
          const bh = v > 0 && max > 0 ? Math.max(2, (v / max) * plot) : 0;
          const x = i * cw + (cw - bw) / 2;
          const today = i === n - 1;
          const dim = hover !== null && hover !== i;
          return (
            <g key={d.key} data-day={d.key}>
              {bh > 0 ? (
                <rect x={x} y={y0 - bh} width={bw} height={bh} rx={Math.min(3, bw / 2)} fill={today ? 'var(--accent)' : 'var(--accent-2)'} opacity={dim ? 0.4 : 1} />
              ) : (
                <rect x={x} y={y0 - 1.5} width={bw} height={1.5} rx={0.75} fill="var(--line-strong)" opacity={dim ? 0.4 : 1} />
              )}
              <rect x={i * cw} y={0} width={cw} height={H} fill="transparent" onPointerEnter={() => setHover(i)} />
            </g>
          );
        })}
        <text x={0} y={y0 + 14} fill="var(--text-3)" fontSize={11} textAnchor="start">
          {fmtDayShort(days[0]!.key)}
        </text>
        <text x={W} y={y0 + 14} fill="var(--text-3)" fontSize={11} textAnchor="end">
          {fmtDayShort(days[n - 1]!.key)}
        </text>
        {max > 0 ? (
          <text x={0} y={9} fill="var(--text-3)" fontSize={11} textAnchor="start">
            {byCost ? fmtCost(max) : fmtTokens(max)}
          </text>
        ) : null}
      </svg>
    </section>
  );
}

function Breakdown({
  title,
  rows,
  total,
  metric,
  byCost,
  onPick,
}: {
  title: string;
  rows: UsageBucket[];
  total: number;
  metric: (b: UsageBucket) => number;
  byCost: boolean;
  onPick?: (b: UsageBucket) => void;
}) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <section className="breakdown">
      <h3 className="section-title">{title}</h3>
      <ul>
        {shown.map((b) => {
          const share = total > 0 ? Math.min(1, metric(b) / total) : 0;
          const inner = (
            <>
              <span className="row-main">
                <span className="row-label">{b.label}</span>
                <span className="row-value">
                  {byCost ? <span>{b.costUsd > 0 ? fmtCost(b.costUsd) : '–'}</span> : null}
                  <span className="muted">{fmtTokens(tokensOf(b))}</span>
                </span>
              </span>
              <span className="share" aria-hidden="true">
                <span style={{ width: `${Math.max(share > 0 ? 2 : 0, share * 100)}%` }} />
              </span>
            </>
          );
          return (
            <li key={b.key}>
              {onPick ? (
                <button className="row row-btn" onClick={() => onPick(b)} title="Im Arbeitsbereich zeigen">
                  {inner}
                </button>
              ) : (
                <div className="row">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN ? (
        <button className="btn ghost sm" onClick={() => setAll(!all)}>
          {all ? 'Weniger zeigen' : `Alle ${rows.length} zeigen`}
        </button>
      ) : null}
    </section>
  );
}
