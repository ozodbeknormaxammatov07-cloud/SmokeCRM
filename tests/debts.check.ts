import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { commitCart, createProduct, exportBackup, restoreBackup, resetAllData, voidTransaction } from '../src/lib/db'
import { allocateUpfront, saveDebtor, recordDebt, voidDebt, statement, groupDebts } from '../src/lib/debts'
import { drawerBalance, revenueByMethod } from '../src/lib/kassa'

async function main() {
  const admin = {name:'Admin', role:'admin' as const}
  const cashier = {name:'Ali', role:'cashier' as const}
  const d = await saveDebtor({name:'Test',phone:'+998 90 123 45 67',note:''})
  await assert.rejects(saveDebtor({name:'Other',phone:'998901234567',note:''}))
  await createProduct({name:'Sample',brand:'Demo',cost_price:5,selling_price:10,current_stock:100,reorder_threshold:2,active:true},admin)
  const product = (await exportBackup()).products[0]
  const lines = [{product,quantity:5,unit_price:10}]
  const credit = {debtor_id:d.id,due_date:'2020-01-01'}
  await assert.rejects(commitCart('SALE',lines,cashier,'','credit'))
  await assert.rejects(commitCart('SALE',lines,cashier,'','credit',{...credit,due_date:'2026-02-31'}))
  await commitCart('SALE',lines,cashier,'','credit',credit)
  const debt = async () => {
    const b = await exportBackup()
    return statement(groupDebts(b.debt_entries!,b.transactions).get(d.id) ?? [], '2026-01-01')
  }
  const cash = async () => {
    const b = await exportBackup()
    return drawerBalance(b.transactions,b.payments,b.cash_movements,b.debt_entries)
  }
  const b = await exportBackup()
  assert.equal(b.products[0].current_stock,95)
  assert.equal(revenueByMethod(b.transactions).credit,50)
  assert.equal(await cash(),0)
  assert.equal((await debt()).overdue,50)
  const opening = await recordDebt({debtor_id:d.id,kind:'debt',amount:30,note:'Opening'},admin)
  const pay = (amount:number,method:'cash'|'card'|'click') =>
    recordDebt({debtor_id:d.id,kind:'payment',amount,method,note:''},cashier)
  await assert.rejects(pay(0,'cash'))
  await assert.rejects(pay(-2,'cash'))
  await assert.rejects(pay(81,'cash'))
  const first = await pay(20,'cash')
  assert.equal(await cash(),20)
  assert.equal((await debt()).overdue,30)
  const result = await Promise.allSettled([pay(60,'card'),pay(60,'click')])
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await debt()).balance,0)
  assert.equal(await cash(),20)
  const sale = b.transactions.find(t=>t.payment_method==='credit')!
  await assert.rejects(voidTransaction(sale,admin))
  await assert.rejects(voidDebt(opening,admin))
  await assert.rejects(voidDebt(first,cashier))
  const saved = await exportBackup()
  assert.equal(saved.version,3)
  await resetAllData()
  await restoreBackup(JSON.parse(JSON.stringify(saved)))
  assert.equal((await debt()).paid,80)
  await voidDebt(first,admin)
  assert.equal(await cash(),0)
  await assert.rejects(voidDebt(first,admin))
  for(const r of result) if(r.status==='fulfilled') await voidDebt(r.value,admin)
  await voidTransaction(sale,admin)
  assert.equal((await debt()).balance,30)
  assert.equal((await exportBackup()).products[0].current_stock,100)
  await voidDebt(opening,admin)
  assert.equal((await debt()).balance,0)
  const basket = [{product, quantity:5, unit_price:20000}]
  const split = (amount:number, method:'cash'|'card'|'click'='cash') =>
    commitCart('SALE', basket, cashier, '', 'credit', {...credit, upfront:{amount,method}})
  for (const invalid of [-1,0,0.5,100000,100001,NaN]) await assert.rejects(split(invalid))
  assert.deepEqual(allocateUpfront([33333,33333,33334], {amount:60000,method:'cash'}), [19999,20000,20001])
  for (const method of ['cash','card','click'] as const) {
    const res = await split(60000,method)
    assert.equal(res.total,100000)
    const snapshot = await exportBackup()
    const line = snapshot.transactions.find(t => t.ref_id === res.ref_id)!
    assert.equal(snapshot.products[0].current_stock,95)
    assert.equal(line.profit,99975)
    assert.equal(revenueByMethod(snapshot.transactions)[method],60000)
    assert.equal(revenueByMethod(snapshot.transactions).credit,40000)
    assert.equal(await cash(),method==='cash'?60000:0)
    assert.equal((await debt()).balance,40000)
    assert.equal((await debt()).overdue,40000)
    await assert.rejects(pay(40001,'cash'))
    await restoreBackup(JSON.parse(JSON.stringify(snapshot)))
    assert.equal((await debt()).balance,40000)
    const receipt = await pay(40000,'cash')
    assert.equal((await debt()).balance,0)
    assert.equal(await cash(),method==='cash'?100000:40000)
    await assert.rejects(voidTransaction(line,admin))
    await voidDebt(receipt,admin)
    await voidTransaction(line,admin)
    assert.equal((await debt()).balance,0)
    assert.equal(await cash(),0)
    assert.equal((await exportBackup()).products[0].current_stock,100)
  }
  console.log('PASS partial payment: cash, card, Click, debt, stock, refund and restore')
  console.log('PASS customer credit, receipts, dues, duplicate payments, backup and reversals')
}
main().catch(e=>{console.error(e);process.exitCode=1})
