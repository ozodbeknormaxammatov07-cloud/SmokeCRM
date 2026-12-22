import { useState } from 'react'
import { Modal } from './ui'
import { saveDebtor, type Debtor } from '../lib/debts'

export default function DebtorForm({customer, close, saved}: {
  customer?: Debtor; close: () => void; saved: (d: Debtor) => void
}) {
  const [name, setName] = useState(customer?.name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [note, setNote] = useState(customer?.note ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      saved(await saveDebtor({name,phone,note}, customer?.id))
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Xatolik')
      setBusy(false)
    }
  }
  return <Modal open title={customer ? 'Mijozni tahrirlash' : 'Yangi mijoz'} onClose={() => !busy && close()}>
    <form className="space-y-3" onSubmit={e => {e.preventDefault(); void submit()}}>
      <label className="block text-sm font-medium">Ism
        <input required autoFocus className="field mt-1" value={name} onChange={e=>setName(e.target.value)} />
      </label>
      <label className="block text-sm font-medium">Telefon
        <input type="tel" placeholder="+998" className="field mt-1" value={phone} onChange={e=>setPhone(e.target.value)} />
      </label>
      <label className="block text-sm font-medium">Izoh
        <input className="field mt-1" value={note} onChange={e=>setNote(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button className="btn-primary w-full" disabled={busy || !name.trim()}>Saqlash</button>
    </form>
  </Modal>
}
