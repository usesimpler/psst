import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { reasonDocsUrl } from '../core/status.js'
import type { HintEngine, HintState, HintStatus } from '../core/types.js'
import type { HintDevtoolsProps } from './index.js'

const STATUS_COLORS: Record<HintStatus, string> = {
  active: '#16a34a',
  queued: '#ca8a04',
  eligible: '#2563eb',
  pending: '#6b7280',
  snoozed: '#7c3aed',
  retired: '#6b7280',
  ineligible: '#9ca3af',
  dismissed: '#9ca3af',
  engaged: '#0891b2',
}

const OFFSETS: [string, number][] = [
  ['-1w', -604_800_000],
  ['-1d', -86_400_000],
  ['+1h', 3_600_000],
  ['+1d', 86_400_000],
  ['+1w', 604_800_000],
]

const css = {
  root: (pos: string): CSSProperties => ({
    position: 'fixed',
    zIndex: 2147483646,
    [pos.includes('bottom') ? 'bottom' : 'top']: 12,
    [pos.includes('right') ? 'right' : 'left']: 12,
    font: '12px/1.4 ui-sans-serif, system-ui, sans-serif',
    color: '#111827',
  }),
  toggle: {
    border: '1px solid #d1d5db',
    borderRadius: 999,
    background: '#111827',
    color: '#fff',
    padding: '6px 12px',
    cursor: 'pointer',
    font: 'inherit',
    fontWeight: 600,
  } as CSSProperties,
  panel: {
    width: 'min(640px, calc(100vw - 24px))',
    maxHeight: '60vh',
    display: 'flex',
    flexDirection: 'column',
    background: '#fff',
    border: '1px solid #d1d5db',
    borderRadius: 10,
    boxShadow: '0 10px 30px rgba(0,0,0,.15)',
    overflow: 'hidden',
    marginBottom: 8,
  } as CSSProperties,
  bar: { display: 'flex', gap: 6, alignItems: 'center', padding: 8, borderBottom: '1px solid #e5e7eb', flexWrap: 'wrap' } as CSSProperties,
  btn: { border: '1px solid #d1d5db', borderRadius: 6, background: '#f9fafb', padding: '2px 8px', cursor: 'pointer', font: 'inherit' } as CSSProperties,
  on: { background: '#111827', color: '#fff', borderColor: '#111827' } as CSSProperties,
  body: { overflow: 'auto', flex: 1 } as CSSProperties,
  row: { padding: '6px 8px', borderBottom: '1px solid #f3f4f6' } as CSSProperties,
  pill: (s: HintStatus): CSSProperties => ({
    display: 'inline-block',
    minWidth: 64,
    textAlign: 'center',
    borderRadius: 999,
    padding: '0 6px',
    color: '#fff',
    background: STATUS_COLORS[s],
    fontWeight: 600,
  }),
  muted: { color: '#6b7280' } as CSSProperties,
  code: { fontFamily: 'ui-monospace, monospace' } as CSSProperties,
}

function useDevtoolsVersion(engine: HintEngine<any, any>) {
  const [v, setV] = useState(0)
  useEffect(() => engine.devtools.subscribe(() => setV((x) => x + 1)), [engine])
  return v
}

function Highlight({ elements }: { elements: Element[] }) {
  const rects = elements.map((el) => el.getBoundingClientRect())
  return (
    <>
      {rects.map((r, i) => (
        <div
          key={i}
          style={{
            position: 'fixed',
            left: r.left - 3,
            top: r.top - 3,
            width: r.width + 6,
            height: r.height + 6,
            outline: '2px solid #f43f5e',
            borderRadius: 4,
            background: 'rgba(244,63,94,.08)',
            pointerEvents: 'none',
            zIndex: 2147483645,
          }}
        />
      ))}
    </>
  )
}

export default function Panel({ engine, initialOpen = false, position = 'bottom-right' }: HintDevtoolsProps) {
  const [open, setOpen] = useState(initialOpen)
  const [tab, setTab] = useState<'hints' | 'events' | 'warnings'>('hints')
  const [filter, setFilter] = useState<HintStatus | 'all'>('all')
  const [hovered, setHovered] = useState<string | null>(null)
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot)
  useDevtoolsVersion(engine)
  const dt = engine.devtools
  const overrides = dt.getOverrides()
  const warnings = dt.warnings()
  const states = Object.values(snapshot.hints) as HintState[]
  const counts = useMemo(() => {
    const c: Partial<Record<HintStatus, number>> = {}
    for (const s of states) c[s.status] = (c[s.status] ?? 0) + 1
    return c
  }, [states])
  const shown = filter === 'all' ? states : states.filter((s) => s.status === filter)
  const hoveredAnchors = hovered ? dt.explain(hovered).anchors : []

  return (
    <div style={css.root(position)} data-psst-devtools="">
      {hovered && <Highlight elements={hoveredAnchors} />}
      {open && (
        <div style={css.panel} role="dialog" aria-label="psst devtools">
          <div style={css.bar}>
            {(['hints', 'events', 'warnings'] as const).map((t) => (
              <button key={t} style={{ ...css.btn, ...(tab === t ? css.on : {}) }} onClick={() => setTab(t)}>
                {t}
                {t === 'warnings' && warnings.length ? ` (${warnings.length})` : ''}
              </button>
            ))}
            <span style={{ flex: 1 }} />
            <button
              style={{ ...css.btn, ...(overrides.sandbox ? css.on : {}) }}
              title="Ignore stored records and keep writes local"
              onClick={() => dt.sandbox(!overrides.sandbox)}
            >
              fresh user
            </button>
            <button style={{ ...css.btn, ...(overrides.off ? css.on : {}) }} onClick={() => dt.suppressAll(!overrides.off)}>
              all off
            </button>
            <button style={css.btn} onClick={() => setOpen(false)} aria-label="Close">
              ✕
            </button>
          </div>
          <div style={css.bar}>
            <span style={css.muted}>time</span>
            {OFFSETS.map(([label, ms]) => (
              <button key={label} style={css.btn} onClick={() => dt.setTimeOffset(overrides.timeOffsetMs + ms)}>
                {label}
              </button>
            ))}
            <button style={css.btn} onClick={() => dt.setTimeOffset(0)} disabled={!overrides.timeOffsetMs}>
              now
            </button>
            <span style={css.code}>
              {overrides.timeOffsetMs
                ? `${overrides.timeOffsetMs > 0 ? '+' : ''}${(overrides.timeOffsetMs / 86_400_000).toFixed(2)}d`
                : 'real time'}
            </span>
            {(overrides.forced.length > 0 || overrides.hidden.length > 0) && (
              <button style={css.btn} onClick={() => dt.unforce()}>
                clear overrides
              </button>
            )}
          </div>
          <div style={css.body}>
            {tab === 'hints' && (
              <>
                <div style={{ ...css.bar, borderBottom: '1px solid #f3f4f6' }}>
                  <button style={{ ...css.btn, ...(filter === 'all' ? css.on : {}) }} onClick={() => setFilter('all')}>
                    all ({states.length})
                  </button>
                  {(Object.keys(counts) as HintStatus[]).map((s) => (
                    <button key={s} style={{ ...css.btn, ...(filter === s ? css.on : {}) }} onClick={() => setFilter(s)}>
                      {s} ({counts[s]})
                    </button>
                  ))}
                </div>
                {shown.map((s) => {
                  const def = engine.definitions.find((d) => d.id === s.id)
                  const isForced = overrides.forced.includes(s.id)
                  const isHidden = overrides.hidden.includes(s.id)
                  const anchorCount = dt.explain(s.id).anchors.length
                  return (
                    <div
                      key={s.id}
                      style={{ ...css.row, background: hovered === s.id ? '#fff1f2' : undefined }}
                      onMouseEnter={() => setHovered(s.id)}
                      onMouseLeave={() => setHovered(null)}
                    >
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span style={css.pill(s.status)}>{s.status}</span>
                        <strong style={css.code}>{s.id}</strong>
                        <a href={reasonDocsUrl(s.reason.code)} target="_blank" rel="noreferrer" style={{ ...css.code, color: '#2563eb' }}>
                          {s.reason.code}
                        </a>
                        <span style={{ flex: 1 }} />
                        <button style={{ ...css.btn, ...(isForced ? css.on : {}) }} onClick={() => (isForced ? dt.unforce(s.id) : dt.force(s.id))}>
                          show
                        </button>
                        <button style={{ ...css.btn, ...(isHidden ? css.on : {}) }} onClick={() => (isHidden ? dt.unforce(s.id) : dt.hide(s.id))}>
                          hide
                        </button>
                      </div>
                      <div>{s.message}</div>
                      <div style={css.muted}>
                        {def?.description && <span>{def.description} · </span>}
                        {def?.owner && <span>owner: {def.owner} · </span>}
                        <span>priority {def?.priority ?? 0} · </span>
                        <span>{anchorCount ? `${anchorCount} anchor(s)` : 'no anchor mounted'}</span>
                      </div>
                    </div>
                  )
                })}
              </>
            )}
            {tab === 'events' &&
              [...dt.events()].reverse().map(({ at, event }, i) => (
                <div key={i} style={{ ...css.row, ...css.code }}>
                  <span style={css.muted}>{new Date(at).toISOString().slice(11, 23)} </span>
                  <strong>{event.type}</strong> {'hint' in event ? event.hint : ''}
                  {event.type === 'storage-error' && (
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', color: '#b91c1c' }}>
                      {String((event.error as Error)?.message ?? event.error)}
                      {event.issues ? '\n' + JSON.stringify(event.issues, null, 2) : ''}
                    </pre>
                  )}
                </div>
              ))}
            {tab === 'warnings' &&
              (warnings.length ? (
                warnings.map((w, i) => (
                  <div key={i} style={css.row}>
                    <a href={w.docsUrl} target="_blank" rel="noreferrer" style={{ ...css.code, color: '#b45309' }}>
                      {w.code}
                    </a>{' '}
                    {w.message}
                  </div>
                ))
              ) : (
                <div style={{ ...css.row, ...css.muted }}>No warnings.</div>
              ))}
          </div>
        </div>
      )}
      <div style={{ textAlign: position.includes('right') ? 'right' : 'left' }}>
        <button style={css.toggle} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          psst{counts.active ? ` · ${counts.active} active` : ''}
          {warnings.length ? ` · ⚠ ${warnings.length}` : ''}
        </button>
      </div>
    </div>
  )
}
