import { STORES, get, getAll, newId, put, tx, type Txn } from './idb'
import { isoDay, startOfDay } from './format'
import type { Role, Transaction } from './types'

type Actor = { name: string; role: Role }
export interface Debtor {
  id: string
  name: string
  phone: string
  note: string
  updated_at: number
}
export interface DebtEntry {
  id: string
  debtor_id: string
  ts: number
  kind: 'debt' | 'payment'
  amount: number
  method?: 'cash' | 'card' | 'click'
  due_date?: string
  note: string
  user_name: string
  user_role: Role
  voided?: boolean
  voided_by?: string
  voided_at?: number
}
export interface DebtLine extends Omit<DebtEntry,'kind'> {
  kind: DebtEntry['kind'] | 'sale'
  remaining?: number
  paid_now?: number
  paid_via?: Transaction['paid_via']
}
export type Credit = {
  debtor_id: string
  due_date?: string
  upfront?: {amount: number; method: NonNullable<Transaction['paid_via']>}
}

export function unpaid(t: Transaction) {
  return t.total_amount - (t.paid_now ?? 0)
}

// Split the upfront receipt across lines, rounding cumulative shares to whole so'm.
// This keeps the exact basket split even when a sale line is later reversed.
export function allocateUpfront(amounts: number[], upfront: Credit['upfront']) {
  const total = amounts.reduce((sum,n) => sum + n, 0)
  if (!Number.isSafeInteger(total) || amounts.some(n => !Number.isSafeInteger(n) || n <= 0))
    throw Error("Qarz summasini tekshiring")
  if (!upfront) return amounts.map(() => 0)
  const {amount,method} = upfront
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount >= total || !['cash','click','card'].includes(method))
    throw Error("Qisman to'lovni tekshiring")
  let cumulative = 0, allocated = 0
  return amounts.map(n => {
    cumulative += n
    const target = Number(BigInt(amount) * BigInt(cumulative) / BigInt(total))
    const share = target - allocated
    allocated = target
    return share
  })
}

export function checkDue(date?: string) {
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isoDay(startOfDay(date)) !== date))
    throw Error("Muddatni tekshiring")
}

export function statement(lines: DebtLine[], today = isoDay(Date.now())) {
  const live = lines.filter(l => !l.voided)
  const paid = live.reduce((s,l) => s + (l.kind === 'payment' ? l.amount : 0), 0)
  let credit = paid, total = 0, overdue = 0
  let nextDue: string | undefined
  const remaining = new Map<string, number>()
  // Apply receipts to the earliest deadlines first, then to undated debts.
  for (const l of live.filter(l => l.kind !== 'payment').sort((a,b) =>
    (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31') || a.ts - b.ts || a.id.localeCompare(b.id))) {
    total += l.amount
    const left = Math.max(0, l.amount - credit)
    credit = Math.max(0, credit - l.amount)
    remaining.set(l.id, left)
    if (left && l.due_date) {
      nextDue ??= l.due_date
      if (l.due_date < today) overdue += left
    }
  }
  return { total, paid, balance: total - paid, overdue, nextDue,
    history: lines.map(l => ({...l, remaining: remaining.get(l.id)})).sort((a,b) => b.ts-a.ts) }
}

export function groupDebts(entries: DebtEntry[], sales: Transaction[]) {
  const groups = new Map<string, DebtLine[]>()
  function add(line: DebtLine) {
    if (!groups.has(line.debtor_id)) groups.set(line.debtor_id, [])
    groups.get(line.debtor_id)!.push(line)
  }
  entries.forEach(add)
  for (const t of sales) {
    if (!t.debtor_id || t.payment_method !== 'credit' || t.type !== 'SALE' || t.reversal_of) continue
    add({id:t.id, debtor_id:t.debtor_id, kind:'sale', amount:unpaid(t), ts:t.ts,
      paid_now:t.paid_now, paid_via:t.paid_via,
      due_date:t.due_date, user_name:t.user_name, user_role:t.user_role, voided:t.voided,
      note:[t.product_name + ' × ' + t.quantity, t.note].filter(Boolean).join(' · ')})
  }
  return groups
}

export async function balanceIn(t: Txn, id: string) {
  const groups = groupDebts(await getAll<DebtEntry>(t, STORES.debt_entries), await getAll<Transaction>(t, STORES.transactions))
  return statement(groups.get(id) ?? []).balance
}

export async function saveDebtor(input: Pick<Debtor,'name'|'phone'|'note'>, id?: string) {
  const name = input.name.trim(), phone = input.phone.trim()
  if (!name) throw Error('Ismni kiriting')
  const digits = phone.replace(/\D/g,'')
  if (phone && (!/^\+?[\d ()-]+$/.test(phone) || digits.length < 7 || digits.length > 15)) throw Error('Telefon raqamini tekshiring')
  return tx([STORES.debtors], 'readwrite', async t => {
    const rows = await getAll<Debtor>(t, STORES.debtors)
    if (id && !rows.some(r => r.id === id)) throw Error('Mijoz topilmadi')
    if (rows.some(r => r.id !== id && (digits ? r.phone.replace(/\D/g,'') === digits : !r.phone && r.name.toLowerCase() === name.toLowerCase())))
      throw Error('Bu mijoz mavjud')
    const customer = {id: id ?? newId(), name, phone, note:input.note.trim(), updated_at:Date.now()}
    await put(t, STORES.debtors, customer)
    return customer
  })
}

export async function recordDebt(input: Pick<DebtEntry,'debtor_id'|'amount'|'method'|'kind'|'note'|'due_date'>, actor: Actor) {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw Error("Musbat butun summa kiriting")
  const payment = input.kind === 'payment'
  if (payment && !['cash','card','click'].includes(input.method ?? '')) throw Error("To'lov turini tanlang")
  checkDue(input.due_date)
  return tx([STORES.debtors, STORES.debt_entries, STORES.transactions], 'readwrite', async t => {
    if (!await get(t, STORES.debtors, input.debtor_id)) throw Error('Mijoz topilmadi')
    if (payment && input.amount > await balanceIn(t,input.debtor_id)) throw Error("To'lov qarzdan oshmasligi kerak")
    const row: DebtEntry = { ...input, id:newId(), ts:Date.now(), user_name:actor.name, user_role:actor.role,
      method:payment ? input.method : undefined, due_date:payment ? undefined : input.due_date || undefined,
      note:input.note.trim(), voided:false }
    await put(t, STORES.debt_entries, row)
    return row.id
  })
}

export async function voidDebt(id: string, actor: Actor) {
  if (actor.role !== 'admin') throw Error('Faqat administrator')
  await tx([STORES.debt_entries, STORES.transactions], 'readwrite', async t => {
    const row = await get<DebtEntry>(t, STORES.debt_entries, id)
    if (!row || row.voided) throw Error('Yozuv topilmadi yoki bekor qilingan')
    if (row.kind === 'debt' && row.amount > await balanceIn(t,row.debtor_id))
      throw Error("Avval to'lovni bekor qiling")
    await put(t, STORES.debt_entries, {...row, voided:true, voided_at:Date.now(), voided_by:actor.name})
  })
}

export function debtCash(entries: DebtEntry[]) {
  return entries.reduce((sum,e) => sum + (!e.voided && e.kind === 'payment' && e.method === 'cash' ? e.amount : 0), 0)
}
