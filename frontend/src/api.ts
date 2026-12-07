export type Candidate = {
  id: number; full_name: string; passport_no: string; passport_expiry: string; nid: string;
  dob: string; phone: string; address: string; district: string; country: string; trade: string;
  agent: string; photo_url: string; stage: string; grade_score: number; grade_result: string; remarks: string; created_at: string;
  candidate_type: 'Own' | 'Agent'; contract_amount: number; paid_amount: number; // paid_amount = sum of receipts (read-only)
}
export type Rec = {
  id: number; module: string; title: string; candidate_id: number; candidate: string; invoice_id?: number;
  status: string; date: string; amount: number; notes: string; created_at: string;
  method?: string; posted_by?: string; // receipts only
}
export type Doc = {
  id: number; candidate_id: number; module: string; record_id: number | null; doc_type: string;
  file_name: string; url: string; mime_type: string; file_size: number; created_at: string;
}
export type Profile = {
  candidate: Candidate; medical: Rec[]; police_clearances: Rec[]; okala: Rec[]; visas: Rec[];
  flights: Rec[]; invoices: Rec[]; receipts: Rec[]; documents: Doc[];
}
// Agency profile printed on invoices, estimates and reports (Settings page).
export type Company = { name: string; tagline: string; license: string; address: string; phone: string; email: string; logo_url: string }
export const COMPANY_DEFAULT: Company = {
  name: 'Your Recruiting Agency Ltd.', tagline: 'Government approved overseas recruiting agency', license: 'RL No. 0000',
  address: 'House 00, Road 00, Dhaka 1212, Bangladesh', phone: '+880 1700-000000', email: 'info@youragency.com', logo_url: '',
}
let companyCache: Promise<Company> | null = null
// Loaded once and shared by every printed document; reset after Settings saves.
export function getCompany(): Promise<Company> {
  return companyCache ??= req('/api/settings').catch(() => { companyCache = null; return COMPANY_DEFAULT })
}
export function setCompanyCache(c: Company) { companyCache = Promise.resolve(c) }
// Access: page/module key -> 'view' | 'edit'; a missing key means no access. Super Admin always has full access.
export type Perm = 'view' | 'edit'
export type User = { id: number; name: string; email: string; role: string; permissions: Record<string, Perm>; is_active?: boolean }
export const SUPER_ADMIN = 'Super Admin'
export function can(u: User | null, key: string, level: Perm = 'view') {
  if (!u) return false
  if (u.role === SUPER_ADMIN) return true
  const p = u.permissions?.[key]
  return p === 'edit' || (level === 'view' && p === 'view')
}
export type SearchHit = Candidate & { counts: Record<string, number> }

// Same origin: Vite (dev/preview) and nginx (Docker) forward /api and /uploads to the backend,
// so the app works from any computer on the network, not only the server itself.
const API = ''
let token = localStorage.getItem('token') || ''

export function setToken(t: string) { token = t; localStorage.setItem('token', t) }
export function getToken() { return token }

async function req(path: string, opts: RequestInit = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  })
  if (res.status >= 502 && res.status <= 504) throw new TypeError('server unreachable') // proxy up, CRM server down
  if (res.status === 401) { // login expired or revoked: back to the login page
    localStorage.removeItem('token'); localStorage.removeItem('user'); location.reload()
  }
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export const api = {
  login: async (email: string, password: string) => {
    const res = await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
    if (res.status >= 500) throw new TypeError('server unreachable') // login itself never answers 5xx: a proxy reports the server down
    if (!res.ok) throw new Error('Invalid email or password')
    return res.json()
  },
  dashboard: () => req('/api/dashboard'),
  candidates: (search = '') => req('/api/candidates?search=' + encodeURIComponent(search)),
  createCandidate: (c: Partial<Candidate>) => req('/api/candidates', { method: 'POST', body: JSON.stringify(c) }),
  updateCandidate: (id: number, c: Partial<Candidate>) => req(`/api/candidates/${id}`, { method: 'PUT', body: JSON.stringify(c) }),
  deleteCandidate: (id: number) => req(`/api/candidates/${id}`, { method: 'DELETE' }),
  advance: (id: number) => req(`/api/candidates/${id}/advance`, { method: 'POST' }),
  records: (module: string) => req('/api/records?module=' + module),
  createRecord: (r: Partial<Rec>) => req('/api/records', { method: 'POST', body: JSON.stringify(r) }),
  deleteRecord: (module: string, id: number) => req(`/api/records/${module}/${id}`, { method: 'DELETE' }),
  me: (): Promise<User> => req('/api/me'),
  users: (): Promise<User[]> => req('/api/users'),
  createUser: (u: Partial<User> & { password?: string }) => req('/api/users', { method: 'POST', body: JSON.stringify(u) }),
  updateUser: (id: number, u: Partial<User> & { password?: string }) => req(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(u) }),
  search: (params: Record<string, string>): Promise<SearchHit[]> => req('/api/search?' + new URLSearchParams(params)),
  profile: (id: number): Promise<Profile> => req(`/api/candidates/${id}/profile`),
  recordDocs: (module: string, id: number): Promise<Doc[]> => req(`/api/records/${module}/${id}/documents`),
  deleteDoc: (id: number) => req(`/api/documents/${id}`, { method: 'DELETE' }),
  settings: (): Promise<Company> => req('/api/settings'),
  saveSettings: (c: Partial<Company>): Promise<Company> => req('/api/settings', { method: 'PUT', body: JSON.stringify(c) }),
  deleteLogo: (): Promise<Company> => req('/api/settings/logo', { method: 'DELETE' }),
  updateAccount: (body: { current_password: string; email?: string; new_password?: string }) => req('/api/account', { method: 'PUT', body: JSON.stringify(body) }),
}

// Error bodies are {"error": "..."}; show just the message.
export const SERVER_DOWN = 'Cannot reach the Manpower CRM server. Make sure Manpower CRM is running on the main computer.'
export function errMsg(e: unknown) {
  if (e instanceof TypeError) return SERVER_DOWN // fetch failed: no connection to the server
  const m = e instanceof Error ? e.message : String(e)
  try { return JSON.parse(m).error || m } catch { return m }
}

// Uploads are behind auth, so files are fetched with the token and shown via blob URLs.
export async function fileUrl(url: string) {
  const res = await fetch(API + url, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(await res.text())
  return URL.createObjectURL(await res.blob())
}

// XHR instead of fetch: fetch has no upload progress events.
export function uploadDoc<T = Doc>(path: string, file: File, fields: Record<string, string>, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const fd = new FormData()
    fd.append('file', file)
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v))
    const xhr = new XMLHttpRequest()
    xhr.open('POST', API + path)
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = e => e.lengthComputable && onProgress(Math.round(e.loaded / e.total * 100))
    xhr.onload = () => xhr.status < 300 ? resolve(JSON.parse(xhr.responseText)) : reject(new Error(xhr.responseText))
    xhr.onerror = () => reject(new Error('Upload failed — is the backend running?'))
    xhr.send(fd)
  })
}

export const STAGES = ['Registered', 'Primary Grading', 'Delegate Approval', 'Medical', 'Police Clearance', 'Okala', 'Visa', 'Manpower Clearance', 'Flight', 'Departed']
