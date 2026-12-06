import { useState } from 'react'
import { Candidate, Rec, STAGES } from './api'
import { DocHeader } from './PrintDoc'

// ---------- shared helpers ----------
export const taka = (n: number) => '৳' + (+n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })
const today = () => new Date().toLocaleDateString('en-CA')
// 'YYYY-MM-DD' must be read as a local date: new Date('2026-12-05') is UTC midnight and shows a day early west of UTC.
const local = (iso: string) => new Date(iso + 'T00:00')
const addDays = (iso: string, d: number) => { const t = local(iso); t.setDate(t.getDate() + d); return t.toLocaleDateString('en-CA') }
const fmtDate = (iso: string) => iso ? local(iso.slice(0, 10)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + (+f(x) || 0), 0)
const pct = (a: number, b: number) => b ? Math.round(a / b * 100) : 0

export function downloadCSV(name: string, rows: (string | number)[][]) {
  const csv = rows.map(r => r.map(x => `"${String(x ?? '').replaceAll('"', '""')}"`).join(',')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = name; a.click()
}

// Payment status of a candidate's contract: paid = sum of receipts linked to the candidate.
export function payStatus(c: Candidate) {
  if (c.candidate_type !== 'Own' || !(c.contract_amount > 0)) return ''
  return c.paid_amount >= c.contract_amount ? 'Paid' : c.paid_amount > 0 ? 'Partial' : 'Unpaid'
}
const dueOf = (c: Candidate) => c.candidate_type === 'Own' ? Math.max(0, (+c.contract_amount || 0) - (+c.paid_amount || 0)) : 0

// Status colors are reserved for state and always shown with a text label.
const STATUS_COLOR: Record<string, string> = { Paid: '#16a34a', Partial: '#d97706', Unpaid: '#dc2626' }
// Two-category palette (validated: CVD ΔE 26.6, normal ΔE 35.2; orange needs its visible label).
const TYPE_COLOR = { Own: '#257de0', Agent: '#f47230' }

type Row = { label: string; value: number }
function countBy(keys: string[]): Row[] {
  const m: Record<string, number> = {}
  keys.forEach(k => { const key = k || 'Not set'; m[key] = (m[key] || 0) + 1 })
  return Object.entries(m).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
}
// Keep the biggest n-1 categories, fold the rest into "Other".
const topN = (rows: Row[], n = 6) => rows.length <= n ? rows : [...rows.slice(0, n - 1), { label: 'Other', value: sum(rows.slice(n - 1), r => r.value) }]

export function computeStats(cands: Candidate[], recs: Rec[], from = '', to = '') {
  const now = today()
  const inRange = (d: string) => !!d && (!from || d >= from) && (!to || d <= to)
  const own = cands.filter(c => c.candidate_type === 'Own')
  const receipts = recs.filter(r => r.module === 'receipt').map(r => ({ ...r, day: r.date || r.created_at }))
    .sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id)
  const periodReceipts = receipts.filter(r => inRange(r.day))
  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 5 + i); return d.toLocaleDateString('en-CA').slice(0, 7) })
  const pay = (['Paid', 'Partial', 'Unpaid'] as const).map(s => {
    const list = own.filter(c => payStatus(c) === s)
    return { label: s, count: list.length, amount: s === 'Paid' ? sum(list, c => c.paid_amount) : sum(list, dueOf) }
  })
  const methods: Record<string, number> = {}
  periodReceipts.forEach(r => { methods[r.method || 'Other'] = (methods[r.method || 'Other'] || 0) + (+r.amount || 0) })
  const contracted = sum(own, c => c.contract_amount), paidOwn = sum(own, c => c.paid_amount)
  return {
    total: cands.length, own: own.length, agent: cands.length - own.length,
    departed: cands.filter(c => c.stage === 'Departed').length,
    inProcess: cands.filter(c => c.stage !== 'Departed').length,
    registered: cands.filter(c => inRange(c.created_at)).length,
    byStage: STAGES.map(s => ({ label: s, value: cands.filter(c => c.stage === s).length })),
    byCountry: topN(countBy(cands.map(c => c.country))),
    byTrade: topN(countBy(cands.map(c => c.trade))),
    contracted, paidOwn, outstanding: sum(own, dueOf), collectionRate: pct(paidOwn, contracted),
    invoiced: sum(recs.filter(r => r.module === 'invoice'), r => r.amount),
    receivedAll: sum(receipts, r => r.amount),
    receipts, periodReceipts, receivedPeriod: sum(periodReceipts, r => r.amount),
    byMethod: Object.entries(methods).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
    pay,
    collections: months.map(k => ({ label: local(k + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }), value: sum(receipts.filter(r => r.day.startsWith(k)), r => r.amount) })),
    status: (['medical', 'police', 'visa', 'flight'] as const).map(m => ({ module: m, rows: countBy(recs.filter(r => r.module === m).map(r => r.status)) })),
    dues: own.filter(c => dueOf(c) > 0).sort((a, b) => dueOf(b) - dueOf(a)),
    passportAlerts: cands.filter(c => c.passport_expiry && c.passport_expiry <= addDays(now, 180) && c.stage !== 'Departed').sort((a, b) => a.passport_expiry.localeCompare(b.passport_expiry)),
    flightsSoon: recs.filter(r => r.module === 'flight' && r.date >= now && r.date <= addDays(now, 14)).sort((a, b) => a.date.localeCompare(b.date)),
  }
}

// ---------- chart pieces (plain HTML, no chart library) ----------
function Bars({ rows, format = (n: number) => n.toLocaleString('en-IN') }: { rows: Row[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map(r => r.value)), total = sum(rows, r => r.value)
  return <div className="bars">{rows.map(r => <div className="bar-row" key={r.label} title={`${r.label}: ${format(r.value)} (${pct(r.value, total)}%)`}>
    <span className="bar-label">{r.label}</span>
    <span className="bar-track"><span className="bar-fill" style={{ width: `${r.value / max * 100}%` }} /></span>
    <span className="bar-value">{format(r.value)}</span>
  </div>)}</div>
}

function StackBar({ parts }: { parts: { label: string; value: number; color: string; note?: string }[] }) {
  const total = sum(parts, p => p.value)
  return <>
    <div className="stack" role="img" aria-label={parts.map(p => `${p.label}: ${p.value}`).join(', ')}>
      {total ? parts.filter(p => p.value).map(p => <span key={p.label} style={{ flex: p.value, background: p.color }} title={`${p.label}: ${p.value} (${pct(p.value, total)}%)`} />) : <span style={{ flex: 1, background: '#eef2ff' }} />}
    </div>
    <ul className="legend">{parts.map(p => <li key={p.label}><i style={{ background: p.color }} aria-hidden />{p.label} <b>{p.value}</b> <span className="muted">({pct(p.value, total)}%){p.note ? ' · ' + p.note : ''}</span></li>)}</ul>
  </>
}

const Kpi = ({ label, value, sub }: { label: string; value: string | number; sub?: string }) =>
  <div className="kpi"><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>

function More({ n }: { n: number }) { return n > 0 ? <li className="muted">and {n} more…</li> : null }

// ---------- 360° dashboard ----------
const PERIODS: [string, string][] = [['month', 'This month'], ['30', 'Last 30 days'], ['year', 'This year'], ['all', 'All time']]

export function Dashboard360({ candidates, records, loaded, onOpen, onGo }: { candidates: Candidate[]; records: Rec[]; loaded: boolean; onOpen: (id: number) => void; onGo: (page: string) => void }) {
  const [period, setPeriod] = useState('month')
  const now = today()
  const from = period === 'month' ? now.slice(0, 8) + '01' : period === '30' ? addDays(now, -30) : period === 'year' ? now.slice(0, 4) + '-01-01' : ''
  const periodLabel = PERIODS.find(p => p[0] === period)![1].toLowerCase()
  const st = computeStats(candidates, records, from, now)
  const open = (id: number) => id && onOpen(id)

  return <>
    <div className="topbar"><div><h2>360° Review Dashboard</h2><span className="muted">Candidates, processing, money and alerts in one view</span></div>
      <div className="row no-print">
        <select aria-label="Period" style={{ width: 160 }} value={period} onChange={e => setPeriod(e.target.value)}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn light" onClick={() => onGo('reports')}>📈 Full report</button>
        <button className="btn" onClick={() => onGo('candidates')}>+ New Candidate</button>
      </div></div>
    {!loaded && <div className="panel muted">Loading…</div>}

    <div className="kpis">
      <Kpi label="Total candidates" value={st.total.toLocaleString('en-IN')} sub={`${st.own} my · ${st.agent} agent`} />
      <Kpi label="In process" value={st.inProcess.toLocaleString('en-IN')} sub={`${st.departed} departed`} />
      <Kpi label={`New · ${periodLabel}`} value={st.registered.toLocaleString('en-IN')} sub="registrations" />
      <Kpi label={`Collected · ${periodLabel}`} value={taka(st.receivedPeriod)} sub={`${st.periodReceipts.length} payments`} />
      <Kpi label="Outstanding" value={taka(st.outstanding)} sub={`${st.dues.length} my candidates owe`} />
      <Kpi label="Collection rate" value={`${st.collectionRate}%`} sub={`${taka(st.paidOwn)} of ${taka(st.contracted)}`} />
    </div>

    <div className="dash-grid">
      <section className="panel"><h3>Candidate pipeline</h3><Bars rows={st.byStage} /></section>

      <section className="panel">
        <h3>Contract payments · my candidates</h3>
        <StackBar parts={st.pay.map(p => ({ label: p.label, value: p.count, color: STATUS_COLOR[p.label], note: p.label === 'Paid' ? taka(p.amount) + ' collected' : taka(p.amount) + ' due' }))} />
        <h3 style={{ marginTop: 22 }}>Candidate mix</h3>
        <StackBar parts={[{ label: 'My candidates', value: st.own, color: TYPE_COLOR.Own }, { label: 'Agent candidates', value: st.agent, color: TYPE_COLOR.Agent }]} />
      </section>

      <section className="panel"><h3>Collections · last 6 months</h3><Bars rows={st.collections} format={taka} /></section>
      <section className="panel"><h3>Destinations</h3><Bars rows={st.byCountry} /></section>

      <section className="panel"><h3>Processing status</h3>
        <table className="mini"><tbody>{st.status.map(s => <tr key={s.module}><th>{{ medical: 'Medical', police: 'Police clearance', visa: 'Visa', flight: 'Flights' }[s.module]}</th>
          <td>{s.rows.length ? s.rows.map(r => <span key={r.label} className="chip">{r.label} <b>{r.value}</b></span>) : <span className="muted">No records</span>}</td></tr>)}</tbody></table>
      </section>

      <section className="panel"><h3>Needs attention</h3>
        <div className="alerts">
          <div><h4>Highest dues <span className="count">{st.dues.length}</span></h4>
            <ul>{st.dues.slice(0, 5).map(c => <li key={c.id}><button className="link" onClick={() => open(c.id)}>{c.full_name}</button><span>{taka(dueOf(c))}</span></li>)}<More n={st.dues.length - 5} />
              {!st.dues.length && <li className="muted">No outstanding dues 🎉</li>}</ul></div>
          <div><h4>Passport expiring ≤ 6 months <span className="count">{st.passportAlerts.length}</span></h4>
            <ul>{st.passportAlerts.slice(0, 5).map(c => <li key={c.id}><button className="link" onClick={() => open(c.id)}>{c.full_name}</button><span className={c.passport_expiry < now ? 'badge red' : 'badge amber'}>{c.passport_expiry < now ? 'Expired' : fmtDate(c.passport_expiry)}</span></li>)}<More n={st.passportAlerts.length - 5} />
              {!st.passportAlerts.length && <li className="muted">None</li>}</ul></div>
          <div><h4>Flights in next 14 days <span className="count">{st.flightsSoon.length}</span></h4>
            <ul>{st.flightsSoon.slice(0, 5).map(r => <li key={r.id}><button className="link" onClick={() => open(r.candidate_id)}>{r.candidate || r.title}</button><span>{fmtDate(r.date)}</span></li>)}<More n={st.flightsSoon.length - 5} />
              {!st.flightsSoon.length && <li className="muted">None</li>}</ul></div>
        </div>
      </section>

      <section className="panel wide"><h3>Recent payments</h3>
        <table><thead><tr><th>Date</th><th>Receipt</th><th>Candidate</th><th>Method</th><th>Posted by</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
          {st.receipts.slice(0, 6).map(r => <tr key={r.id}><td>{fmtDate(r.day)}</td><td>{r.title}</td><td><button className="link" onClick={() => open(r.candidate_id)}>{r.candidate || '—'}</button></td><td>{r.method || '—'}</td><td>{r.posted_by || '—'}</td><td style={{ textAlign: 'right' }}>{taka(r.amount)}</td></tr>)}
          {!st.receipts.length && <tr><td colSpan={6} className="muted">No payments yet.</td></tr>}
        </tbody></table>
      </section>
    </div>
  </>
}

// ---------- printable management report ----------
export function ManagementReport({ candidates, records, user }: { candidates: Candidate[]; records: Rec[]; user: { name?: string } | null }) {
  const now = today()
  const [from, setFrom] = useState(now.slice(0, 8) + '01')
  const [to, setTo] = useState(now)
  const st = computeStats(candidates, records, from, to)
  const lastMonthEnd = (() => { const d = new Date(); d.setDate(0); return d.toLocaleDateString('en-CA') })()
  const quick: [string, string, string][] = [['This month', now.slice(0, 8) + '01', now], ['Last month', lastMonthEnd.slice(0, 8) + '01', lastMonthEnd], ['This year', now.slice(0, 4) + '-01-01', now]]
  const share = (n: number) => `${pct(n, st.total)}%`
  const DUE_ROWS = 20

  function exportCSV() {
    downloadCSV(`management-report-${from}-to-${to}.csv`, [
      ['Management Report', `${from} to ${to}`], [],
      ['Summary'], ['Total candidates', st.total], ['My candidates', st.own], ['Agent candidates', st.agent], ['In process', st.inProcess], ['Departed', st.departed],
      ['New registrations (period)', st.registered], ['Collected (period)', st.receivedPeriod], ['Contracted (my)', st.contracted], ['Paid (my)', st.paidOwn], ['Outstanding', st.outstanding], ['Collection rate %', st.collectionRate], [],
      ['Pipeline stage', 'Candidates'], ...st.byStage.map(r => [r.label, r.value]), [],
      ['Collections in period'], ['Date', 'Receipt', 'Candidate', 'Method', 'Amount'], ...st.periodReceipts.map(r => [r.day, r.title, r.candidate, r.method || '', r.amount]), [],
      ['Outstanding dues'], ['Candidate', 'Passport', 'Contracted', 'Paid', 'Due'], ...st.dues.map(c => [c.full_name, c.passport_no, c.contract_amount, c.paid_amount, dueOf(c)]),
    ])
  }

  return <>
    <div className="panel no-print report-toolbar">
      <div className="row">
        <label className="inline">From<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
        {quick.map(([l, f, t]) => <button key={l} className={'btn small ' + (from === f && to === t ? '' : 'light')} onClick={() => { setFrom(f); setTo(t) }}>{l}</button>)}
        <span className="grow" />
        <button className="btn light" onClick={exportCSV}>Export Excel (CSV)</button>
        <button className="btn" onClick={() => window.print()}>🖨 Print / Save PDF</button>
      </div>
      <span className="muted">Pipeline, dues and alerts are as of today; registrations and collections follow the selected period. Agency details and logo are set in Settings.</span>
    </div>

    <article className="paper report">
      <DocHeader title="MANAGEMENT REPORT" meta={[['Period', `${fmtDate(from)} – ${fmtDate(to)}`], ['Generated', fmtDate(now)], ['Prepared by', user?.name || '—']]} />

      <section className="rep-sec">
        <h2 className="rep-h"><span>1</span>Executive Summary</h2>
        <div className="rep-kpis">
          <div><small>Total candidates</small><b>{st.total.toLocaleString('en-IN')}</b><em>{st.own} my · {st.agent} agent</em></div>
          <div><small>In process</small><b>{st.inProcess.toLocaleString('en-IN')}</b><em>{st.departed} departed</em></div>
          <div><small>New registrations</small><b>{st.registered.toLocaleString('en-IN')}</b><em>in period</em></div>
          <div><small>Collected</small><b>{taka(st.receivedPeriod)}</b><em>{st.periodReceipts.length} payments in period</em></div>
          <div><small>Contracted (my)</small><b>{taka(st.contracted)}</b><em>{st.own} candidates</em></div>
          <div><small>Paid to date</small><b>{taka(st.paidOwn)}</b><em>{st.collectionRate}% collection rate</em></div>
          <div><small>Outstanding</small><b>{taka(st.outstanding)}</b><em>{st.dues.length} candidates owe</em></div>
          <div><small>Alerts</small><b>{st.passportAlerts.length + st.flightsSoon.length}</b><em>{st.passportAlerts.length} passports · {st.flightsSoon.length} flights</em></div>
        </div>
        <p className="rep-note">During the period, <b>{st.registered}</b> candidate{st.registered === 1 ? ' was' : 's were'} registered and <b>{taka(st.receivedPeriod)}</b> was collected from <b>{st.periodReceipts.length}</b> payment{st.periodReceipts.length === 1 ? '' : 's'}.
          Outstanding dues from my candidates stand at <b>{taka(st.outstanding)}</b> across <b>{st.dues.length}</b> candidate{st.dues.length === 1 ? '' : 's'}, with an overall collection rate of <b>{st.collectionRate}%</b>.</p>
      </section>

      <section className="rep-sec">
        <h2 className="rep-h"><span>2</span>Candidate Pipeline</h2>
        <table className="doc-items"><thead><tr><th>Stage</th><th className="num" style={{ width: 90 }}>Candidates</th><th className="num" style={{ width: 70 }}>Share</th><th style={{ width: '38%' }}>Distribution</th></tr></thead><tbody>
          {st.byStage.map(r => <tr key={r.label}><td>{r.label}</td><td className="num">{r.value}</td><td className="num">{share(r.value)}</td><td><span className="rep-bar"><span style={{ width: share(r.value) }} /></span></td></tr>)}
          <tr className="total"><td>Total</td><td className="num">{st.total}</td><td className="num">100%</td><td /></tr>
        </tbody></table>
      </section>

      <section className="rep-sec rep-cols">
        <div><h2 className="rep-h"><span>3</span>By Destination</h2>
          <table className="doc-items compact"><thead><tr><th>Country</th><th className="num">Candidates</th><th className="num">Share</th></tr></thead>
            <tbody>{st.byCountry.map(r => <tr key={r.label}><td>{r.label}</td><td className="num">{r.value}</td><td className="num">{share(r.value)}</td></tr>)}</tbody></table></div>
        <div><h2 className="rep-h"><span>4</span>By Trade</h2>
          <table className="doc-items compact"><thead><tr><th>Trade</th><th className="num">Candidates</th><th className="num">Share</th></tr></thead>
            <tbody>{st.byTrade.map(r => <tr key={r.label}><td>{r.label}</td><td className="num">{r.value}</td><td className="num">{share(r.value)}</td></tr>)}</tbody></table></div>
      </section>

      <section className="rep-sec">
        <h2 className="rep-h"><span>5</span>Financial Summary</h2>
        <div className="rep-cols">
          <table className="doc-totals rep-fin"><tbody>
            <tr><th>Contracted (my candidates)</th><td>{taka(st.contracted)}</td></tr>
            <tr><th>Invoiced (all invoices)</th><td>{taka(st.invoiced)}</td></tr>
            <tr><th>Received (all time)</th><td>{taka(st.receivedAll)}</td></tr>
            <tr><th>Received in period</th><td>{taka(st.receivedPeriod)}</td></tr>
            <tr className="grand"><th>Outstanding</th><td>{taka(st.outstanding)}</td></tr>
          </tbody></table>
          <table className="doc-items compact"><thead><tr><th>Status</th><th className="num">Candidates</th><th className="num" style={{ width: '45%' }}>Amount</th></tr></thead><tbody>
            {st.pay.map(p => <tr key={p.label}><td><i className="dot" style={{ background: STATUS_COLOR[p.label] }} aria-hidden />{p.label}</td><td className="num">{p.count}</td><td className="num">{taka(p.amount)} <span className="doc-small">{p.label === 'Paid' ? 'collected' : 'due'}</span></td></tr>)}
          </tbody></table>
        </div>
      </section>

      <section className="rep-sec">
        <h2 className="rep-h"><span>6</span>Collections in Period</h2>
        {st.periodReceipts.length ? <table className="doc-items"><thead><tr><th>Date</th><th>Receipt No</th><th>Candidate</th><th>Method</th><th className="num">Amount</th></tr></thead><tbody>
          {st.periodReceipts.map(r => <tr key={r.id}><td>{fmtDate(r.day)}</td><td>{r.title}</td><td>{r.candidate || '—'}</td><td>{r.method || '—'}</td><td className="num">{taka(r.amount)}</td></tr>)}
          <tr className="total"><td colSpan={4}>Total collected{st.byMethod.length > 1 ? ' — ' + st.byMethod.map(m => `${m.label} ${taka(m.value)}`).join(' · ') : ''}</td><td className="num">{taka(st.receivedPeriod)}</td></tr>
        </tbody></table> : <p className="rep-empty">No payments were recorded in this period.</p>}
      </section>

      <section className="rep-sec">
        <h2 className="rep-h"><span>7</span>Outstanding Dues</h2>
        {st.dues.length ? <table className="doc-items"><thead><tr><th>Candidate</th><th>Passport</th><th className="num">Contracted</th><th className="num">Paid</th><th className="num">Due</th></tr></thead><tbody>
          {st.dues.slice(0, DUE_ROWS).map(c => <tr key={c.id}><td>{c.full_name}</td><td>{c.passport_no}</td><td className="num">{taka(c.contract_amount)}</td><td className="num">{taka(c.paid_amount)}</td><td className="num"><b>{taka(dueOf(c))}</b></td></tr>)}
          <tr className="total"><td colSpan={4}>Total outstanding ({st.dues.length} candidates{st.dues.length > DUE_ROWS ? `, top ${DUE_ROWS} shown — full list in the CSV export` : ''})</td><td className="num">{taka(st.outstanding)}</td></tr>
        </tbody></table> : <p className="rep-empty">No outstanding dues.</p>}
      </section>

      <section className="rep-sec rep-cols">
        <div><h2 className="rep-h"><span>8</span>Passports Expiring ≤ 6 Months</h2>
          {st.passportAlerts.length ? <table className="doc-items compact"><thead><tr><th>Candidate</th><th>Passport</th><th>Expiry</th></tr></thead>
            <tbody>{st.passportAlerts.slice(0, 15).map(c => <tr key={c.id}><td>{c.full_name}</td><td>{c.passport_no}</td><td>{c.passport_expiry < now ? <b>Expired</b> : fmtDate(c.passport_expiry)}</td></tr>)}</tbody></table>
            : <p className="rep-empty">None.</p>}</div>
        <div><h2 className="rep-h"><span>9</span>Flights in Next 14 Days</h2>
          {st.flightsSoon.length ? <table className="doc-items compact"><thead><tr><th>Candidate</th><th>Flight</th><th>Date</th></tr></thead>
            <tbody>{st.flightsSoon.slice(0, 15).map(r => <tr key={r.id}><td>{r.candidate}</td><td>{r.title}</td><td>{fmtDate(r.date)}</td></tr>)}</tbody></table>
            : <p className="rep-empty">None.</p>}</div>
      </section>

      <div className="rep-end">
      <footer className="doc-sign rep-sign">
        <div><span />Prepared by{user?.name ? ` — ${user.name}` : ''}</div>
        <div><span />Reviewed by</div>
        <div><span />Approved by</div>
      </footer>
      <div className="doc-foot">Confidential — for internal management review · Generated {fmtDate(now)}</div>
      </div>
    </article>
  </>
}
