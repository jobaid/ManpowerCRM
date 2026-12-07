import { Fragment, useEffect, useRef, useState } from 'react'
import { PrintDoc, DocSpec } from './PrintDoc'
import { SettingsPage } from './Settings'
import { Dashboard360, ManagementReport, downloadCSV, payStatus, taka } from './Insights'
import { api, can, Candidate, Doc, Perm, Profile, Rec, SearchHit, STAGES, SERVER_DOWN, SUPER_ADMIN, User, setToken, errMsg, fileUrl, uploadDoc } from './api'

const emptyCand: Partial<Candidate> = { full_name: '', passport_no: '', passport_expiry: '', nid: '', dob: '', phone: '', address: '', district: '', country: '', trade: '', agent: '', photo_url: '', stage: 'Registered', grade_score: 0, grade_result: 'Pending', remarks: '', candidate_type: 'Own', contract_amount: 0 }
const emptyRec: Partial<Rec> = { title: '', candidate: '', candidate_id: 0, invoice_id: 0, status: '', date: '', amount: 0, notes: '' }

const MODULES: { key: string; label: string; statuses: string[] }[] = [
  { key: 'delegate', label: 'Delegate Approval', statuses: ['Pending', 'Approved', 'Rejected'] },
  { key: 'medical', label: 'Medical Assessment', statuses: ['Pending', 'Fit', 'Unfit', 'Re-test'] },
  { key: 'police', label: 'Police Clearance', statuses: ['Applied', 'Received', 'Expired'] },
  { key: 'okala', label: 'Okala Management', statuses: ['Pending', 'Stamped', 'Follow-up'] },
  { key: 'visa', label: 'Visa Section', statuses: ['Applied', 'Approved', 'Rejected', 'Delivered'] },
  { key: 'manpower', label: 'Manpower Assessment', statuses: ['Pending', 'Cleared', 'On Hold'] },
  { key: 'flight', label: 'Flight Management', statuses: ['Booked', 'Confirmed', 'Departed', 'Cancelled'] },
  { key: 'staff', label: 'HRM — Staff', statuses: ['Active', 'On Leave', 'Inactive'] },
  { key: 'invoice', label: 'Payment / Invoices', statuses: ['Unpaid', 'Partial', 'Paid'] },
  { key: 'receipt', label: 'Receipts', statuses: ['Received'] },
  { key: 'contra', label: 'Contra Vouchers', statuses: ['Pending', 'Approved'] },
  { key: 'ledger', label: 'Ledger Entries', statuses: ['Posted'] },
]
// Modules whose records must belong to a candidate (backend rejects them without candidate_id).
const LINKED = ['medical', 'police', 'okala', 'visa', 'flight', 'invoice', 'receipt']
const CAND_MODULES = [...LINKED, 'delegate', 'manpower']
// Profile tabs: [tab key / module, label, profile JSON key]
const TABS: [string, string, keyof Profile | ''][] = [['overview', 'Overview', ''], ['medical', 'Medical', 'medical'], ['police', 'Police Clearance', 'police_clearances'], ['okala', 'Okala', 'okala'], ['visa', 'Visa', 'visas'], ['flight', 'Flights', 'flights'], ['invoice', 'Invoices', 'invoices'], ['receipt', 'Receipts', 'receipts'], ['documents', 'Documents', 'documents']]

function badge(status: string) {
  if (['Fit', 'Approved', 'Paid', 'Received', 'Cleared', 'Delivered', 'Departed', 'Active', 'Selected'].includes(status)) return 'badge green'
  if (['Unfit', 'Rejected', 'Expired', 'Cancelled', 'Unpaid'].includes(status)) return 'badge red'
  if (['Pending', 'Partial', 'Applied', 'On Hold', 'Follow-up'].includes(status)) return 'badge amber'
  return 'badge'
}
const NAV_GROUPS: Record<string, string> = { delegate: 'Processing', staff: 'Internal', invoice: 'Finance', reports: 'System' }
function PaymentSummary({ rows }: { rows: Candidate[] }) {
  const own = rows.filter(c => c.candidate_type === 'Own')
  const contracted = own.reduce((a, c) => a + (+c.contract_amount || 0), 0)
  const paid = own.reduce((a, c) => a + (+c.paid_amount || 0), 0)
  const n = (s: string) => own.filter(c => payStatus(c) === s).length
  return <div className="cards">
    <div className="card">My candidates<b>{own.length}</b></div>
    <div className="card">Contracted<b>{taka(contracted)}</b></div>
    <div className="card">Paid<b>{taka(paid)}</b></div>
    <div className="card">Due<b>{taka(contracted - paid)}</b></div>
    <div className="card">Fully paid / Partial / Unpaid<b>{n('Paid')} / {n('Partial')} / {n('Unpaid')}</b></div>
  </div>
}
const NAV: [string, string][] = [['dashboard', '📊 360° Dashboard'], ['candidates', '🧑 Candidates'], ['grading', '⭐ Selection Grading'], ['delegate', '🤝 Delegate Approval'], ['medical', '🏥 Medical'], ['police', '🛂 Police Clearance'], ['okala', '📜 Okala'], ['visa', '🛫 Visa Section'], ['manpower', '✅ Manpower Assessment'], ['flight', '✈️ Flights'], ['staff', '👥 HRM — Staff'], ['invoice', '🧾 Payment / Invoices'], ['receipt', '💵 Receipts'], ['contra', '🔁 Contra'], ['ledger', '📒 Accounts Ledger'], ['reports', '📈 Reports'], ['users', '🔐 Users & Roles'], ['settings', '⚙️ Settings']]
// Pages this user may open: Settings (own account) for everyone, Users & Roles for the Super Admin, the rest by permission.
const navFor = (u: User) => NAV.filter(([k]) => k === 'settings' || (k === 'users' ? u.role === SUPER_ADMIN : can(u, k)))
const profileIdFromUrl = () => +(location.pathname.match(/^\/candidates\/(\d+)/)?.[1] || 0)

export default function App() {
  const [user, setUser] = useState<User | null>(() => { try { return JSON.parse(localStorage.getItem('user') || 'null') } catch { return null } })
  const [page, setPage] = useState(() => profileIdFromUrl() ? 'profile' : 'dashboard')
  const [profileId, setProfileId] = useState(profileIdFromUrl)
  const [loadErr, setLoadErr] = useState('')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [records, setRecords] = useState<Rec[]>([])
  const [search, setSearch] = useState('')
  const [phoneFilter, setPhoneFilter] = useState('')
  const [dobFilter, setDobFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState<'' | 'Own' | 'Agent'>('')
  const [form, setForm] = useState<Partial<Candidate>>(emptyCand)
  const [photo, setPhoto] = useState<File | null>(null)
  const [candErr, setCandErr] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [recForm, setRecForm] = useState<Partial<Rec>>(emptyRec)
  const [recErr, setRecErr] = useState('')
  const [filesFor, setFilesFor] = useState<number | null>(null)
  const [doc, setDoc] = useState<DocSpec | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [recLimit, setRecLimit] = useState(PAGE)

  async function loadAll() {
    try {
      const [c, recs] = await Promise.all([api.candidates(), api.records(MODULES.map(m => m.key).join(','))])
      setCandidates(c); setRecords(recs); setLoadErr('')
    } catch (e) { setLoadErr(errMsg(e)) }
    setLoaded(true)
  }
  useEffect(() => { if (user) loadAll() }, [user?.id])
  // Refresh role and access from the server: the administrator may have changed them since login.
  useEffect(() => { if (user) api.me().then(u => { localStorage.setItem('user', JSON.stringify(u)); setUser(u) }).catch(() => {}) }, [user?.id])
  // A page this user may not open (e.g. access just removed) falls back to the first one allowed.
  useEffect(() => { if (user && page !== 'profile' && !navFor(user).some(([k]) => k === page)) setPage(navFor(user)[0][0]) }, [user, page])
  useEffect(() => {
    const onPop = () => { const id = profileIdFromUrl(); setProfileId(id); setPage(id ? 'profile' : 'dashboard') }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  if (!user) return <Login onLogin={(u) => setUser(u)} />

  function go(p: string) { setPage(p); setRecLimit(PAGE); setRecErr(''); setRecForm(emptyRec); setFilesFor(null); if (location.pathname !== '/') history.pushState(null, '', '/') }
  function openProfile(id: number) { setProfileId(id); setPage('profile'); history.pushState(null, '', `/candidates/${id}`); window.scrollTo({ top: 0 }) }

  const module = MODULES.find(m => m.key === page)
  const pageRecords = records.filter(r => r.module === page)
  const invoices = records.filter(r => r.module === 'invoice')
  const filteredCandidates = candidates.filter(c => (c.full_name + c.passport_no + c.phone + c.country).toLowerCase().includes(search.toLowerCase())
    && (c.phone || '').includes(phoneFilter.trim()) && (!dobFilter || c.dob === dobFilter) && (!typeFilter || c.candidate_type === typeFilter))

  async function saveCandidate(e: React.FormEvent) {
    e.preventDefault(); setCandErr('')
    try {
      const saved: Candidate = editing ? await api.updateCandidate(editing, form) : await api.createCandidate(form)
      setCandidates(editing ? candidates.map(c => c.id === editing ? saved : c) : [saved, ...candidates])
      if (photo) await uploadDoc(`/api/candidates/${saved.id}/documents`, photo, { module: 'general', doc_type: 'photo' }, () => {}).catch(err => setCandErr('Saved, but photo upload failed: ' + errMsg(err)))
    } catch (err) { setCandErr(errMsg(err)); return }
    setForm(emptyCand); setPhoto(null); setEditing(null)
  }
  async function advance(id: number) {
    try { const u = await api.advance(id); setCandidates(candidates.map(c => c.id === id ? u : c)) }
    catch (e) { alert(errMsg(e)) }
  }
  async function saveRecord(e: React.FormEvent) {
    e.preventDefault(); setRecErr('')
    const payload = { ...recForm, module: page, status: recForm.status || module!.statuses[0], ...(page === 'receipt' ? { method: recForm.method || 'Cash' } : {}) }
    try { const n = await api.createRecord(payload); setRecords([n, ...records]) }
    catch (err) { setRecErr(errMsg(err)); return }
    setRecForm(emptyRec)
  }

  const nav = navFor(user)
  const canEdit = can(user, page, 'edit')

  return (
    <div className="layout">
      <aside className="sidebar">
        <h1>Manpower ERP</h1><p>Recruitment Management</p>
        <div className="nav">
          {nav.map(([k, label]) => (
            <div key={k}>
              {NAV_GROUPS[k] && <div className="group">{NAV_GROUPS[k]}</div>}
              <button className={page === k ? 'active' : ''} onClick={() => go(k)}>{label}</button>
            </div>
          ))}
        </div>
        <div className="nav" style={{ marginTop: 18 }}><button onClick={() => { localStorage.clear(); setUser(null) }}>🚪 Logout ({user.name})</button></div>
      </aside>

      <main className="main">
        {can(user, 'candidates') && <GlobalSearch onOpen={openProfile} />}
        {loadErr && <div className="error" role="alert" style={{ marginBottom: 16 }}>{loadErr} <button className="btn light small" onClick={loadAll}>Try again</button></div>}

        {page === 'profile' && <ProfilePage user={user} id={profileId} onBack={() => go('candidates')} onChanged={loadAll} onPrint={setDoc} />}
        {doc && <PrintDoc spec={doc} onClose={() => setDoc(null)} />}

        {page === 'dashboard' && <Dashboard360 candidates={candidates} records={records} loaded={loaded} onOpen={openProfile} onGo={go} />}

        {(page === 'candidates' || page === 'grading') && <>
          <div className="topbar"><div><h2>{page === 'grading' ? 'Selection Grading (Primary)' : 'Candidate Registration'}</h2><span className="muted">Click a name to open the full candidate profile</span></div>
            <button className="btn light no-print" onClick={() => downloadCSV('candidates.csv', [['Type', 'Name', 'Passport', 'Phone', 'Country', 'Trade', 'Stage', 'Score', 'Result', 'Contracted', 'Paid', 'Due', 'Payment'], ...filteredCandidates.map(c => [c.candidate_type === 'Own' ? 'My candidate' : 'Agent candidate', c.full_name, c.passport_no, c.phone, c.country, c.trade, c.stage, String(c.grade_score), c.grade_result, String(c.contract_amount), String(c.paid_amount), String(c.contract_amount - c.paid_amount), payStatus(c)])])}>Export Excel (CSV)</button></div>
          <div className="tabs no-print" role="tablist">{([['', 'All candidates'], ['Own', 'My candidates'], ['Agent', 'Agent candidates']] as const).map(([k, label]) =>
            <button key={k} role="tab" aria-selected={typeFilter === k} className={typeFilter === k ? 'active' : ''} onClick={() => setTypeFilter(k)}>{label}<span className="count">{k ? candidates.filter(c => c.candidate_type === k).length : candidates.length}</span></button>)}</div>
          {typeFilter !== 'Agent' && <PaymentSummary rows={filteredCandidates} />}
          <div className="panel no-print"><div className="row">
            <input className="grow" aria-label="Search" placeholder="Search name, passport, phone, country…" value={search} onChange={e => setSearch(e.target.value)} />
            <input style={{ width: 170 }} aria-label="Phone" placeholder="Phone" inputMode="tel" value={phoneFilter} onChange={e => setPhoneFilter(e.target.value)} />
            <input style={{ width: 170 }} aria-label="Date of birth" title="Date of birth" type="date" value={dobFilter} onChange={e => setDobFilter(e.target.value)} />
            {(search || phoneFilter || dobFilter) && <button className="btn light small" onClick={() => { setSearch(''); setPhoneFilter(''); setDobFilter('') }}>Clear</button>}
          </div></div>
          {canEdit && <div className="panel no-print"><h3>{editing ? 'Edit Candidate' : 'Add Candidate'}</h3>
            <form onSubmit={saveCandidate}><div className="grid">
              <label>Candidate type<select value={form.candidate_type} onChange={e => setForm({ ...form, candidate_type: e.target.value as Candidate['candidate_type'] })}><option value="Own">My candidate</option><option value="Agent">Agent candidate</option></select></label>
              {form.candidate_type === 'Own' && <label>Contracted amount (৳)<input type="number" min={0} step="any" value={form.contract_amount || ''} onChange={e => setForm({ ...form, contract_amount: +e.target.value })} /></label>}
              {([['full_name', 'Full name *'], ['passport_no', 'Passport No *'], ['phone', 'Phone'], ['nid', 'NID'], ['country', 'Country applied for'], ['trade', 'Trade / Position'], ['district', 'District'], ['agent', 'Agent / Source']] as const).map(([k, label]) => (
                <label key={k}>{label}<input required={k === 'full_name' || k === 'passport_no'} value={(form as any)[k] || ''} onChange={e => setForm({ ...form, [k]: e.target.value })} /></label>
              ))}
              <label>Passport expiry<input type="date" value={form.passport_expiry || ''} onChange={e => setForm({ ...form, passport_expiry: e.target.value })} /></label>
              <label>Date of birth<input type="date" value={form.dob || ''} onChange={e => setForm({ ...form, dob: e.target.value })} /></label>
              <label>Photo (JPG / PNG / WEBP)<input type="file" accept=".jpg,.jpeg,.png,.webp" onChange={e => setPhoto(e.target.files?.[0] || null)} /></label>
              <label>Stage<select value={form.stage} onChange={e => setForm({ ...form, stage: e.target.value })}>{STAGES.map(s => <option key={s}>{s}</option>)}</select></label>
              {page === 'grading' && <><label>Grade score (0–100)<input type="number" min={0} max={100} value={form.grade_score || 0} onChange={e => setForm({ ...form, grade_score: +e.target.value })} /></label>
              <label>Grade result<select value={form.grade_result} onChange={e => setForm({ ...form, grade_result: e.target.value })}><option>Pending</option><option>Selected</option><option>Rejected</option><option>On Hold</option></select></label></>}
              <label>Remarks<input value={form.remarks || ''} onChange={e => setForm({ ...form, remarks: e.target.value })} /></label>
            </div>
            {candErr && <div className="error">{candErr}</div>}
            <div className="row" style={{ marginTop: 12 }}><button className="btn" type="submit">{editing ? 'Update' : 'Register Candidate'}</button>{editing && <button className="btn light" type="button" onClick={() => { setEditing(null); setForm(emptyCand) }}>Cancel</button>}</div></form>
          </div>}
          <div className="panel"><CandTable rows={filteredCandidates} loading={!loaded} showGrade={page === 'grading'} onAdvance={canEdit ? advance : undefined} onOpen={openProfile}
            onEdit={canEdit ? (c) => { setEditing(c.id); setForm(c); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined}
            onDelete={can(user, 'candidates', 'edit') ? async (id) => { if (!confirm('Delete this candidate and ALL linked records and files?')) return; try { await api.deleteCandidate(id); setCandidates(candidates.filter(c => c.id !== id)) } catch (e) { alert(errMsg(e)) } } : undefined} /></div>
        </>}

        {module && <>
          <div className="topbar"><div><h2>{module.label}</h2><span className="muted">{pageRecords.length} record(s)</span></div>
            <button className="btn light no-print" onClick={() => downloadCSV(page + '.csv', [['Title', 'Candidate', 'Status', 'Date', 'Amount', 'Notes'], ...pageRecords.map(r => [r.title, r.candidate, r.status, r.date, String(r.amount), r.notes])])}>Export Excel (CSV)</button></div>
          {canEdit && <div className="panel no-print"><h3>Add Record</h3><form onSubmit={saveRecord}><div className="grid">
            <label>{page === 'receipt' ? 'Receipt no (blank = auto)' : 'Title *'}<input required={page !== 'receipt'} value={recForm.title || ''} onChange={e => setRecForm({ ...recForm, title: e.target.value })} placeholder={page === 'medical' ? 'Medical center name' : page === 'flight' ? 'Flight no + route' : page === 'invoice' ? 'INV-1002' : page === 'receipt' ? 'Auto: RCT-5001…' : 'Title'} /></label>
            {page === 'receipt' ? <>
              <label>Invoice *<select required value={recForm.invoice_id || ''} onChange={e => { const inv = invoices.find(i => i.id === +e.target.value); setRecForm({ ...recForm, invoice_id: inv?.id || 0, candidate_id: inv?.candidate_id || 0, candidate: inv?.candidate || '' }) }}>
                <option value="">Select invoice…</option>{invoices.map(i => <option key={i.id} value={i.id}>{i.title} — {i.candidate}</option>)}</select></label>
              <label>Candidate (from invoice)<input readOnly value={recForm.candidate || ''} placeholder="Auto-filled from invoice" /></label>
              <label>Method<select value={recForm.method || 'Cash'} onChange={e => setRecForm({ ...recForm, method: e.target.value })}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
            </> : CAND_MODULES.includes(page)
              ? <CandidatePicker key={page} candidates={candidates} required={LINKED.includes(page)} value={recForm.candidate_id || 0} onChange={(id, name) => setRecForm({ ...recForm, candidate_id: id, candidate: name })} />
              : <label>Staff / Party<input value={recForm.candidate || ''} onChange={e => setRecForm({ ...recForm, candidate: e.target.value })} /></label>}
            <label>Status<select value={recForm.status || module.statuses[0]} onChange={e => setRecForm({ ...recForm, status: e.target.value })}>{module.statuses.map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Date<input type="date" value={recForm.date || ''} onChange={e => setRecForm({ ...recForm, date: e.target.value })} /></label>
            <label>Amount (৳)<input type="number" value={recForm.amount || 0} onChange={e => setRecForm({ ...recForm, amount: +e.target.value })} /></label>
            <label>Notes<input value={recForm.notes || ''} onChange={e => setRecForm({ ...recForm, notes: e.target.value })} placeholder="Remarks…" /></label>
          </div>
          {recErr && <div className="error">{recErr}</div>}
          <button className="btn" style={{ marginTop: 12 }} type="submit">Save Record</button></form></div>}
          <div className="panel"><table><thead><tr><th>Title</th><th>Candidate</th><th>Status</th><th>Date</th><th>Amount</th><th></th></tr></thead><tbody>
            {pageRecords.slice(0, recLimit).map(r => <Fragment key={r.id}><tr><td>{r.title}{r.module === 'receipt' && <span className="muted"><br />{r.method || '—'}{r.posted_by ? ' · posted by ' + r.posted_by : ''}</span>}</td>
              <td>{r.candidate_id ? <button className="link" onClick={() => openProfile(r.candidate_id)}>{r.candidate}</button> : r.candidate || '—'}</td>
              <td><span className={badge(r.status)}>{r.status}</span></td><td>{r.date}</td><td>{r.amount ? '৳' + (+r.amount).toLocaleString() : '—'}</td>
              <td><div className="row">{page === 'invoice' && <button className="btn light small" onClick={() => setDoc({ kind: 'invoice', invoice: r, candidate: candidates.find(c => c.id === r.candidate_id), receipts: records.filter(x => x.module === 'receipt' && x.invoice_id === r.id) })}>🖨 Print</button>}
                {LINKED.includes(page) && <button className="btn light small" aria-expanded={filesFor === r.id} onClick={() => setFilesFor(filesFor === r.id ? null : r.id)}>Files</button>}
                {canEdit && <button className="btn danger small" onClick={async () => { if (!confirm('Delete this record?')) return; try { await api.deleteRecord(r.module, r.id); setRecords(records.filter(x => x !== r)) } catch (e) { alert(errMsg(e)) } }}>Delete</button>}</div></td></tr>
              {filesFor === r.id && <tr><td colSpan={6}><RecordDocs module={page} recordId={r.id} readOnly={!canEdit} /></td></tr>}</Fragment>)}
            {!pageRecords.length && <tr><td colSpan={6} className="muted">{loaded ? 'No records yet — add the first one above.' : 'Loading…'}</td></tr>}
          </tbody></table>
          <ShowMore shown={recLimit} total={pageRecords.length} onMore={() => setRecLimit(recLimit + PAGE)} /></div>
        </>}

        {page === 'reports' && <ManagementReport candidates={candidates} records={records} user={user} />}

        {page === 'users' && <UsersPage me={user} />}
        {page === 'settings' && <SettingsPage user={user} onUserChange={u => { setUser(u); localStorage.setItem('user', JSON.stringify(u)) }} />}
      </main>
    </div>
  )
}

// Native datalist: searchable by name, phone or passport; only a listed candidate is accepted.
function CandidatePicker({ candidates, value, onChange, required }: { candidates: Candidate[]; value: number; onChange: (id: number, name: string) => void; required?: boolean }) {
  const label = (c: Candidate) => `${c.full_name} · ${c.phone} · ${c.passport_no}`
  const [text, setText] = useState(() => { const c = candidates.find(c => c.id === value); return c ? label(c) : '' })
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!value) setText('') }, [value])
  useEffect(() => { ref.current?.setCustomValidity(text && !value ? 'Pick a candidate from the list' : '') }, [text, value])
  return <label>Candidate {required && '*'}
    <input ref={ref} list="candidate-options" required={required} value={text} placeholder="Search name, phone or passport…"
      onChange={e => { setText(e.target.value); const c = candidates.find(c => label(c) === e.target.value); onChange(c?.id || 0, c?.full_name || '') }} />
    <datalist id="candidate-options">{candidates.map(c => <option key={c.id} value={label(c)} />)}</datalist>
  </label>
}

function GlobalSearch({ onOpen }: { onOpen: (id: number) => void }) {
  const [q, setQ] = useState('')
  const [dob, setDob] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const term = q.trim()
    if (!term && !dob) { setHits([]); return }
    let stale = false
    const t = setTimeout(() => {
      const params: Record<string, string> = {}
      if (term) params.q = term
      if (dob) params.dob = dob
      api.search(params).then(h => !stale && setHits(h)).catch(() => !stale && setHits([]))
      setOpen(true)
    }, 250)
    return () => { stale = true; clearTimeout(t) }
  }, [q, dob])
  const pick = (id: number) => { setOpen(false); setQ(''); setDob(''); onOpen(id) }
  return <div className="gsearch no-print" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}>
    <input type="search" aria-label="Search candidates" placeholder="🔍 Find candidate by name, phone or passport…" value={q}
      onChange={e => setQ(e.target.value)} onFocus={() => hits.length && setOpen(true)}
      onKeyDown={e => { if (e.key === 'Enter' && hits[0]) pick(hits[0].id); if (e.key === 'Escape') setOpen(false) }} />
    <input type="date" aria-label="Date of birth" title="Date of birth" value={dob} onChange={e => setDob(e.target.value)} />
    {open && (q.trim() || dob) && <div className="gsearch-results" role="listbox">
      {hits.map(h => <button key={h.id} role="option" onClick={() => pick(h.id)}>
        <b>{h.full_name}</b> <span className="badge">{h.stage}</span>
        <span className="muted">{h.passport_no} · {h.phone || 'no phone'} · DOB {h.dob || '—'}</span>
        <span className="muted">{Object.entries(h.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ')}</span>
      </button>)}
      {!hits.length && <div className="muted" style={{ padding: 12 }}>No candidates found.</div>}
    </div>}
  </div>
}

function ProfilePage({ user, id, onBack, onChanged, onPrint }: { user: User; id: number; onBack: () => void; onChanged: () => void; onPrint: (d: DocSpec) => void }) {
  const [paying, setPaying] = useState(false)
  const [p, setP] = useState<Profile | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('overview')
  const [filesFor, setFilesFor] = useState<number | null>(null)
  const load = () => api.profile(id).then(setP).catch(e => setErr(errMsg(e)))
  useEffect(() => { setP(null); setErr(''); setTab('overview'); setFilesFor(null); setPaying(false); load() }, [id])

  if (err) return <div className="panel"><div className="error">{err}</div><button className="btn light" style={{ marginTop: 12 }} onClick={onBack}>← Back to candidates</button></div>
  if (!p) return <div className="panel muted">Loading profile…</div>
  const c = p.candidate
  const photo = p.documents.find(d => d.doc_type === 'photo' && d.mime_type.startsWith('image/'))
  const count = (key: keyof Profile | '') => key ? ((p[key] as unknown[]) || []).length : 0
  const tabs = TABS.filter(([k]) => k === 'overview' || k === 'documents' || can(user, k))
  const [, tabLabel, tabKey] = TABS.find(t => t[0] === tab)!

  return <>
    <div className="topbar"><button className="btn light small no-print" onClick={onBack}>← Candidates</button><div className="row">{can(user, 'receipt', 'edit') && <button className="btn no-print" onClick={() => setPaying(true)}>💵 Post payment</button>}<button className="btn light no-print" onClick={() => onPrint({ kind: 'estimate', candidate: c })}>🧾 Estimate</button><button className="btn light no-print" onClick={() => window.print()}>Print profile</button></div></div>
    {paying && <PaymentForm p={p} onCancel={() => setPaying(false)} onDone={() => { setPaying(false); setTab('receipt'); load(); onChanged() }} />}
    <div className="panel profile-head">
      {photo ? <Thumb doc={photo} big /> : <div className="avatar" aria-hidden>{c.full_name.split(' ').map(w => w[0]).slice(0, 2).join('')}</div>}
      <div className="grow">
        <h2 style={{ margin: '0 0 6px' }}>{c.full_name} <span className="badge">{c.stage}</span></h2>
        <div className="facts">
          <span><small>Passport</small>{c.passport_no}</span><span><small>Phone</small>{c.phone || '—'}</span><span><small>Date of birth</small>{c.dob || '—'}</span>
          <span><small>Country</small>{c.country || '—'}</span><span><small>Trade</small>{c.trade || '—'}</span><span><small>Grade</small>{c.grade_result} ({c.grade_score})</span>
          <span><small>Type</small>{c.candidate_type === 'Own' ? 'My candidate' : 'Agent candidate' + (c.agent ? ' · ' + c.agent : '')}</span>
          {c.candidate_type === 'Own' && <><span><small>Contracted</small>{taka(c.contract_amount)}</span><span><small>Paid</small>{taka(c.paid_amount)}</span>
            <span><small>Due</small>{taka(c.contract_amount - c.paid_amount)}</span>{payStatus(c) && <span><small>Payment</small><span className={badge(payStatus(c))}>{payStatus(c)}</span></span>}</>}
        </div>
        <div className="pipeline">{STAGES.map(s => <span key={s} className={'step ' + (STAGES.indexOf(s) <= STAGES.indexOf(c.stage) ? 'done' : '')}>{s}</span>)}</div>
      </div>
    </div>
    <div className="tabs no-print" role="tablist">{tabs.map(([k, label, key]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => { setTab(k); setFilesFor(null) }}>{label}{key && <span className="count">{count(key)}</span>}</button>)}</div>

    {tab === 'overview' && <div className="cards">{tabs.filter(t => t[2]).map(([k, label, key]) => <button key={k} className="card" onClick={() => setTab(k)}>{label}<b>{count(key)}</b></button>)}</div>}

    {tab === 'documents' && <div className="panel"><h3>All documents</h3>
      <DocUpload docs={p.documents} path={`/api/candidates/${id}/documents`} fields={{ module: 'general' }} withType readOnly={!can(user, 'candidates', 'edit')} onChange={load} /></div>}

    {tab !== 'overview' && tab !== 'documents' && <div className="panel"><h3>{tabLabel}</h3><table><thead><tr><th>Title</th>{tab === 'receipt' && <><th>Invoice</th><th>Method</th><th>Posted by</th></>}<th>Status</th><th>Date</th><th>Amount</th><th>Notes</th><th></th></tr></thead><tbody>
      {(p[tabKey as keyof Profile] as Rec[]).map(r => {
        const docs = p.documents.filter(d => d.module === tab && d.record_id === r.id)
        return <Fragment key={r.id}><tr><td>{r.title}</td>{tab === 'receipt' && <><td>{p.invoices.find(i => i.id === r.invoice_id)?.title || '#' + r.invoice_id}</td><td>{r.method || '—'}</td><td>{r.posted_by || '—'}</td></>}
          <td><span className={badge(r.status)}>{r.status}</span></td><td>{r.date || '—'}</td><td>{r.amount ? '৳' + (+r.amount).toLocaleString() : '—'}</td><td>{r.notes || '—'}</td>
          <td><div className="row">{tab === 'invoice' && <button className="btn light small" onClick={() => onPrint({ kind: 'invoice', invoice: r, candidate: c, receipts: p.receipts.filter(x => x.invoice_id === r.id) })}>🖨 Print</button>}
            <button className="btn light small" aria-expanded={filesFor === r.id} onClick={() => setFilesFor(filesFor === r.id ? null : r.id)}>Files ({docs.length})</button></div></td></tr>
          {filesFor === r.id && <tr><td colSpan={9}><DocUpload docs={docs} path={`/api/records/${tab}/${r.id}/documents`} readOnly={!can(user, tab, 'edit')} onChange={load} /></td></tr>}</Fragment>
      })}
      {!count(tabKey) && <tr><td colSpan={9} className="muted">No {tabLabel.toLowerCase()} records linked to this candidate.</td></tr>}
    </tbody></table></div>}
  </>
}

const METHODS = ['Cash', 'Bank', 'bKash', 'Nagad', 'Rocket', 'Cheque']

// Post a payment for one candidate. "Contract payment" (invoice_id 0) goes to the candidate's CON-<id> invoice, created by the backend if needed.
function PaymentForm({ p, onDone, onCancel }: { p: Profile; onDone: () => void; onCancel: () => void }) {
  const c = p.candidate
  const [f, setF] = useState({ amount: 0, date: new Date().toLocaleDateString('en-CA'), method: 'Cash', invoice_id: 0, title: '', notes: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const due = c.contract_amount - c.paid_amount
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await api.createRecord({ ...f, module: 'receipt', candidate_id: c.id }); onDone() }
    catch (e) { setErr(errMsg(e)) }
    finally { setBusy(false) }
  }
  return <form className="panel no-print" onSubmit={submit}>
    <h3>Post payment — {c.full_name}</h3>
    {c.candidate_type === 'Own' && c.contract_amount > 0 && <p className="muted">Contracted {taka(c.contract_amount)} · Paid {taka(c.paid_amount)} · Due <b>{taka(due)}</b>
      {due > 0 && <> · <button type="button" className="link" onClick={() => setF({ ...f, amount: due })}>pay full due</button></>}</p>}
    <div className="grid">
      <label>Amount (৳) *<input type="number" min="0.01" step="any" required autoFocus value={f.amount || ''} onChange={e => setF({ ...f, amount: +e.target.value })} /></label>
      <label>Date<input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></label>
      <label>Method<select value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
      <label>Apply to<select value={f.invoice_id} onChange={e => setF({ ...f, invoice_id: +e.target.value })}>
        <option value={0}>Contract payment</option>
        {p.invoices.filter(i => !i.title.startsWith('CON-')).map(i => <option key={i.id} value={i.id}>{i.title} — {taka(i.amount)} ({i.status})</option>)}</select></label>
      <label>Receipt no<input value={f.title} placeholder="Auto" onChange={e => setF({ ...f, title: e.target.value })} /></label>
      <label>Notes<input value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
    </div>
    {err && <div className="error">{err}</div>}
    <div className="row" style={{ marginTop: 12 }}><button className="btn" type="submit" disabled={busy}>{busy ? 'Posting…' : 'Post payment'}</button><button className="btn light" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

function RecordDocs({ module, recordId, readOnly }: { module: string; recordId: number; readOnly?: boolean }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [err, setErr] = useState('')
  const load = () => api.recordDocs(module, recordId).then(setDocs).catch(e => setErr(errMsg(e)))
  useEffect(() => { load() }, [module, recordId])
  return err ? <div className="error">{err}</div> : <DocUpload docs={docs} path={`/api/records/${module}/${recordId}/documents`} readOnly={readOnly} onChange={load} />
}

const DOC_TYPES = ['general', 'photo', 'passport', 'nid', 'certificate', 'report', 'other']

function DocUpload({ docs, path, fields = {}, withType, readOnly, onChange }: { docs: Doc[]; path: string; fields?: Record<string, string>; withType?: boolean; readOnly?: boolean; onChange: () => void }) {
  const [pct, setPct] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [docType, setDocType] = useState('general')
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = ''; setErr('')
    if (!f) return
    if (!/\.(jpe?g|png|webp|pdf)$/i.test(f.name)) return setErr('Only JPG, PNG, WEBP or PDF files are allowed.')
    if (f.size > 10 << 20) return setErr('File is larger than 10 MB.')
    try { setPct(0); await uploadDoc(path, f, { ...fields, doc_type: docType }, setPct); onChange() }
    catch (e) { setErr(errMsg(e)) } finally { setPct(null) }
  }
  async function remove(d: Doc) {
    if (!confirm(`Delete ${d.file_name}?`)) return
    try { await api.deleteDoc(d.id); onChange() } catch (e) { setErr(errMsg(e)) }
  }
  async function view(d: Doc) {
    const w = window.open('', '_blank') // open first so the popup isn't blocked after await
    try { const u = await fileUrl(d.url); if (w) w.location.href = u } catch (e) { w?.close(); setErr(errMsg(e)) }
  }
  return <div className="docs">
    <div className="doc-list">
      {docs.map(d => <div className="doc" key={d.id}><Thumb doc={d} />
        <div className="doc-name" title={d.file_name}>{d.file_name}<span className="muted">{d.module}{d.doc_type !== 'general' ? ' · ' + d.doc_type : ''} · {(d.file_size / 1024).toFixed(0)} KB</span></div>
        <div className="row"><button type="button" className="btn light small" onClick={() => view(d)}>View</button>{!readOnly && <button type="button" className="btn danger small" onClick={() => remove(d)}>Delete</button>}</div>
      </div>)}
      {!docs.length && <span className="muted">No files uploaded yet.</span>}
    </div>
    {!readOnly && <div className="row" style={{ marginTop: 10 }}>
      {withType && <select aria-label="Document type" style={{ width: 150 }} value={docType} onChange={e => setDocType(e.target.value)}>{DOC_TYPES.map(t => <option key={t}>{t}</option>)}</select>}
      <label className="btn light small upload-btn">⬆ Upload image / PDF<input className="sr-only" type="file" accept="image/*,.pdf" disabled={pct !== null} onChange={pick} /></label>
      {pct !== null && <><progress max={100} value={pct} /><span className="muted">{pct}%</span></>}
    </div>}
    {err && <div className="error">{err}</div>}
  </div>
}

function Thumb({ doc, big }: { doc: Doc; big?: boolean }) {
  const isImg = doc.mime_type.startsWith('image/')
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!isImg) return
    let url = ''
    fileUrl(doc.url).then(u => { url = u; setSrc(u) }).catch(() => {})
    return () => { if (url) URL.revokeObjectURL(url) }
  }, [doc.url])
  const cls = 'thumb' + (big ? ' big' : '')
  if (!isImg) return <div className={cls + ' pdf'} aria-label="PDF file">PDF</div>
  return src ? <img className={cls} src={src} alt={doc.file_name} /> : <div className={cls} />
}

// Large lists render PAGE rows at a time: keeps typing and scrolling smooth with thousands of candidates.
const PAGE = 100
function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null
  return <div className="row no-print" style={{ justifyContent: 'center', marginTop: 12 }}>
    <span className="muted">Showing {shown} of {total.toLocaleString()}</span>
    <button className="btn light small" onClick={onMore}>Show {Math.min(PAGE, total - shown)} more</button>
  </div>
}

function CandTable({ rows, onAdvance, onEdit, onDelete, onOpen, showGrade, loading }: { rows: Candidate[]; onAdvance?: (id: number) => void; onEdit?: (c: Candidate) => void; onDelete?: (id: number) => void; onOpen: (id: number) => void; showGrade?: boolean; loading?: boolean }) {
  const [limit, setLimit] = useState(PAGE)
  return <><table><thead><tr><th>Name</th><th>Passport</th><th>Phone</th><th>DOB</th><th>Country / Trade</th><th>Stage</th>{showGrade && <><th>Score</th><th>Result</th></>}<th>Contracted / Paid</th><th>Actions</th></tr></thead><tbody>
    {rows.slice(0, limit).map(c => <tr key={c.id}><td><button className="link" onClick={() => onOpen(c.id)}><b>{c.full_name}</b></button><br /><span className="muted">{c.candidate_type === 'Own' ? 'My candidate' : 'Agent' + (c.agent ? ' · ' + c.agent : '')}</span></td><td>{c.passport_no}</td><td>{c.phone}</td><td>{c.dob}</td><td>{c.country} · {c.trade}</td>
      <td><span className="badge">{c.stage}</span><div className="pipeline">{STAGES.slice(0, STAGES.indexOf(c.stage) + 1).map(s => <span key={s} className="step done" style={{ padding: '2px 6px' }}>{s}</span>)}</div></td>
      {showGrade && <><td>{c.grade_score}</td><td><span className={badge(c.grade_result)}>{c.grade_result}</span></td></>}
      <td>{payStatus(c) ? <>{taka(c.paid_amount)} / {taka(c.contract_amount)}<br /><span className={badge(payStatus(c))}>{payStatus(c)}</span>{payStatus(c) !== 'Paid' && <span className="muted"> due {taka(c.contract_amount - c.paid_amount)}</span>}</> : <span className="muted">—</span>}</td>
      <td><div className="row">{onAdvance && <button className="btn small" onClick={() => onAdvance(c.id)}>Advance →</button>}{onEdit && <button className="btn light small" onClick={() => onEdit(c)}>Edit</button>}{onDelete && <button className="btn danger small" onClick={() => onDelete(c.id)}>Delete</button>}</div></td></tr>)}
    {!rows.length && <tr><td colSpan={10} className="muted">{loading ? 'Loading…' : 'No candidates found.'}</td></tr>}
  </tbody></table>
  <ShowMore shown={limit} total={rows.length} onMore={() => setLimit(limit + PAGE)} /></>
}

// Every function the administrator can switch on (view only / view & edit) or off per user.
const PERM_KEYS = NAV.filter(([k]) => k !== 'users' && k !== 'settings')
// Picking a role fills in its usual access; the administrator can then change any line.
const ROLE_PRESETS: Record<string, Record<string, Perm>> = {
  'HR/Operator': { dashboard: 'view', candidates: 'edit', grading: 'edit', delegate: 'edit', medical: 'edit', police: 'edit', okala: 'edit', visa: 'edit', manpower: 'edit', flight: 'edit', staff: 'edit', reports: 'view' },
  'Accounts Officer': { dashboard: 'view', candidates: 'view', invoice: 'edit', receipt: 'edit', contra: 'edit', ledger: 'edit', reports: 'view' },
  'Viewer': { dashboard: 'view', candidates: 'view' },
}
type UserDraft = Partial<User> & { password?: string }
const plain = (label: string) => label.replace(/^\S+\s/, '') // drop the menu emoji

function UsersPage({ me }: { me: User }) {
  const [users, setUsers] = useState<User[]>([])
  const [err, setErr] = useState('')
  const [draft, setDraft] = useState<UserDraft | null>(null)
  const load = () => api.users().then(u => { setUsers(u); setErr('') }).catch(e => setErr(errMsg(e)))
  useEffect(() => { load() }, [])
  const access = (u: User) => u.role === SUPER_ADMIN ? 'Full access to everything' :
    PERM_KEYS.filter(([k]) => u.permissions?.[k]).map(([k, l]) => plain(l) + (u.permissions[k] === 'view' ? ' (view)' : '')).join(', ') || 'No access'
  return <>
    <div className="topbar"><div><h2>Users & Roles</h2><span className="muted">Add users, switch them on or off, and choose what each one can see and change</span></div>
      <button className="btn no-print" onClick={() => setDraft({ name: '', email: '', role: 'HR/Operator', is_active: true, password: '', permissions: { ...ROLE_PRESETS['HR/Operator'] } })}>+ Add user</button></div>
    {draft && <UserForm key={draft.id || 'new'} initial={draft} self={draft.id === me.id} onCancel={() => setDraft(null)} onSaved={() => { setDraft(null); load() }} />}
    <div className="panel"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Access</th><th></th></tr></thead><tbody>
      {users.map(u => <tr key={u.id}><td><b>{u.name}</b>{u.id === me.id && <span className="muted"> (you)</span>}</td><td>{u.email}</td><td><span className="badge">{u.role}</span></td>
        <td><span className={u.is_active ? 'badge green' : 'badge red'}>{u.is_active ? 'Active' : 'Switched off'}</span></td>
        <td className="muted" style={{ maxWidth: 380 }}>{access(u)}</td>
        <td><button className="btn light small" onClick={() => { setDraft({ ...u, password: '' }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Edit</button></td></tr>)}
      {!users.length && !err && <tr><td colSpan={6} className="muted">Loading…</td></tr>}
    </tbody></table>{err && <div className="error">{err}</div>}
    <p className="muted">A switched-off user cannot log in, and changes to access apply straight away. Each user can change their own email and password in Settings → My account.</p></div>
  </>
}

function UserForm({ initial, self, onSaved, onCancel }: { initial: UserDraft; self: boolean; onSaved: () => void; onCancel: () => void }) {
  const [u, setU] = useState(initial)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const perms = u.permissions || {}
  const isAdmin = u.role === SUPER_ADMIN
  const setRole = (role: string) => setU({ ...u, role, permissions: ROLE_PRESETS[role] ? { ...ROLE_PRESETS[role] } : perms })
  const setPerm = (keys: string[], v: Perm | '') => {
    const p = { ...perms }
    keys.forEach(k => { if (v) p[k] = v; else delete p[k] })
    setU({ ...u, permissions: p })
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true)
    try { u.id ? await api.updateUser(u.id, u) : await api.createUser(u); onSaved() }
    catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  const levels: [Perm | '', string][] = [['', 'Off'], ['view', 'View only'], ['edit', 'View & edit']]
  return <form className="panel no-print" onSubmit={submit}>
    <h3>{u.id ? 'Edit user — ' + initial.name : 'Add user'}</h3>
    <div className="grid">
      <label>Full name *<input required maxLength={100} value={u.name || ''} onChange={e => setU({ ...u, name: e.target.value })} /></label>
      <label>Login email *<input type="email" required value={u.email || ''} onChange={e => setU({ ...u, email: e.target.value })} /></label>
      <label>Role *<input list="role-options" required maxLength={50} disabled={self} value={u.role || ''} onChange={e => setRole(e.target.value)} placeholder="Pick or type a role name" />
        <datalist id="role-options">{[SUPER_ADMIN, ...Object.keys(ROLE_PRESETS)].map(r => <option key={r} value={r} />)}</datalist></label>
      <label>{u.id ? 'New password (blank = keep)' : 'Password *'}<input type="password" autoComplete="new-password" minLength={8} maxLength={72} required={!u.id} value={u.password || ''} onChange={e => setU({ ...u, password: e.target.value })} placeholder="At least 8 characters" /></label>
      <label>Status<select disabled={self} value={u.is_active ? '1' : ''} onChange={e => setU({ ...u, is_active: !!e.target.value })}><option value="1">Active — can log in</option><option value="">Switched off — cannot log in</option></select></label>
    </div>
    {self && <p className="muted">You cannot change your own role or switch yourself off.</p>}
    {isAdmin ? <p className="muted" style={{ marginTop: 14 }}>A <b>Super Admin</b> always has full access to every function, including Users & Roles and agency settings.</p> : <>
      <h3 style={{ marginTop: 18 }}>Access</h3>
      <table className="perm-table"><thead><tr><th>Function</th>{levels.map(([v, l]) => <th key={l}>{l}<br /><button type="button" className="link" onClick={() => setPerm(PERM_KEYS.map(([k]) => k), v)}>all</button></th>)}</tr></thead><tbody>
        {PERM_KEYS.map(([k, label]) => <tr key={k}><td>{label}</td>
          {levels.map(([v, l]) => <td key={l}><input type="radio" name={'perm-' + k} aria-label={`${plain(label)}: ${l}`} checked={(perms[k] || '') === v} onChange={() => setPerm([k], v)} /></td>)}</tr>)}
      </tbody></table></>}
    {err && <div className="error">{err}</div>}
    <div className="row" style={{ marginTop: 12 }}><button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : u.id ? 'Save changes' : 'Add user'}</button><button className="btn light" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

function Login({ onLogin }: { onLogin: (u: any) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    try { const d = await api.login(email, password); setToken(d.token); localStorage.setItem('user', JSON.stringify(d.user)); onLogin(d.user) }
    catch (e) {
      setErr(e instanceof TypeError ? SERVER_DOWN : 'Invalid email or password.')
    }
  }
  return <div className="login"><form className="box" onSubmit={submit}><h1>Manpower ERP</h1><p className="muted">Overseas Recruitment Management System</p>
    <label>Email<input type="email" required autoFocus autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
    <label>Password<input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
    {err && <div className="error">{err}</div>}
    <button className="btn" style={{ width: '100%', marginTop: 16 }} type="submit">Login</button></form></div>
}
