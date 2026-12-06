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
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export const api = {
  login: async (email: string, password: string) => {
    const res = await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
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
  users: () => req('/api/users'),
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
export function errMsg(e: unknown) {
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

// Demo data used automatically when the Go backend is not running,
// so `npm run dev` alone still shows a working app in VS Code.
export const demoCandidates: Candidate[] = [
  { id: 1, full_name: 'Md Rahim Uddin', passport_no: 'A01234567', passport_expiry: '2030-05-01', nid: '1234567890', dob: '1995-03-12', phone: '01711000001', address: '', district: 'Dhaka', country: 'Saudi Arabia', trade: 'Electrician', agent: 'Dhaka Agent', photo_url: '', stage: 'Medical', grade_score: 88, grade_result: 'Selected', remarks: '', created_at: '2026-12-04', candidate_type: 'Own', contract_amount: 150000, paid_amount: 100000 },
  { id: 2, full_name: 'Md Karim Sheikh', passport_no: 'A07654321', passport_expiry: '2029-11-20', nid: '2234567890', dob: '1993-07-04', phone: '01711000002', address: '', district: 'Chattogram', country: 'Malaysia', trade: 'Welder', agent: 'CTG Agent', photo_url: '', stage: 'Visa', grade_score: 82, grade_result: 'Selected', remarks: '', created_at: '2026-12-04', candidate_type: 'Own', contract_amount: 180000, paid_amount: 0 },
  { id: 3, full_name: 'Abdul Malek', passport_no: 'B01112223', passport_expiry: '2031-01-15', nid: '3234567890', dob: '1998-01-25', phone: '01711000003', address: '', district: 'Sylhet', country: 'Qatar', trade: 'Plumber', agent: 'Sylhet Agent', photo_url: '', stage: 'Registered', grade_score: 0, grade_result: 'Pending', remarks: '', created_at: '2026-12-04', candidate_type: 'Agent', contract_amount: 0, paid_amount: 0 },
]
export const demoRecords: Rec[] = [
  { id: 1, module: 'delegate', title: 'Al Noor Recruitment — Demand #101', candidate_id: 1, candidate: 'Md Rahim Uddin', status: 'Approved', date: '2026-12-04', amount: 0, notes: '', created_at: '' },
  { id: 2, module: 'medical', title: 'Ibn Sina Medical Center', candidate_id: 1, candidate: 'Md Rahim Uddin', status: 'Fit', date: '2026-12-04', amount: 0, notes: '', created_at: '' },
  { id: 3, module: 'visa', title: 'Visa #V-99881', candidate_id: 2, candidate: 'Md Karim Sheikh', status: 'Approved', date: '2026-12-04', amount: 0, notes: '', created_at: '' },
  { id: 6, module: 'invoice', title: 'INV-1001 — Al Noor Recruitment', candidate_id: 1, candidate: 'Md Rahim Uddin', status: 'Partial', date: '2026-12-04', amount: 150000, notes: '', created_at: '' },
  { id: 7, module: 'receipt', title: 'RCT-1001 — Bank transfer', candidate_id: 1, candidate: 'Md Rahim Uddin', status: 'Received', date: '2026-12-04', amount: 100000, notes: '', created_at: '' },
]
export const STAGES = ['Registered', 'Primary Grading', 'Delegate Approval', 'Medical', 'Police Clearance', 'Okala', 'Visa', 'Manpower Clearance', 'Flight', 'Departed']
