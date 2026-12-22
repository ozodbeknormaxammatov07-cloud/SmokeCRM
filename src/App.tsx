import { LayoutDashboard, ShoppingCart, PackagePlus, Package, Building2, ChartNoAxesCombined, Wallet, Users, Ellipsis, LogOut, TriangleAlert, type LucideIcon } from 'lucide-react'
import { NavLink, Route, Routes, Navigate, useLocation, useMatch } from 'react-router-dom'
import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { useStore } from './store'
import { Toasts } from './components/ui'
import { can } from './lib/auth'
import Dashboard from './pages/Dashboard'
import Products from './pages/Products'
import Sales from './pages/Sales'
import Restock from './pages/Restock'
import Reports from './pages/Reports'
import Firms from './pages/Firms'
import FirmDetail from './pages/FirmDetail'
import Orders from './pages/Orders'
import Staff from './pages/Staff'
import Kassa from './pages/Kassa'
import Login from './pages/Login'
import ShopLogin from './pages/ShopLogin'
import type { Capability } from './lib/types'

const NAV: { to: string; label: string; icon: LucideIcon; end?: boolean; cap?: Capability }[] = [
  { to: '/', label: 'Boshqaruv', icon: LayoutDashboard, end: true, cap: 'view-dashboard' },
  { to: '/sotuv', label: 'Sotuv', icon: ShoppingCart },
  { to: '/kirim', label: 'Kirim', icon: PackagePlus, cap: 'receive-stock' },
  { to: '/mahsulotlar', label: 'Mahsulotlar', icon: Package },
  { to: '/firmalar', label: 'Firmalar', icon: Building2, cap: 'view-firms' },
  { to: '/hisobot', label: 'Hisobot', icon: ChartNoAxesCombined, cap: 'view-reports' },
  { to: '/kassa', label: 'Kassa', icon: Wallet, cap: 'view-kassa' },
  { to: '/xodimlar', label: 'Xodimlar', icon: Users, cap: 'manage-staff' },
]

/** Redirects to Sotuv anyone who reaches a route their role can't use. */
function RequireCap({ cap, children }: { cap: Capability; children: JSX.Element }) {
  const { account } = useStore()
  if (!account || !can(account.role, cap)) return <Navigate to="/sotuv" replace />
  return children
}

export default function App() {
  const salesPage = useMatch('/sotuv')
  const { ready, error, account, needsSetup, actor, logout, shopResolved, shopSignedIn } = useStore()

  // Before anything else: is a shop signed in? This is the one cloud login the whole app hangs
  // off — no session means no data, so show the shop-login screen.
  if (!shopResolved) {
    return (
      <div className="min-h-screen grid place-items-center">
        <div className="w-8 h-8 border-2 border-ink-200 border-t-ink-900 rounded-full animate-spin" />
      </div>
    )
  }
  if (!shopSignedIn) return <ShopLogin />

  if (error) {
    return (
      <div className="min-h-screen grid place-items-center p-6">
        <div className="card p-6 max-w-md text-center">
          <TriangleAlert size={32} className="mx-auto mb-3 text-amber-600" aria-hidden="true" />
          <h1 className="font-semibold mb-1">Bulutga ulanib bo'lmadi</h1>
          <p className="text-sm text-ink-500">{error}</p>
          <p className="text-xs text-ink-400 mt-3">
            Internet aloqasini tekshiring va sahifani qayta yuklang. Ma'lumot bulutda
            saqlanadi — ishlash uchun internet kerak.
          </p>
        </div>
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="min-h-screen grid place-items-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-ink-200 border-t-ink-900 rounded-full animate-spin mx-auto" />
          <p className="text-sm text-ink-400 mt-3">Yuklanmoqda…</p>
        </div>
      </div>
    )
  }

  // Everything past here requires a signed-in account.
  if (needsSetup || !account) return <Login />

  // Only the tabs this role may use. A cashier sees two; an admin sees them all.
  const nav = NAV.filter((n) => !n.cap || can(account.role, n.cap))
  const home = can(account.role, 'view-dashboard') ? '/' : '/sotuv'

  return (
    <div className="min-h-screen flex flex-col sm:flex-row">
      {/* Sidebar — desktop */}
      <aside className="hidden sm:flex sm:w-56 shrink-0 flex-col border-r border-ink-200 bg-white">
        <div className="px-5 py-5">
          <div className="font-bold tracking-tight">Tamaki Savdo</div>
          <div className="text-xs text-ink-400 mt-0.5">Ombor va sotuv tizimi</div>
        </div>
        <nav className="flex-1 px-3 space-y-0.5">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-3 h-10 rounded-lg text-sm font-medium transition-colors ${
                  isActive ? 'bg-ink-950 text-white' : 'text-ink-600 hover:bg-ink-100'
                }`
              }
            >
              <n.icon size={19} strokeWidth={1.8} aria-hidden="true" />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <button
          onClick={logout}
          className="relative m-3 p-3 pr-10 rounded-lg text-left hover:bg-ink-100 transition-colors"
        >
          <LogOut size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-500" aria-hidden="true" />
          <div className="text-sm font-semibold truncate">{actor.name}</div>
          <div className="text-xs text-ink-400">
            {actor.role === 'admin' ? 'Administrator' : 'Kassir'} · chiqish
          </div>
        </button>
      </aside>

      {/* Top bar — mobile */}
      <header className="sm:hidden sticky top-0 z-30 bg-white border-b border-ink-200 px-4 h-14 flex items-center justify-between">
        {salesPage
          ? <h1 className="text-lg font-bold tracking-tight">SOTUV</h1>
          : <div className="font-bold tracking-tight">Tamaki Savdo</div>}
        <button onClick={logout} className="flex items-center gap-2 text-xs font-semibold text-ink-500">
          <LogOut size={16} aria-hidden="true" /> {actor.name} · chiqish
        </button>
      </header>

      <main className="flex-1 min-w-0 pb-20 sm:pb-0">
        <Routes>
          <Route path="/" element={<RequireCap cap="view-dashboard"><Dashboard /></RequireCap>} />
          <Route path="/sotuv" element={<Sales />} />
          <Route path="/kirim" element={<RequireCap cap="receive-stock"><Restock /></RequireCap>} />
          <Route path="/mahsulotlar" element={<Products />} />
          <Route path="/firmalar" element={<RequireCap cap="view-firms"><Firms /></RequireCap>} />
          <Route path="/firmalar/:id" element={<RequireCap cap="view-firms"><FirmDetail /></RequireCap>} />
          <Route path="/buyurtmalar" element={<RequireCap cap="view-firms"><Orders /></RequireCap>} />
          <Route path="/hisobot" element={<RequireCap cap="view-reports"><Reports /></RequireCap>} />
          <Route path="/kassa" element={<RequireCap cap="view-kassa"><Kassa /></RequireCap>} />
          <Route path="/xodimlar" element={<RequireCap cap="manage-staff"><Staff /></RequireCap>} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </main>

      <MobileNav nav={nav} onLogout={logout} who={actor.name} />

      <Toasts />
    </div>
  )
}

type NavItem = (typeof NAV)[number]

/**
 * Phone bottom bar. Eight tabs don't fit in 375px (labels got cut off), so past five it shows
 * the first four plus "Yana", which opens the rest as a sheet.
 */
function MobileNav({ nav, onLogout, who }: { nav: NavItem[]; onLogout: () => void; who: string }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])
  // A new page starts at the top — otherwise it opens wherever the last page was scrolled to.
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])

  const main = nav.length <= 5 ? nav : nav.slice(0, 4)
  const more = nav.length <= 5 ? [] : nav.slice(4)
  const moreActive = more.some((n) => pathname === n.to || pathname.startsWith(n.to + '/'))
    || (pathname === '/buyurtmalar' && more.some((n) => n.to === '/firmalar'))

  const tab = (active: boolean) =>
    `flex flex-col items-center justify-center gap-0.5 h-16 text-[11px] font-semibold transition-colors ${
      active ? 'text-ink-950' : 'text-ink-500'
    }`

  return (
    <>
      {open && (
        <div className="sm:hidden fixed inset-0 z-[35] bg-ink-950/40" onClick={() => setOpen(false)}>
          <div
            className="absolute inset-x-0 bottom-0 bg-white rounded-t-2xl pt-2 pb-[calc(4.5rem+env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-ink-200 mx-auto mb-2" />
            <div className="grid grid-cols-2 gap-2 px-4">
              {more.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  className={({ isActive }) =>
                    `flex items-center gap-3 h-14 px-4 rounded-xl text-sm font-semibold ${
                      isActive ? 'bg-ink-950 text-white' : 'bg-ink-50 text-ink-800'
                    }`
                  }
                >
                  <n.icon size={22} strokeWidth={1.9} aria-hidden="true" />
                  {n.label}
                </NavLink>
              ))}
            </div>
            <button
              onClick={onLogout}
              className="mx-4 mt-3 w-[calc(100%-2rem)] h-12 rounded-xl border border-ink-200 text-sm font-semibold text-ink-600"
            >
              <LogOut size={16} className="inline mr-2" aria-hidden="true" />{who} · chiqish
            </button>
          </div>
        </div>
      )}

      <nav
        className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-ink-200 grid pb-[env(safe-area-inset-bottom)]"
        style={{ gridTemplateColumns: `repeat(${main.length + (more.length ? 1 : 0)}, minmax(0, 1fr))` }}
      >
        {main.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => tab(isActive && !open)}>
            <n.icon size={22} strokeWidth={1.9} aria-hidden="true" />
            <span className="truncate max-w-full px-1">{n.label}</span>
          </NavLink>
        ))}
        {!!more.length && (
          <button onClick={() => setOpen((o) => !o)} className={tab(open || moreActive)}>
            <Ellipsis size={22} aria-hidden="true" />
            Yana
          </button>
        )}
      </nav>
    </>
  )
}
