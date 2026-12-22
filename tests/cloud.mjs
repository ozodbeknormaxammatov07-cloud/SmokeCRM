import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

// Replace the entire client module before evaluating the loader. No credentials or network.
const result = await build({
  entryPoints: ['src/lib/idb.ts'], platform: 'node', format: 'esm', write: false, bundle: true,
  plugins: [{
    name: 'fake-shop',
    setup(api) {
      api.onLoad({filter: /[\\/]supabase\.ts$/}, () => ({ contents: 'export const supabase = globalThis.fakeShop' }))
    },
  }],
})
let active = 0, peak = 0, subscriptions = 0, notifications = 0
const requests = []
const productListeners = []
globalThis.fakeShop = {
  from(table) {
    return { select: () => ({ eq: (column, uid) => ({
      async range(start, end) {
        assert.equal(column, 'user_id')
        assert.equal(end, start + 999)
        requests.push([table, start])
        peak = Math.max(peak, ++active)
        await delay(uid === 'slow' ? 150 : 50)
        active--
        if (uid === 'broken' && table === 'payments') return { error: { message: 'unavailable' } }
        if (table === 'products') return { data: [{ id: uid, name: uid }] }
        if (table !== 'transactions') return { data: [] }
        return { data: Array.from({ length: start === 0 ? 1000 : 1 }, (_, i) => ({
          id: String(start + i), product_id: uid, type: start ? 'SALE' : 'RESTOCK', quantity: start ? 3 : 1,
        })) }
      },
    }) }) }
  },
  channel: () => ({
    on(_, filter, callback) {
      if (filter.table === 'products') productListeners.push(callback)
      return this
    },
    subscribe() { subscriptions++ },
  }),
  removeChannel() {},
}
const db = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
const products = () => db.tx(['products'], 'readonly', t => db.getAll(t, 'products'))
db.subscribe(() => notifications++)
const before = performance.now()
const loading = db.startCloud('test')
const pendingRead = products()
await loading
const elapsed = Math.round(performance.now() - before)
console.log({ elapsed, peak, requests: requests.length })
const rows = await pendingRead
assert.equal(rows.length, 1)
assert.equal(rows[0].current_stock, 997)
assert.equal(subscriptions, 1)
assert.equal(notifications, 1)
assert.equal(peak, 10)
assert.equal(requests.length, 11)
assert.deepEqual(requests.filter(([t]) => t === 'transactions').map(r => r[1]), [0, 1000])
await db.stopCloud()
const count = notifications
await assert.rejects(db.startCloud('broken'), /payments: unavailable/)
await assert.rejects(products(), /payments: unavailable/)
assert.equal(notifications, count)
assert.equal(subscriptions, 1)
await db.stopCloud()
const stale = db.startCloud('slow')
await db.stopCloud()
await db.startCloud('new')
await stale
assert.deepEqual((await products()).map(p => p.id), ['new'])
assert.equal(subscriptions, 2)
const update = { eventType: 'UPDATE', new: { id: 'new', name: 'Updated' }, old: {} }
productListeners[0](update)
assert.equal((await products())[0].name, 'new')
productListeners[1](update)
assert.equal((await products())[0].name, 'Updated')
await db.stopCloud()
assert.deepEqual(await products(), [])
console.log('PASS parallel reads, pagination, stock, failed load, retry and shop switch')
