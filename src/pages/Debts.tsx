import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, BookUser, ChevronRight, Pencil, Phone, Plus, Search } from 'lucide-react'
import { Empty, Kpi, Modal, Page } from '../components/ui'
import DebtorForm from '../components/DebtorForm'
import { useStore } from '../store'
import { recordDebt, statement, voidDebt, type Debtor, type DebtEntry } from '../lib/debts'
import { dateLabel, dateTimeLabel, isoDay, money, num, startOfDay } from '../lib/format'

const methods = {cash:'Naqd', card:'Plastik', click:'Click'}
const labels = {sale:'Qarzga sotuv', debt:'Qarz', payment:"To'lov"}
const filters = ['Barchasi', 'Qarzdorlar', 'Kechikkan', 'Yopilgan']
const dueLabel = (date: string) => dateLabel(startOfDay(date))

export default function Debts() {
  const {debtors, debtGroups, actor, toast} = useStore()
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(0)
  const [modal, setModal] = useState<'new'|'edit'|'payment'|'debt'|null>(null)
  const [today, setToday] = useState(() => isoDay(Date.now()))
  useEffect(() => {
    const timer = setInterval(() => setToday(isoDay(Date.now())), 60000)
    return () => clearInterval(timer)
  }, [])
  const currentId = params.get('mijoz')
  useEffect(() => setModal(null), [currentId])
  const close = () => setModal(null)
  const rows = useMemo(() => debtors.map(d => ({...d, ...statement(debtGroups.get(d.id) ?? [], today)}))
    .sort((a,b) => b.overdue-a.overdue || b.balance-a.balance || a.name.localeCompare(b.name)),
    [debtors, debtGroups, today])
  const selected = rows.find(d => d.id === currentId)
  const needle = query.toLowerCase().trim()
  const visible = rows.filter(d => [true,d.balance>0,d.overdue>0,d.balance===0 && d.total>0][filter] &&
    (d.name.toLowerCase().includes(needle) || d.phone.replace(/\D/g,'').includes(needle.replace(/[ ()+-]/g,''))))
  const open = (d: Debtor) => setParams({mijoz:d.id})
  async function cancel(id: string) {
    if (!confirm('Yozuv bekor qilinsinmi?')) return
    try { await voidDebt(id, actor); toast('Bekor qilindi') }
    catch (e) { toast(e instanceof Error ? e.message : 'Xatolik','err') }
  }

  if (selected) return <Page title={selected.name} actions={<>
    <button className="btn-ghost" onClick={()=>{close(); setParams({})}}><ArrowLeft size={16}/>Qarz</button>
    {actor.role === 'admin' && <button className="btn-ghost" onClick={()=>setModal('edit')}><Pencil size={16}/>Tahrirlash</button>}
  </>}>
    <section className="card p-5 mb-4">
      <div className="text-xs font-semibold text-ink-500">Qolgan qarz</div>
      <div className="text-3xl font-bold num mt-1 break-all">{money(selected.balance)}</div>
      {selected.overdue>0 && <div className="text-sm text-red-700 mt-1">Kechikkan · {money(selected.overdue)}</div>}
      {selected.nextDue && <div className="text-sm mt-1">Muddat · {dueLabel(selected.nextDue)}</div>}
      {selected.phone && <a href={'tel:'+selected.phone.replace(/[^+0-9]/g,'')} className="inline-flex items-center gap-2 text-sm mt-2 text-ink-600"><Phone size={15}/>{selected.phone}</a>}
      {selected.note && <div className="text-sm text-ink-500 mt-1 break-words">{selected.note}</div>}
      <div className="flex flex-wrap gap-x-6 gap-y-1 py-4 text-sm">
        <span>Jami qarz · {money(selected.total)}</span><span className="text-emerald-700">To'langan · {money(selected.paid)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary flex-1 sm:flex-none" disabled={selected.balance<=0} onClick={()=>setModal('payment')}>To'lov olish</button>
        <button className="btn-ghost" onClick={()=>setModal('debt')}>+ Qarz</button>
      </div>
    </section>
    <section className="card divide-y divide-ink-100">
      <h2 className="font-semibold p-4">Qarz tarixi</h2>
      {!selected.history.length && <div className="p-5 text-sm text-ink-500">Yozuvlar yo'q</div>}
      {selected.history.map(l=><div key={l.kind+l.id} className="px-4 py-3 text-sm">
        <div className={'flex flex-wrap gap-2 justify-between font-semibold '+(l.voided?'line-through text-ink-400':'')}>
          <span>{labels[l.kind]}{l.method ? ' · '+methods[l.method] : ''}</span>
          <span className={l.kind==='payment'?'text-emerald-700':''}>{l.kind==='payment'?'−':'+'}{money(l.amount)}</span>
        </div>
        {!!l.paid_now && l.paid_via && <div className="text-xs text-ink-500 mt-1">
          Jami {money(l.amount+l.paid_now)} · {methods[l.paid_via]} {money(l.paid_now)}
        </div>}
        {l.note && <div className="break-words mt-1">{l.note}</div>}
        {!!l.remaining && l.due_date && <div className={l.due_date<today?'text-red-700':'text-ink-600'}>
          Muddat · {dueLabel(l.due_date)} · {money(l.remaining)}
        </div>}
        <div className="mt-1 flex flex-wrap justify-between gap-2 text-ink-500 text-xs">
          <span>{dateTimeLabel(l.ts)} · {l.user_name}</span>
          {l.voided ? <span>Bekor qilingan {l.voided_by}</span> : actor.role==='admin' && l.kind!=='sale' &&
            <button className="text-red-700 font-semibold" onClick={()=>void cancel(l.id)}>Bekor qilish</button>}
        </div>
      </div>)}
    </section>
    {modal==='edit' && <DebtorForm customer={selected} close={close} saved={()=>toast('Saqlandi')} />}
    {(modal==='payment'||modal==='debt') && <EntryForm key={selected.id} customer={selected} kind={modal} close={close}/>}
  </Page>

  return <Page title="Qarz" actions={<button className="btn-primary" onClick={()=>setModal('new')}><Plus size={17}/>Mijoz</button>}>
    <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 mb-4 [&_.num]:break-all">
      <div className="col-span-2 sm:col-span-1"><Kpi label="Jami qarz" value={money(rows.reduce((s,d)=>s+d.balance,0))}/></div>
      <Kpi label="Qarzdorlar" value={num(rows.filter(d=>d.balance>0).length)}/>
      <Kpi label="Kechikkan" value={money(rows.reduce((s,d)=>s+d.overdue,0))} tone={rows.some(d=>d.overdue)?'bad':'default'}/>
    </div>
    <section className="card p-3 mb-4 space-y-3">
      <div className="relative">
        <Search size={17} className="absolute top-3.5 left-3 text-ink-400"/>
        <input className="field pl-10" placeholder="Ism yoki telefon" aria-label="Ism yoki telefon" value={query} onChange={e=>setQuery(e.target.value)}/>
      </div>
      <div className="grid grid-cols-2 min-[380px]:grid-cols-4 sm:flex gap-1.5">{filters.map((label,i)=>
        <button key={label} aria-pressed={filter===i} onClick={()=>setFilter(i)}
          className={'btn text-xs px-1 sm:px-3 '+(i===filter?'btn-primary':'btn-ghost')}>{label}</button>)}</div>
    </section>
    {!visible.length ? <Empty icon={BookUser} title={rows.length?'Mijoz topilmadi':"Mijozlar yo'q"}/> :
      <section className="card divide-y divide-ink-100 overflow-hidden">
        {visible.map(d=><button key={d.id} onClick={()=>open(d)} className="w-full text-left flex items-center gap-3 p-4 hover:bg-ink-50">
          <div className="min-w-0 flex-1">
            <div className="font-semibold truncate">{d.name}</div>
            {d.phone && <div className="text-xs text-ink-500">{d.phone}</div>}
          </div>
          <div className="text-right text-sm max-w-[56%] break-words">
            <div className={'font-semibold num '+(d.balance?'':'text-emerald-700')}>{money(d.balance)}</div>
            {d.nextDue && <div className={'text-xs '+(d.overdue?'text-red-700':'text-ink-500')}>{d.overdue?'Kechikkan · ':''}{dueLabel(d.nextDue)}</div>}
          </div>
          <ChevronRight size={16} className="text-ink-400"/>
        </button>)}
      </section>}
    {modal==='new' && <DebtorForm close={close} saved={open}/>}
  </Page>
}

function EntryForm({customer, kind, close}: {customer:Debtor & {balance:number}; kind:DebtEntry['kind']; close:()=>void}) {
  const {actor, toast} = useStore()
  const [amount,setAmount] = useState('')
  const [method,setMethod] = useState<NonNullable<DebtEntry['method']>>('cash')
  const [due,setDue] = useState('')
  const [note,setNote] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const payment = kind==='payment'
  const value = Number(amount.replace(/\s/g,''))
  const valid = Number.isSafeInteger(value) && value>0 && (!payment || value<=customer.balance)
  async function save() {
    if (!valid || busy) return
    setBusy(true)
    try {
      await recordDebt({debtor_id:customer.id, kind, amount:value, method, due_date:due, note}, actor)
      toast(payment ? "To'lov saqlandi" : 'Qarz saqlandi')
      close()
    } catch(e) {
      setError(e instanceof Error ? e.message : 'Xatolik')
      setBusy(false)
    }
  }
  return <Modal open title={payment?"To'lov olish":"Qarz qo'shish"} onClose={()=>!busy && close()}>
    <form className="space-y-4 text-sm" onSubmit={e=>{e.preventDefault(); void save()}}>
      <div className="font-semibold break-words">{customer.name} · {money(customer.balance)}</div>
      <label className="block">Summa
        <input className="field mt-1" required autoFocus inputMode="numeric" value={amount}
          onChange={e=>{if (/^[\d\s]*$/.test(e.target.value)) setAmount(e.target.value)}}/>
      </label>
      {payment ? <>
        <button type="button" className="font-semibold underline" onClick={()=>setAmount(String(customer.balance))}>To'liq to'lash</button>
        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(methods) as (keyof typeof methods)[]).map(k=>
            <button key={k} type="button" aria-pressed={method===k} onClick={()=>setMethod(k)}
              className={method===k?'btn-primary':'btn-ghost'}>{methods[k]}</button>)}
        </div>
      </> : <label className="block">Qaytarish muddati (ixtiyoriy)
        <input type="date" className="field mt-1" value={due} onChange={e=>setDue(e.target.value)}/>
      </label>}
      <label className="block">Izoh
        <input className="field mt-1" value={note} onChange={e=>setNote(e.target.value)}/>
      </label>
      {valid && <div>Yangi qoldiq · {money(customer.balance + (payment ? -value : value))}</div>}
      {payment && value>customer.balance && <p className="text-red-700">To'lov qarzdan oshmasligi kerak</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button disabled={busy || !valid} className="btn-primary w-full">Saqlash</button>
    </form>
  </Modal>
}
