import { creditEnabled } from '../lib/idb'
import DebtorForm from './DebtorForm'
import { Camera, ScanBarcode, ShoppingCart, Search, X } from 'lucide-react'
import { useMemo, useRef, useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useStore } from '../store'
import { commitCart, StockError, voidTransaction, updateProduct } from '../lib/db'
import { barcodeOwner, packsPerScan, findByBarcode, looksLikeBarcode, cleanCode, useGlobalScanner, beep } from '../lib/scanner'
import { createDelivery, voidDelivery } from '../lib/procurement'
import { outstandingLines } from '../lib/payables'
import { money, num, parseNum, isoDay, startOfDay } from '../lib/format'
import { stockLevel, priceFor } from '../lib/analytics'
import { Page, StockBadge, Empty, Modal } from './ui'
import CameraScanner from './CameraScanner'
import QtyPicker from './QtyPicker'
import type { CartLine, Product, TxType, SalePaymentMethod, Transaction, Delivery, PriceType } from '../lib/types'

/** One basket line per product AND price list — the same pack can be sold at both prices. */
const lineKey = (l: CartLine) => `${l.product.id}:${l.price_type ?? 'cash'}`


interface Props {
  type: TxType
}

/**
 * The till. Sales and restocks are the same interaction — pick a product, set a
 * quantity, confirm — so they share one screen with different pricing defaults and
 * a different stock guard.
 *
 * A restock additionally accepts a FIRM. Choosing one turns the same basket into a delivery:
 * stock rises and the firm's debt rises, in one atomic write. Leaving it blank keeps the plain
 * restock this page has always been — no debt, nothing recorded against anybody.
 */
export default function Counter({ type }: Props) {
  const { products, brands, actor, toast, suppliers, orders, deliveries, recent, debtors } = useStore()
  const isSale = type === 'SALE'
  const [params] = useSearchParams()
  const orderId = params.get('buyurtma') ?? ''

  const [q, setQ] = useState('')
  const [brand, setBrand] = useState('')
  const [lines, setLines] = useState<CartLine[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const cartRef = useRef<HTMLDivElement>(null)
  // Keep the search box focused for a USB scanner on a computer — but never on a touch screen,
  // where focusing it throws the keyboard over the screen after every tap. A scanner paired with
  // a phone still works there: useGlobalScanner catches it when no box has focus.
  const focusSearch = () => {
    if (window.matchMedia?.('(pointer: fine)').matches) searchRef.current?.focus()
  }
  const [cartVisible, setCartVisible] = useState(false)

  const [firmId, setFirmId] = useState('')
  const [docNumber, setDocNumber] = useState('')
  const [deliveredDay, setDeliveredDay] = useState(isoDay(Date.now()))
  // Sale payment method. Only relevant for SALE; RESTOCK ignores it.
  const [partial, setPartial] = useState(false)
  const [received, setReceived] = useState('')
  const [debtor, setDebtor] = useState('')
  const [due, setDue] = useState('')
  const [addingDebtor, setAddingDebtor] = useState(false)
  const [salePay, setSalePay] = useState<SalePaymentMethod>('cash')
  // How the delivery is paid for. 'owe' leaves a debt (the original behaviour); the others
  // settle the whole delivery on the spot, in the same write. See createDelivery's `settle`.
  const [payType, setPayType] = useState<'owe' | 'cash' | 'card'>('owe')

  // What's literally typed in each quantity box, while it's being typed. Without this
  // the box is bound straight to the number, so clearing it to type a new one reads as
  // "quantity 0" and deletes the line out from under the cashier mid-keystroke.
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({})

  useEffect(() => {
    const el = cartRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setCartVisible(e.isIntersecting), { threshold: 0.15 })
    io.observe(el)
    return () => io.disconnect()
  }, [products.length > 0])

  useEffect(() => {
    // Barcode scanners type into whatever is focused, so keep the search box hot. Keyed on
    // products arriving: they load from the cloud AFTER mount, and until then the box doesn't
    // exist (the page shows a placeholder), so focusing on mount alone focused nothing.
    focusSearch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products.length > 0])

  // Arriving from an order ("Qabul qilish"): prefill the basket with what is STILL OUTSTANDING,
  // never the full order — a second delivery against a partly-received order must not re-receive
  // the goods that already came, or the shelf would gain stock that never arrived.
  //
  // Keyed on the order id alone: re-running this as `deliveries` updates would fight the user's
  // own edits to the basket.
  useEffect(() => {
    if (!orderId) return
    const order = orders.find((o) => o.id === orderId)
    if (!order) return

    setFirmId(order.supplier_id)
    setLines(
      outstandingLines(order, deliveries)
        .map((l) => {
          const p = products.find((x) => x.id === l.product_id)
          return p ? { product: p, quantity: l.quantity, unit_price: l.unit_cost } : null
        })
        .filter((l): l is CartLine => l !== null),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, orders.length, products.length])

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return products
      .filter((p) => p.active)
      .filter((p) => !brand || p.brand === brand)
      .filter((p) =>
        !needle ||
        p.name.toLowerCase().includes(needle) ||
        p.brand.toLowerCase().includes(needle) ||
        (p.barcode ?? '').toLowerCase().includes(needle) ||
        (p.block_barcode ?? '').toLowerCase().includes(needle),
      )
      .slice(0, 40)
  }, [products, q, brand])

  // Stock shown in the picker must account for what's already sitting in the cart,
  // otherwise you can add the last carton twice and only find out on confirm.
  const inCart = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lines) m.set(l.product.id, (m.get(l.product.id) ?? 0) + l.quantity)
    return m
  }, [lines])

  const add = (p: Product, n = 1, pt: PriceType = 'cash'): boolean => {
    const already = inCart.get(p.id) ?? 0
    if (isSale && already + n > p.current_stock) {
      toast(`"${p.name}" — omborda faqat ${p.current_stock} dona bor`, 'err')
      return false
    }
    setLines((prev) => {
      const priceType = isSale ? pt : undefined
      const i = prev.findIndex((l) => l.product.id === p.id && l.price_type === priceType)
      if (i >= 0) {
        const next = [...prev]
        next[i] = { ...next[i], quantity: next[i].quantity + n }
        return next
      }
      return [
        ...prev,
        {
          product: p,
          quantity: n,
          unit_price: isSale ? priceFor(p, pt) : p.cost_price,
          price_type: priceType,
        },
      ]
    })
    setQ('')
    focusSearch()
    return true
  }

  // ── Barcode scanner ────────────────────────────────────────────────────────────
  // A code that no product owns yet. The shop wrote everything by hand until now, so most
  // products start without a barcode: the first scan asks which product it is and remembers.
  const [unknownCode, setUnknownCode] = useState('')
  const [linkQ, setLinkQ] = useState('')
  const [linking, setLinking] = useState(false)

  // The last scan and what happened to it, shown under the search box. A scan the page never
  // received leaves this unchanged — so "nothing happened" is visible, not guessed at.
  const [lastScan, setLastScan] = useState<{ code: string; msg: string; ok: boolean } | null>(null)

  // A scanned product waiting for its quantity (the "how many?" popup).
  const [scanCode, setScanCode] = useState('')
  const [pick, setPick] = useState<Product | null>(null)

  const onScan = (raw: string) => {
    const code = cleanCode(raw)
    setQ('')
    const p = findByBarcode(products, code)
    if (p) {
      const left = p.current_stock - (inCart.get(p.id) ?? 0)
      if (isSale && left <= 0) {
        beep(false)
        toast(`"${p.name}" — omborda qolmagan`, 'err')
        setLastScan({ code, ok: false, msg: `${p.name} — omborda qolmagan` })
        return
      }
      beep(true)
      setLastScan({ code, ok: true, msg: `${p.name} — sonini tanlang` })
      setScanCode(code)
      setPick(p)
      return
    }
    beep(false)
    setLastScan({ code, ok: false, msg: 'topilmadi — mahsulotga biriktiring' })
    setLinkQ('')
    setUnknownCode(code)
  }

  const onScanRef = useRef(onScan)
  onScanRef.current = onScan

  const confirmPick = (n: number, pt: PriceType) => {
    if (!pick) return
    if (add(pick, n, pt)) {
      setLastScan({ code: scanCode, ok: true, msg: `${pick.name} — ${n} dona savatga qo'shildi` })
      setPick(null)
    }
  }

  const [cameraOpen, setCameraOpen] = useState(false)
  useGlobalScanner(onScan, !addingDebtor && !cameraOpen && !unknownCode && !pick, setQ)

  const linkResults = useMemo(() => {
    const needle = linkQ.trim().toLowerCase()
    return products
      .filter((p) => p.active)
      .filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.brand.toLowerCase().includes(needle))
      .slice(0, 30)
  }, [products, linkQ])

  const linkTo = async (p: Product) => {
    if (linking) return
    const owner = barcodeOwner(products, unknownCode)
    if (owner) return toast(`Bu shtrix-kod "${owner.name}" ga biriktirilgan`, 'err')
    if (p.barcode && !confirm(`"${p.name}" da allaqachon ${p.barcode} shtrix-kodi bor. Yangisiga almashtirilsinmi?`)) return
    setLinking(true)
    try {
      await updateProduct(p.id, { barcode: unknownCode })
      toast(`${unknownCode} → "${p.name}" ga biriktirildi`)
      setUnknownCode('')
      setScanCode(unknownCode)
      setPick({ ...p, barcode: unknownCode })
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    } finally {
      setLinking(false)
    }
  }

  const closeLink = () => {
    setUnknownCode('')
    setTimeout(() => focusSearch(), 0)
  }

  const setQty =(id: string, qty: number) => {
    setLines((prev) =>
      prev.flatMap((l) => {
        if (lineKey(l) !== id) return [l]
        if (qty <= 0) return []
        return [{ ...l, quantity: qty }]
      }),
    )
  }

  /** Typing in the quantity box. An empty or half-typed value leaves the line alone. */
  const typeQty = (id: string, raw: string) => {
    setQtyDraft((d) => ({ ...d, [id]: raw }))
    const n = Math.max(0, Math.round(parseNum(raw)))
    if (raw.trim() && n > 0) setQty(id, n)
  }

  /** Leaving the box: drop the draft so it snaps back to the real quantity. */
  const commitQty = (id: string) => {
    setQtyDraft((d) => {
      const { [id]: _gone, ...rest } = d
      return rest
    })
  }

  function resetSplit() {
    setPartial(false)
    setReceived('')
    setDebtor('')
    setDue('')
  }

  useEffect(() => {
    if (!lines.length) resetSplit()
  }, [lines.length])

  const clearCart = () => {
    if (salePay === 'credit') setSalePay('cash')
    resetSplit()
    setLines([])
    setQtyDraft({})
  }

  const setPrice = (id: string, price: number) => {
    setLines((prev) => prev.map((l) => (lineKey(l) === id ? { ...l, unit_price: price } : l)))
  }

  const total = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0)
  const split = isSale && partial && salePay !== 'credit'
  const owes = isSale && (split || salePay === 'credit')
  const paid = !split || !received.trim() ? 0 : /^[0-9\s]+$/.test(received) ? Number(received.replace(/\s/g,'')) : NaN
  const invalidSplit = split && (!Number.isSafeInteger(paid) || paid <= 0 || paid >= total)
  const missingCredit = owes && (!debtor || invalidSplit)
  const expectedProfit = isSale
    ? lines.reduce((s, l) => s + (l.unit_price - l.product.cost_price) * l.quantity, 0)
    : 0
  const units = lines.reduce((s, l) => s + l.quantity, 0)

  const overStock = isSale
    ? lines.filter((l) => l.quantity > l.product.current_stock)
    : []

  const submit = async () => {
    if (!lines.length || busy || missingCredit) return
    setBusy(true)
    try {
      // A firm turns this from a bare stock movement into a DELIVERY: stock rises AND the firm's
      // debt rises, in one atomic write, so the two can never drift apart. With no firm chosen
      // it stays exactly the plain restock it has always been.
      if (!isSale && firmId) {
        const res = await createDelivery({
          supplier_id: firmId,
          order_id: orderId || undefined,
          delivered_at: startOfDay(deliveredDay),
          doc_number: docNumber.trim() || undefined,
          settle: payType === 'owe' ? undefined : payType,
          lines: lines.map((l) => ({
            product_id: l.product.id,
            product_name: l.product.name,
            brand: l.product.brand,
            quantity: l.quantity,
            unit_cost: l.unit_price,
          })),
          note: note.trim() || undefined,
        }, actor)

        const firm = suppliers.find((f) => f.id === firmId)
        toast(
          payType === 'owe'
            ? `Qabul qilindi — ${money(res.total)} · ${firm?.name ?? ''} qarziga qo'shildi`
            : `Qabul qilindi va to'landi — ${money(res.total)} · ${firm?.name ?? ''}`,
        )
        clearCart()
        setNote('')
        setDocNumber('')
        setQ('')
        focusSearch()
        return
      }

      // `salePay` is ignored by commitCart for a RESTOCK, so passing it is harmless there.
      const res = await commitCart(type, lines, actor, note.trim(), owes ? 'credit' : salePay, {
        debtor_id: debtor, due_date: due,
        upfront: split ? {amount: paid, method: salePay} : undefined,
      })
      const payLabel = { cash: 'Naqd', card: 'Plastik', click: 'Click', credit: 'Qarz' }[salePay]
      toast(
        split
          ? `Sotuv saqlandi · ${payLabel} ${money(paid)} · Qarz ${money(res.total - paid)}`
          : isSale
          ? `Sotuv saqlandi (${payLabel}) — ${money(res.total)} (foyda ${money(res.profit)})`
          : `Kirim saqlandi — ${money(res.total)}`,
      )
      clearCart()
      setNote('')
      setQ('')
      focusSearch()
    } catch (e) {
      const msg =
        e instanceof StockError
          ? e.message
          : e instanceof Error
            ? e.message
            : 'Saqlashda xatolik'
      toast(msg, 'err')
    } finally {
      setBusy(false)
    }
  }

  /**
   * Today's Kirim, so a mistake can be fixed right where it was made instead of hunting
   * through Hisobotlar. Delivery lines can only be corrected as a whole — voidDelivery
   * reverses every line in one write, same as the Firma page already does — so they're
   * grouped by ref_id and shown as one row. A plain restock (no firm) has no such grouping
   * on the write side, so each line stays independently editable/deletable, same as the
   * history table on Hisobotlar.
   */
  const todayStart = startOfDay(isoDay(Date.now()))

  const todayDeliveries = useMemo(() => {
    if (isSale) return []
    const refs = new Set(
      recent
        .filter((t) => t.type === 'RESTOCK' && t.ts >= todayStart)
        .map((t) => t.ref_id),
    )
    return deliveries
      .filter((d) => refs.has(d.id) && !d.voided && !d.reversal_of)
      .sort((a, b) => b.created_at - a.created_at)
  }, [recent, deliveries, isSale, todayStart])

  const todayPlainLines = useMemo(() => {
    if (isSale) return []
    const deliveryIds = new Set(deliveries.map((d) => d.id))
    return recent
      .filter((t) =>
        t.type === 'RESTOCK' &&
        !t.voided &&
        !t.reversal_of &&
        t.ts >= todayStart &&
        !deliveryIds.has(t.ref_id),
      )
      .sort((a, b) => b.ts - a.ts)
  }, [recent, deliveries, isSale, todayStart])

  const todaySalesLines = useMemo(() => {
    if (!isSale) return []
    return recent
      .filter((t) => t.type === 'SALE' && !t.voided && !t.reversal_of && t.ts >= todayStart)
      .sort((a, b) => b.ts - a.ts)
  }, [recent, isSale, todayStart])

  const [actionBusy, setActionBusy] = useState(false)

  /** Loads an old entry back into the basket for editing. The old entry is voided first —
   *  submitting the (possibly adjusted) basket then posts it as a fresh one. */
  const loadForEdit = (
    newLines: CartLine[],
    firm?: { firmId: string; docNumber: string; deliveredDay: string },
  ): boolean => {
    if (lines.length && !confirm("Joriy savat tozalanadi. Davom etilsinmi?")) return false
    setLines(newLines)
    setQtyDraft({})
    setFirmId(firm?.firmId ?? '')
    setDocNumber(firm?.docNumber ?? '')
    setDeliveredDay(firm?.deliveredDay ?? isoDay(Date.now()))
    setPayType('owe')
    setNote('')
    focusSearch()
    return true
  }

  const editPlainLine = async (t: Transaction) => {
    const p = products.find((x) => x.id === t.product_id)
    if (!p) {
      toast("Mahsulot topilmadi (o'chirilgan bo'lishi mumkin)", 'err')
      return
    }
    if (!loadForEdit([{ product: p, quantity: t.quantity, unit_price: t.unit_price }])) return
    try {
      await voidTransaction(t, actor)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    }
  }

  const deletePlainLine = async (t: Transaction) => {
    if (!confirm(`"${t.product_name}" — ${num(t.quantity)} dona kirim o'chirilsinmi?`)) return
    setActionBusy(true)
    try {
      await voidTransaction(t, actor)
      toast('Kirim o\'chirildi')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    } finally {
      setActionBusy(false)
    }
  }

  const editDelivery = async (d: Delivery) => {
    const cartLines: CartLine[] = []
    for (const l of d.lines) {
      const p = products.find((x) => x.id === l.product_id)
      if (!p) {
        toast(`"${l.product_name}" mahsuloti topilmadi (o'chirilgan bo'lishi mumkin)`, 'err')
        return
      }
      cartLines.push({ product: p, quantity: l.quantity, unit_price: l.unit_cost })
    }
    if (
      !loadForEdit(cartLines, {
        firmId: d.supplier_id,
        docNumber: d.doc_number ?? '',
        deliveredDay: isoDay(d.delivered_at),
      })
    ) return
    try {
      await voidDelivery(d.id, actor)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    }
  }

  const deleteDelivery = async (d: Delivery) => {
    if (!confirm(`Yetkazib berish (${num(d.lines.length)} ta mahsulot, ${money(d.total_amount)}) o'chirilsinmi?`)) return
    setActionBusy(true)
    try {
      await voidDelivery(d.id, actor)
      toast('Yetkazib berish o\'chirildi')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    } finally {
      setActionBusy(false)
    }
  }

  const editSaleLine = async (t: Transaction) => {
    if (t.payment_method === 'credit') return
    const p = products.find((x) => x.id === t.product_id)
    if (!p) {
      toast("Mahsulot topilmadi (o'chirilgan bo'lishi mumkin)", 'err')
      return
    }
    if (!loadForEdit([{ product: p, quantity: t.quantity, unit_price: t.unit_price }])) return
    resetSplit()
    setSalePay(t.payment_method ?? 'cash')
    try {
      await voidTransaction(t, actor)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    }
  }

  const deleteSaleLine = async (t: Transaction) => {
    if (!confirm(`"${t.product_name}" — ${num(t.quantity)} dona sotuv o'chirilsinmi?`)) return
    setActionBusy(true)
    try {
      await voidTransaction(t, actor)
      toast('Sotuv o\'chirildi')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Xatolik', 'err')
    } finally {
      setActionBusy(false)
    }
  }

  if (!products.length) {
    return (
      <Page title={isSale ? 'Sotuv' : 'Kirim'}>
        <Empty
          title="Avval mahsulot qo'shing"
        />
      </Page>
    )
  }

  return (
    <Page title={isSale ? 'Sotuv' : 'Kirim'}>
      <div className="grid lg:grid-cols-[1fr_22rem] gap-5 items-start">
        {/* Picker */}
        <div className="card overflow-hidden">
          <div className="p-3 border-b border-ink-200 space-y-2">
            <div className="relative flex gap-2">
              <Search size={18} className="absolute top-4 left-3 text-ink-400 pointer-events-none" aria-hidden="true" />
              <input
                ref={searchRef}
                className="field min-w-0 flex-1 h-12 pl-10 text-base placeholder:text-sm sm:placeholder:text-base"
                placeholder="Mahsulot nomi yoki shtrix-kod…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.code !== 'NumpadEnter' && e.key !== 'Tab') return
                  const value = e.currentTarget.value.trim()
                  if (!value) return
                  if (looksLikeBarcode(value) || findByBarcode(products, value)) {
                    e.preventDefault()
                    return onScan(value)
                  }
                  // Preserve normal Tab navigation for text searches.
                  if (e.key !== 'Tab' && results.length) add(results[0])
                }}
                inputMode="search"
                autoComplete="off"
              />
              <button type="button" aria-label="Kamerada skanerlash" title="Kamerada skanerlash"
                className="inline-flex items-center justify-center gap-2 h-12 w-12 md:w-auto md:px-4 text-sm font-semibold shrink-0 rounded-xl bg-ink-900 text-white hover:bg-ink-700"
                onClick={() => setCameraOpen(true)}>
                <Camera aria-hidden="true" size={22} />
                <span className="hidden md:inline">Skanerlash</span>
              </button>
            </div>
            {cameraOpen && <CameraScanner onClose={() => setCameraOpen(false)}
              onScan={code => { setCameraOpen(false); onScan(code) }} />}
            {lastScan && (
              <div className={`text-xs font-medium truncate ${lastScan.ok ? 'text-emerald-700' : 'text-red-600'}`}>
                <ScanBarcode className="inline mr-1" aria-hidden="true" size={16} /><span className="font-mono">{lastScan.code}</span> · {lastScan.msg}
              </div>
            )}
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                onClick={() => setBrand('')}
                className={`chip shrink-0 h-9 sm:h-7 px-3 sm:px-2.5 ${!brand ? 'bg-ink-950 text-white' : 'bg-ink-100 text-ink-600'}`}
              >
                Hammasi
              </button>
              {brands.map((b) => (
                <button
                  key={b}
                  onClick={() => setBrand(b === brand ? '' : b)}
                  className={`chip shrink-0 h-9 sm:h-7 px-3 sm:px-2.5 ${brand === b ? 'bg-ink-950 text-white' : 'bg-ink-100 text-ink-600'}`}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[55vh] sm:max-h-[26rem] overflow-y-auto overscroll-contain divide-y divide-ink-100">
            {results.map((p) => {
              // What's left on the shelf once the cart is accounted for. Clamped at 0:
              // the cart can ask for more than exists (we block that on confirm), but
              // showing a negative stock count would contradict the whole model.
              const left = Math.max(0, p.current_stock - (inCart.get(p.id) ?? 0))
              const blocked = isSale && left <= 0
              return (
                <button
                  key={p.id}
                  onClick={() => add(p)}
                  disabled={blocked}
                  className="w-full flex items-center gap-3 px-3 py-3 text-left hover:bg-ink-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold line-clamp-2 sm:truncate">{p.name}</div>
                    <div className="text-xs text-ink-400">{p.brand}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold num">
                      {money(isSale ? p.selling_price : p.cost_price)}
                    </div>
                    <div className="text-xs text-ink-400 num">
                      qoldiq: <StockBadge level={stockLevel({ ...p, current_stock: left })} stock={left} />
                    </div>
                  </div>
                </button>
              )
            })}
            {!results.length && (
              <div className="p-8 text-center text-sm text-ink-400">Hech narsa topilmadi</div>
            )}
          </div>
        </div>

        {/* Cart */}
        <div ref={cartRef} className="card p-4 lg:sticky lg:top-5 scroll-mt-16">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="flex items-center gap-2 font-semibold"><ShoppingCart size={18} aria-hidden="true" />Savat</h2>
            {!!lines.length && (
              <button onClick={clearCart} className="text-xs font-semibold text-ink-400 hover:text-red-600">
                Tozalash
              </button>
            )}
          </div>

          {!lines.length ? (
            <p className="text-sm text-ink-400 py-6 text-center">
              Savat bo'sh
            </p>
          ) : (
            <div className="space-y-3 max-h-[22rem] overflow-y-auto -mx-1 px-1">
              {lines.map((l) => {
                const over = isSale && l.quantity > l.product.current_stock
                return (
                  <div key={lineKey(l)} className={`rounded-lg border p-2.5 ${over ? 'border-red-300 bg-red-50' : 'border-ink-200'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold line-clamp-2 sm:truncate">{l.product.name}</div>
                        <div className="text-xs text-ink-400">
                          {l.product.brand}
                          {l.price_type === 'card' && (
                            <span className="ml-1.5 chip bg-blue-50 text-blue-700">Karta narx</span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => setQty(lineKey(l), 0)}
                        className="text-ink-300 hover:text-red-600 text-lg leading-none"
                        aria-label="O'chirish"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 mt-2">
                      <div className="flex items-center rounded-lg border border-ink-200 bg-white h-9">
                        <button
                          onClick={() => setQty(lineKey(l), l.quantity - 1)}
                          className="w-9 h-full text-ink-500 hover:text-ink-900 font-bold"
                        >
                          −
                        </button>
                        <input
                          className="w-12 h-full text-center text-sm font-semibold num outline-none"
                          value={qtyDraft[lineKey(l)] ?? String(l.quantity)}
                          onChange={(e) => typeQty(lineKey(l), e.target.value)}
                          onBlur={() => commitQty(lineKey(l))}
                          onFocus={(e) => e.target.select()}
                          inputMode="numeric"
                        />
                        <button
                          onClick={() => setQty(lineKey(l), l.quantity + 1)}
                          className="w-9 h-full text-ink-500 hover:text-ink-900 font-bold"
                        >
                          +
                        </button>
                      </div>
                      <span className="text-xs text-ink-400">×</span>
                      <input
                        className="field h-9 flex-1 num text-right"
                        value={l.unit_price}
                        onChange={(e) => setPrice(lineKey(l), parseNum(e.target.value))}
                        inputMode="numeric"
                        title={isSale ? 'Sotish narxi' : 'Kelish narxi'}
                      />
                    </div>

                    <div className="flex items-center justify-between mt-2 text-xs">
                      <span className={over ? 'text-red-600 font-semibold' : 'text-ink-400'}>
                        {over
                          ? `omborda ${num(l.product.current_stock)} dona bor`
                          : `qoldiq: ${num(l.product.current_stock)}`}
                      </span>
                      <span className="font-semibold num">{money(l.unit_price * l.quantity)}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          <div className="mt-4 pt-4 border-t border-ink-200 space-y-2">
            {!isSale && (
              <div className="rounded-lg border border-ink-200 p-3 space-y-2">
                <div>
                  <label className="label">Firma</label>
                  <select
                    className="field"
                    value={firmId}
                    onChange={(e) => setFirmId(e.target.value)}
                  >
                    <option value="">Firmasiz (oddiy kirim)</option>
                    {suppliers.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </div>

                {!!firmId && (
                  <>
                    <div>
                      <label className="label">To'lov</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {([
                          ['owe', 'Qarzga'],
                          ['cash', 'Naqd'],
                          ['card', 'Plastik'],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setPayType(key)}
                            className={`btn h-9 text-xs ${payType === key ? 'btn-primary' : 'btn-ghost'}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="label">Faktura №</label>
                        <input
                          className="field h-9"
                          value={docNumber}
                          onChange={(e) => setDocNumber(e.target.value)}
                          placeholder="4471"
                        />
                      </div>
                      <div>
                        <label className="label">Kelgan sana</label>
                        <input
                          type="date"
                          className="field h-9"
                          value={deliveredDay}
                          onChange={(e) => setDeliveredDay(e.target.value)}
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {isSale && (
              <div>
                <label className="label">To'lov turi</label>
                <div className={creditEnabled ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-3 gap-1.5'}>
                  {([
                    ['cash', 'Naqd'],
                    ['card', 'Plastik'],
                    ['click', 'Click'],
                    ...(creditEnabled ? [['credit','Qarz'] as const] : []),
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={salePay === key}
                      onClick={() => {
                        if (key === 'credit' || salePay === 'credit') resetSplit()
                        setSalePay(key)
                      }}
                      className={`btn px-1 h-9 text-xs ${salePay === key ? 'btn-primary' : 'btn-ghost'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {creditEnabled && isSale && salePay !== 'credit' && (
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer min-h-10">
                <input type="checkbox" className="size-4 accent-ink-950" checked={partial}
                  onChange={e => e.target.checked ? setPartial(true) : resetSplit()} />
                Qisman to'lov
              </label>
            )}

            {split && (
              <div className="rounded-lg bg-ink-50 p-3 space-y-2">
                <label className="block text-sm font-medium">To'langan summa
                  <input className="field mt-1 num" inputMode="numeric" placeholder="0"
                    value={received} onChange={e => setReceived(e.target.value)} />
                </label>
                {invalidSplit && received.trim() ? (
                  <p role="alert" className="text-xs text-red-700">Summa 0 dan katta va jamidan kam bo'lishi kerak.</p>
                ) : (
                  <div className="flex flex-wrap justify-between gap-1 text-sm font-semibold">
                    <span>Qarzga qoladi</span>
                    <span className="num text-amber-700">{money(total - paid)}</span>
                  </div>
                )}
              </div>
            )}

            {owes && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <select aria-label="Qarzdor" className="field min-w-0 flex-1" value={debtor} onChange={e => setDebtor(e.target.value)}>
                    <option value="">Qarzdorni tanlang</option>
                    {[...debtors].sort((a,b) => a.name.localeCompare(b.name)).map(d =>
                      <option key={d.id} value={d.id}>{d.name} {d.phone}</option>)}
                  </select>
                  <button className="btn-ghost" onClick={() => setAddingDebtor(true)}>+ Mijoz</button>
                </div>
                <label className="block text-xs font-medium">Qaytarish muddati (ixtiyoriy)
                  <input type="date" className="field mt-1" value={due} onChange={e => setDue(e.target.value)} />
                </label>
                {addingDebtor && <DebtorForm close={() => setAddingDebtor(false)} saved={d => setDebtor(d.id)} />}
              </div>
            )}

            <input
              className="field"
              placeholder="Izoh (ixtiyoriy)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />

            <div className="flex justify-between text-sm">
              <span className="text-ink-500">Soni</span>
              <span className="font-semibold num">{num(units)} dona</span>
            </div>
            {isSale && (
              <div className="flex justify-between text-sm">
                <span className="text-ink-500">Kutilayotgan foyda</span>
                <span className={`font-semibold num ${expectedProfit < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                  {money(expectedProfit)}
                </span>
              </div>
            )}
            <div className="flex justify-between items-baseline">
              <span className="text-sm text-ink-500">Jami</span>
              <span className="text-2xl font-bold num tracking-tight">{money(total)}</span>
            </div>

            {!!overStock.length && (
              <p className="text-xs text-red-600 font-semibold">
                Qoldiqdan ko'p sotib bo'lmaydi. Miqdorni kamaytiring yoki kirim qiling.
              </p>
            )}

            <button
              onClick={submit}
              disabled={!lines.length || busy || !!overStock.length || missingCredit}
              className={`w-full btn-lg ${isSale ? 'btn-primary' : 'btn bg-emerald-600 text-white hover:bg-emerald-700'}`}
            >
              {busy
                ? 'Saqlanmoqda…'
                : isSale
                  ? split ? "Qisman to'lovni tasdiqlash" : salePay === 'credit' ? 'Qarzga sotish' : 'Sotuvni tasdiqlash'
                  : firmId
                    ? payType === 'owe'
                      ? 'Qabul qilish (qarzga)'
                      : "Qabul qilish (to'landi)"
                    : 'Kirimni tasdiqlash'}
            </button>
          </div>
        </div>
      </div>

      {/* Phone: the basket sits below a long product list, so keep a bar above the bottom nav
          that shows what's in it and jumps to it. Hidden while the basket itself is on screen. */}
      {!!lines.length && !cartVisible && (
        <button
          onClick={() => cartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className={`sm:hidden fixed inset-x-3 z-30 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] h-14 rounded-xl shadow-lg px-4 flex items-center justify-between text-white ${isSale ? 'bg-ink-950' : 'bg-emerald-600'}`}
        >
          <span className="text-sm font-semibold"><ShoppingCart className="inline mr-1" aria-hidden="true" size={17} />{num(units)} dona</span>
          <span className="flex items-center gap-2">
            <span className="font-bold num">{money(total)}</span>
            <span className="text-sm">→</span>
          </span>
        </button>
      )}
      {!!lines.length && <div className="sm:hidden h-16" />}

      {!isSale && (!!todayDeliveries.length || !!todayPlainLines.length) && (
        <div className="card p-4 mt-5">
          <h2 className="font-semibold mb-3">Bugungi kirimlar</h2>
          <div className="space-y-2">
            {todayDeliveries.map((d) => {
              const firm = suppliers.find((f) => f.id === d.supplier_id)
              return (
                <div
                  key={d.id}
                  className="rounded-lg border border-ink-200 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold line-clamp-2 sm:truncate">
                      {firm?.name ?? 'Firma'}{d.doc_number ? ` · №${d.doc_number}` : ''}
                    </div>
                    <div className="text-xs text-ink-400">
                      {num(d.lines.length)} mahsulot · {money(d.total_amount)}
                    </div>
                  </div>
                  <div className="flex gap-3 shrink-0">
                    <button
                      disabled={actionBusy}
                      onClick={() => void editDelivery(d)}
                      className="text-xs font-semibold text-ink-500 hover:text-ink-900 disabled:opacity-40"
                    >
                      Tahrirlash
                    </button>
                    <button
                      disabled={actionBusy}
                      onClick={() => void deleteDelivery(d)}
                      className="text-xs font-semibold text-ink-400 hover:text-red-600 disabled:opacity-40"
                    >
                      O'chirish
                    </button>
                  </div>
                </div>
              )
            })}
            {todayPlainLines.map((t) => (
              <div
                key={t.id}
                className="rounded-lg border border-ink-200 p-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold line-clamp-2 sm:truncate">{t.product_name}</div>
                  <div className="text-xs text-ink-400">
                    {num(t.quantity)} dona · {money(t.total_amount)}
                  </div>
                </div>
                <div className="flex gap-3 shrink-0">
                  <button
                    disabled={actionBusy}
                    onClick={() => void editPlainLine(t)}
                    className="text-xs font-semibold text-ink-500 hover:text-ink-900 disabled:opacity-40"
                  >
                    Tahrirlash
                  </button>
                  <button
                    disabled={actionBusy}
                    onClick={() => void deletePlainLine(t)}
                    className="text-xs font-semibold text-ink-400 hover:text-red-600 disabled:opacity-40"
                  >
                    O'chirish
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {isSale && !!todaySalesLines.length && (
        <div className="card p-4 mt-5">
          <h2 className="font-semibold mb-3">Bugungi sotuvlar</h2>
          <div className="space-y-2">
            {todaySalesLines.map((t) => (
              <div
                key={t.id}
                className="rounded-lg border border-ink-200 p-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold line-clamp-2 sm:truncate">{t.product_name}</div>
                  <div className="text-xs text-ink-400">
                    {num(t.quantity)} dona · {money(t.total_amount)}
                    {t.debtor_id && ' · ' + (debtors.find(d => d.id === t.debtor_id)?.name ?? '')}
                    {t.paid_now && t.paid_via
                      ? ` · ${{cash:'Naqd',card:'Plastik',click:'Click'}[t.paid_via]} ${money(t.paid_now)} · Qarz ${money(t.total_amount - t.paid_now)}`
                      : t.payment_method ? ` · ${{ cash: 'Naqd', card: 'Plastik', click: 'Click', credit: 'Qarz' }[t.payment_method]}` : ''}
                  </div>
                </div>
                {(t.payment_method !== 'credit' || actor.role === 'admin') && <div className="flex gap-3 shrink-0">
                  {t.payment_method !== 'credit' && <button
                    disabled={actionBusy}
                    onClick={() => void editSaleLine(t)}
                    className="text-xs font-semibold text-ink-500 hover:text-ink-900 disabled:opacity-40"
                  >
                    Tahrirlash
                  </button>}
                  <button
                    disabled={actionBusy}
                    onClick={() => void deleteSaleLine(t)}
                    className="text-xs font-semibold text-ink-400 hover:text-red-600 disabled:opacity-40"
                  >
                    O'chirish
                  </button>
                </div>}
              </div>
            ))}
          </div>
        </div>
      )}
      {pick && (
        <QtyPicker
          key={pick.id}
          packs={packsPerScan(pick, scanCode)}
          product={pick}
          priceOf={(pt) => (isSale ? priceFor(pick, pt) : pick.cost_price)}
          isSale={isSale}
          initialPt={lines.at(-1)?.price_type ?? 'cash'}
          left={isSale ? pick.current_stock - (inCart.get(pick.id) ?? 0) : Infinity}
          lookup={(c) => findByBarcode(products, c)}
          onConfirm={confirmPick}
          onCancel={() => { setPick(null); setTimeout(focusSearch, 0) }}
          onNextScan={(code, n, pt) => {
            const ok = add(pick, n, pt)
            setPick(null)
            if (ok) setTimeout(() => onScanRef.current(code), 0)
          }}
        />
      )}

      <Modal open={!!unknownCode} onClose={closeLink} title="Yangi shtrix-kod">
        <div className="space-y-3">
          <p className="text-sm text-ink-600">
            <span className="font-mono font-semibold text-ink-950">{unknownCode}</span> — mahsulotni tanlang.
          </p>
          <input
            autoFocus
            className="field"
            placeholder="Mahsulot nomi yoki brend…"
            value={linkQ}
            onChange={(e) => setLinkQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && linkResults.length === 1) void linkTo(linkResults[0]) }}
          />
          <div className="max-h-80 overflow-y-auto divide-y divide-ink-100 rounded-lg border border-ink-200">
            {linkResults.map((p) => (
              <button
                key={p.id}
                disabled={linking}
                onClick={() => void linkTo(p)}
                className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-ink-50 disabled:opacity-40"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold line-clamp-2 sm:truncate">{p.name}</div>
                  <div className="text-xs text-ink-400">{p.brand}{p.barcode ? ` · ${p.barcode}` : ''}</div>
                </div>
                <span className="text-xs font-semibold text-ink-500 shrink-0">Biriktirish</span>
              </button>
            ))}
            {!linkResults.length && (
              <div className="p-6 text-center text-sm text-ink-400">Topilmadi</div>
            )}
          </div>
        </div>
      </Modal>
    </Page>
  )
}
