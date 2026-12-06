import { useEffect, useState } from 'react'
import { api, Company, errMsg, fileUrl, setCompanyCache, uploadDoc } from './api'

type User = { id: number; name: string; email: string; role: string }
type Msg = { ok: boolean; text: string } | null
const failText = (e: unknown) => e instanceof TypeError ? 'Backend is not running — settings cannot be saved in demo mode.' : errMsg(e)

export function SettingsPage({ user, onUserChange }: { user: User; onUserChange: (u: User) => void }) {
  return <>
    <div className="topbar"><div><h2>Settings</h2><span className="muted">Agency profile and your account</span></div></div>
    <AgencySettings canEdit={user.role === 'Super Admin'} />
    <AccountSettings user={user} onUserChange={onUserChange} />
  </>
}

function AgencySettings({ canEdit }: { canEdit: boolean }) {
  const [co, setCo] = useState<Company | null>(null)
  const [logo, setLogo] = useState('')
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)
  const [pct, setPct] = useState<number | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const apply = (c: Company) => { setCo(c); setCompanyCache(c) } // printed documents pick up the change immediately
  // Load straight from the server (no default fallback): saving placeholder values would overwrite the real profile.
  useEffect(() => { api.settings().then(apply).catch(e => setLoadErr(failText(e))) }, [])
  useEffect(() => {
    if (!co?.logo_url) { setLogo(''); return }
    let url = '', live = true
    fileUrl(co.logo_url).then(u => { url = u; if (live) setLogo(u) }).catch(() => {})
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [co?.logo_url])
  if (loadErr) return <div className="panel"><h3>Agency profile</h3><div className="error">Could not load the agency profile: {loadErr}</div></div>
  if (!co) return <div className="panel muted">Loading…</div>

  const field = (k: keyof Company, label: string, type = 'text', required = false) =>
    <label>{label}<input type={type} required={required} maxLength={200} disabled={!canEdit} value={co[k]} onChange={e => setCo({ ...co, [k]: e.target.value })} /></label>

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null)
    try { apply(await api.saveSettings(co!)); setMsg({ ok: true, text: 'Agency details saved. Invoices, estimates and reports now use them.' }) }
    catch (e) { setMsg({ ok: false, text: failText(e) }) } finally { setBusy(false) }
  }
  async function pickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = ''; setMsg(null)
    if (!f) return
    if (!/\.(png|jpe?g|webp)$/i.test(f.name)) return setMsg({ ok: false, text: 'The logo must be a PNG, JPG or WEBP image.' })
    if (f.size > 2 << 20) return setMsg({ ok: false, text: 'The logo must be 2 MB or smaller.' })
    try { setPct(0); apply(await uploadDoc<Company>('/api/settings/logo', f, {}, setPct)); setMsg({ ok: true, text: 'Logo updated.' }) }
    catch (e) { setMsg({ ok: false, text: failText(e) }) } finally { setPct(null) }
  }
  async function removeLogo() {
    if (!confirm('Remove the agency logo?')) return
    try { apply(await api.deleteLogo()); setMsg({ ok: true, text: 'Logo removed.' }) } catch (e) { setMsg({ ok: false, text: failText(e) }) }
  }

  return <form className="panel" onSubmit={save}>
    <h3>Agency profile</h3>
    <p className="muted">Printed on invoices, estimates and the management report.{!canEdit && ' Only the Super Admin can change these.'}</p>
    <div className="settings-logo">
      {logo ? <img src={logo} alt="Agency logo" className="logo-preview" /> : <div className="logo-preview empty">No logo</div>}
      {canEdit && <div>
        <div className="row">
          <label className="btn light small upload-btn">⬆ {co.logo_url ? 'Change logo' : 'Upload logo'}<input className="sr-only" type="file" accept=".png,.jpg,.jpeg,.webp" disabled={pct !== null} onChange={pickLogo} /></label>
          {co.logo_url && <button type="button" className="btn danger small" onClick={removeLogo}>Remove</button>}
          {pct !== null && <><progress max={100} value={pct} /><span className="muted">{pct}%</span></>}
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>PNG, JPG or WEBP, up to 2 MB. A wide or square logo on a white or transparent background prints best.</p>
      </div>}
    </div>
    <div className="grid">
      {field('name', 'Agency name *', 'text', true)}
      {field('tagline', 'Tagline')}
      {field('license', 'Licence (RL) number')}
      {field('phone', 'Phone', 'tel')}
      {field('email', 'Email', 'email')}
    </div>
    <label style={{ display: 'block', marginTop: 12 }}>Address
      <textarea rows={2} maxLength={200} disabled={!canEdit} value={co.address} onChange={e => setCo({ ...co, address: e.target.value })} /></label>
    {msg && <div className={msg.ok ? 'success' : 'error'} role="status">{msg.text}</div>}
    {canEdit && <button className="btn" style={{ marginTop: 12 }} disabled={busy}>{busy ? 'Saving…' : 'Save agency details'}</button>}
  </form>
}

function AccountSettings({ user, onUserChange }: { user: User; onUserChange: (u: User) => void }) {
  const [f, setF] = useState({ email: user.email, current: '', next: '', confirm: '' })
  const [msg, setMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })

  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg(null)
    const email = f.email.trim()
    if (f.next && f.next !== f.confirm) return setMsg({ ok: false, text: 'The new passwords do not match.' })
    if (f.next && f.next.length < 8) return setMsg({ ok: false, text: 'The new password must be at least 8 characters.' })
    if (email.toLowerCase() === user.email.toLowerCase() && !f.next) return setMsg({ ok: false, text: 'Change the email or enter a new password first.' })
    setBusy(true)
    try {
      const u: User = await api.updateAccount({ current_password: f.current, email, new_password: f.next || undefined })
      onUserChange(u)
      setF({ email: u.email, current: '', next: '', confirm: '' })
      setMsg({ ok: true, text: 'Account updated.' + (f.next ? ' Use your new password the next time you log in.' : '') + (email !== user.email ? ` You now log in with ${u.email}.` : '') })
    } catch (e) { setMsg({ ok: false, text: failText(e) }) } finally { setBusy(false) }
  }

  return <form className="panel" onSubmit={save}>
    <h3>My account</h3>
    <p className="muted">Signed in as <b>{user.name}</b> ({user.role}). Your current password is required to make changes.</p>
    <div className="grid">
      <label>Login email<input type="email" required autoComplete="email" value={f.email} onChange={set('email')} /></label>
      <label>New password<input type="password" autoComplete="new-password" minLength={8} maxLength={72} placeholder="Leave blank to keep current" value={f.next} onChange={set('next')} /></label>
      <label>Confirm new password<input type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} disabled={!f.next} /></label>
      <label>Current password *<input type="password" required autoComplete="current-password" value={f.current} onChange={set('current')} /></label>
    </div>
    {msg && <div className={msg.ok ? 'success' : 'error'} role="status">{msg.text}</div>}
    <button className="btn" style={{ marginTop: 12 }} disabled={busy}>{busy ? 'Saving…' : 'Update account'}</button>
  </form>
}
