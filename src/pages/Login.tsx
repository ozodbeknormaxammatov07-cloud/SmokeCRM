import PasswordField from '../components/PasswordField'
import { useState } from 'react'
import { useStore } from '../store'

/**
 * Two faces of the same screen: when the shop has no accounts yet it creates the first
 * administrator; otherwise it signs someone in. No password recovery — a single-owner shop that
 * loses the admin password clears the browser data and starts over (see the design's non-goals).
 */
export default function Login() {
  const { needsSetup, login, createFirstAdmin } = useStore()
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async () => {
    if (busy) return
    if (!name.trim() || !password) {
      setErr('Ism va parolni kiriting')
      return
    }
    setBusy(true)
    setErr('')
    try {
      const okAuth = needsSetup
        ? await createFirstAdmin(name.trim(), password, remember)
        : await login(name.trim(), password, remember)
      if (!okAuth) setErr("Noto'g'ri ism yoki parol")
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Xatolik')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen grid place-items-center p-6">
      <form className="card p-6 w-full max-w-sm" onSubmit={e => { e.preventDefault(); void submit() }}>
        <div className="text-center mb-5">
          <div className="font-bold text-lg tracking-tight">Tamaki Savdo</div>
          <div className="text-sm text-ink-500 mt-0.5">
            {needsSetup ? 'Birinchi administrator hisobini yarating' : 'Tizimga kirish'}
          </div>
        </div>

        <label className="label" htmlFor="staff-username">Ism</label>
        <input
          id="staff-username" name="staff-username" className="field mb-3"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          autoComplete="section-staff username"
        />

        <PasswordField
          name="staff-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={needsSetup ? 'new-password' : 'current-password'}
        />

        <label className="mt-3 inline-flex items-center gap-2 text-sm text-ink-600 cursor-pointer">
          <input type="checkbox" className="size-4 accent-ink-950" checked={remember}
            onChange={e => setRemember(e.target.checked)} />
          Meni eslab qolish
        </label>

        {err && <p className="text-sm text-red-600 mt-3">{err}</p>}

        <button className="btn-primary w-full mt-5" type="submit" disabled={busy}>
          {busy ? '…' : needsSetup ? 'Yaratish va kirish' : 'Kirish'}
        </button>
      </form>
    </div>
  )
}
