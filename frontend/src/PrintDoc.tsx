import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Candidate, Company, COMPANY_DEFAULT, Rec, fileUrl, getCompany } from './api'

export type DocSpec =
  | { kind: 'invoice'; invoice: Rec; candidate?: Candidate; receipts: Rec[] }
  | { kind: 'estimate'; candidate: Candidate }

const money = (n: number) => (+n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const addDays = (iso: string, d: number) => { const t = new Date(iso + 'T00:00'); t.setDate(t.getDate() + d); return t.toLocaleDateString('en-CA') }

// Amount in words, Bangladeshi system (lakh / crore): 150000 → "Taka One Lakh Fifty Thousand Only"
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const two = (n: number) => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '')
const three = (n: number) => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + (n % 100 ? two(n % 100) : '')
function intWords(n: number): string {
  if (n >= 1e7) return (intWords(Math.floor(n / 1e7)) + ' Crore ' + intWords(n % 1e7)).trim()
  if (n >= 1e5) return (two(Math.floor(n / 1e5)) + ' Lakh ' + intWords(n % 1e5)).trim()
  if (n >= 1e3) return (two(Math.floor(n / 1e3)) + ' Thousand ' + intWords(n % 1e3)).trim()
  return three(n)
}
export function takaInWords(amount: number) {
  const total = Math.round(Math.abs(+amount || 0) * 100), taka = Math.floor(total / 100), paisa = total % 100
  return 'Taka ' + (intWords(taka) || 'Zero') + (paisa ? ' and ' + two(paisa) + ' Paisa' : '') + ' Only'
}

// Letterhead shared by invoices, estimates and reports. Agency details and logo come from Settings.
export function DocHeader({ title, meta }: { title: string; meta: [string, string][] }) {
  const [co, setCo] = useState<Company>(COMPANY_DEFAULT)
  const [logo, setLogo] = useState('')
  useEffect(() => {
    let url = '', live = true
    getCompany().then(c => {
      if (!live) return
      setCo(c)
      if (c.logo_url) fileUrl(c.logo_url).then(u => { url = u; if (live) setLogo(u) }).catch(() => {})
    })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [])
  return <>
    <header className="doc-head">
      <div className="doc-brand">
        {logo ? <img className="doc-logo-img" src={logo} alt={co.name + ' logo'} /> : <div className="doc-logo" aria-hidden>{co.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('')}</div>}
        <div>
          <div className="doc-co">{co.name}</div>
          {co.tagline && <div className="doc-small">{co.tagline}</div>}
          {co.license && <div className="doc-small">{co.license}</div>}
        </div>
      </div>
      <div className="doc-title">
        <h1>{title}</h1>
        <table className="doc-meta"><tbody>{meta.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      </div>
    </header>
    <div className="doc-contact">{[co.address, co.phone, co.email].filter(Boolean).join(' · ')}</div>
  </>
}

export function PrintDoc({ spec, onClose }: { spec: DocSpec; onClose: () => void }) {
  const c = spec.candidate
  const today = new Date().toLocaleDateString('en-CA')
  const job = [c?.trade, c?.country].filter(Boolean).join(', ')
  const [lines, setLines] = useState(() => spec.kind === 'estimate'
    ? [{ desc: 'Overseas employment processing package' + (job ? ` — ${job}` : ''), amount: spec.candidate.contract_amount || 0 }]
    : [])

  let title: string, number: string, meta: [string, string][], items: { desc: string; amount: number }[], total: number
  let paid = 0, stamp = ''
  if (spec.kind === 'invoice') {
    const inv = spec.invoice
    title = 'INVOICE'; number = inv.title
    paid = spec.receipts.reduce((a, r) => a + (+r.amount || 0), 0)
    total = +inv.amount || 0
    stamp = total > 0 && paid >= total ? 'PAID' : paid > 0 ? 'PARTIALLY PAID' : 'UNPAID'
    meta = [['Invoice No', inv.title], ['Invoice Date', inv.created_at || today], ['Due Date', inv.date || '—']]
    items = [{ desc: inv.notes || (inv.title.startsWith('CON-') ? 'Contracted overseas employment package' : 'Recruitment & processing service') + (job ? ` — ${job}` : ''), amount: total }]
  } else {
    title = 'ESTIMATE'; number = `EST-${c!.id}-${today.replaceAll('-', '')}`
    meta = [['Estimate No', number], ['Date', today], ['Valid Until', addDays(today, 30)]]
    items = lines
    total = lines.reduce((a, l) => a + (+l.amount || 0), 0)
  }
  const balance = total - paid

  return createPortal(<div className="doc-overlay" role="dialog" aria-label={title}>
    <div className="doc-toolbar no-print">
      <b>{title === 'INVOICE' ? 'Invoice' : 'Estimate'} {number}</b>
      <span className="muted">{spec.kind === 'estimate' ? 'Click the line items to edit them before printing. ' : ''}Agency details and logo are set in Settings.</span>
      <span className="grow" />
      <button className="btn" onClick={() => window.print()}>🖨 Print / Save PDF</button>
      <button className="btn light" onClick={onClose}>Close</button>
    </div>

    <div className="paper">
      <DocHeader title={title} meta={meta} />

      <section className="doc-parties">
        <div>
          <div className="doc-label">{spec.kind === 'invoice' ? 'Bill To' : 'Prepared For'}</div>
          {c ? <>
            <div className="doc-strong">{c.full_name}</div>
            <div>Passport: {c.passport_no}</div>
            {c.phone && <div>Phone: {c.phone}</div>}
            {(c.address || c.district) && <div>{[c.address, c.district].filter(Boolean).join(', ')}</div>}
          </> : <div className="doc-strong">{spec.kind === 'invoice' ? spec.invoice.candidate || '—' : '—'}</div>}
        </div>
        {c && <div>
          <div className="doc-label">Placement</div>
          <div>Destination: {c.country || '—'}</div>
          <div>Trade / Position: {c.trade || '—'}</div>
          {c.agent && c.candidate_type === 'Agent' && <div>Agent: {c.agent}</div>}
        </div>}
        {stamp && <div className={'doc-stamp ' + (stamp === 'PAID' ? 'paid' : stamp === 'UNPAID' ? 'unpaid' : 'partial')}>{stamp}</div>}
      </section>

      <table className="doc-items">
        <thead><tr><th style={{ width: 40 }}>#</th><th>Description</th><th className="num" style={{ width: 160 }}>Amount (BDT)</th>{spec.kind === 'estimate' && <th className="no-print" style={{ width: 36 }} />}</tr></thead>
        <tbody>
          {items.map((l, i) => <tr key={i}><td>{i + 1}</td>
            {spec.kind === 'estimate' ? <>
              <td><span className="print-only">{l.desc}</span><input className="cell-input screen-only" aria-label="Description" value={l.desc} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, desc: e.target.value } : x))} /></td>
              <td className="num"><span className="print-only">{money(l.amount)}</span><input className="cell-input num screen-only" aria-label="Amount" type="number" min={0} step="any" value={l.amount || ''} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, amount: +e.target.value } : x))} /></td>
              <td className="no-print"><button className="btn danger small" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></td>
            </> : <><td>{l.desc}</td><td className="num">{money(l.amount)}</td></>}
          </tr>)}
        </tbody>
      </table>
      {spec.kind === 'estimate' && <button className="btn light small no-print" style={{ marginTop: 8, alignSelf: 'flex-start' }} onClick={() => setLines([...lines, { desc: '', amount: 0 }])}>+ Add line (visa, medical, air ticket…)</button>}

      <section className="doc-totals-wrap">
        <div className="doc-words"><div className="doc-label">Amount in words</div>{takaInWords(total)}</div>
        <table className="doc-totals"><tbody>
          <tr><th>Subtotal</th><td>{money(total)}</td></tr>
          {spec.kind === 'invoice' && <tr><th>Paid</th><td>− {money(paid)}</td></tr>}
          <tr className="grand"><th>{spec.kind === 'invoice' ? 'Balance Due' : 'Total Estimate'}</th><td>৳ {money(spec.kind === 'invoice' ? balance : total)}</td></tr>
        </tbody></table>
      </section>

      {spec.kind === 'invoice' && spec.receipts.length > 0 && <section>
        <div className="doc-label" style={{ marginTop: 18 }}>Payment History</div>
        <table className="doc-items compact"><thead><tr><th>Receipt No</th><th>Date</th><th>Method</th><th className="num">Amount (BDT)</th></tr></thead>
          <tbody>{[...spec.receipts].sort((a, b) => a.id - b.id).map(r => <tr key={r.id}><td>{r.title}</td><td>{r.date || r.created_at}</td><td>{r.method || '—'}</td><td className="num">{money(r.amount)}</td></tr>)}</tbody></table>
      </section>}

      <section className="doc-notes">
        <div className="doc-label">Terms & Notes</div>
        <div contentEditable suppressContentEditableWarning>{spec.kind === 'invoice'
          ? 'Please quote the invoice number with every payment. Payments are accepted in cash, bank transfer or mobile banking against an official money receipt.'
          : 'This estimate is valid for 30 days. All amounts are in Bangladeshi Taka (BDT). Government, embassy and airline charges are subject to change and will be billed at actual cost.'}</div>
      </section>

      <footer className="doc-sign">
        <div><span />{spec.kind === 'invoice' ? 'Received by (Candidate)' : 'Accepted by (Candidate)'}</div>
        <div><span />Authorized Signature</div>
      </footer>
      <div className="doc-foot">Thank you for your business. · Generated {today}</div>
    </div>
  </div>, document.body)
}
