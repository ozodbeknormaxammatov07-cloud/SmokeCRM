import { rejects } from 'node:assert/strict'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'

// No cloud client is included in this process, even if credentials exist.
const result = await build({
  entryPoints: ['src/lib/db.ts'], platform: 'node', bundle: true, format: 'esm', write: false,
  plugins: [{
    name: 'no-cloud',
    setup(api) {
      api.onLoad({ filter: /[\\/]supabase\.ts$/ }, () => ({ contents: 'export const supabase = null' }))
    }
  }]
})
const { restoreBackup, exportBackup } = await import('data:text/javascript;base64,' +
  Buffer.from(result.outputFiles[0].contents).toString('base64'))
const stores = ['products','transactions','suppliers','purchase_orders','deliveries','payments','cash_movements','debtors','debt_entries']
const byId = rows => new Map(rows.map(row => [row.id, row]))

async function verify(data) {
  if (data.format !== 'tamaki-savdo' || ![1,2,3].includes(data.version)) throw Error('Unknown backup format')
  for (const [i, store] of stores.entries()) {
    if (((data.version === 1 && i >= 2) || (data.version < 3 && i >= 7)) && !(store in data)) data[store] = []
    const rows = data[store]
    if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== 'string' || !row.id) ||
        byId(rows).size !== rows.length) throw Error('Missing store, invalid or duplicate ID in ' + store)
  }
  await restoreBackup(structuredClone(data))
  const restored = await exportBackup()
  for (const store of stores) {
    if (!isDeepStrictEqual(byId(data[store]), byId(restored[store]))) throw Error('Round trip mismatch in ' + store)
  }
  console.log('Offline round trip passed', Object.fromEntries(stores.map(s => [s,data[s].length])))
}

try {
  if (!process.argv[2]) throw Error('Supply a local CRM JSON export or --self-test')
  if (process.argv[2] === '--self-test') {
    const fixture = await exportBackup()
    fixture.products.push({id:'p',name:'Example',current_stock:5})
    fixture.transactions.push({id:'t',type:'RESTOCK',product_id:'p',quantity:5})
    await verify(fixture)
    fixture.products[0].current_stock = 7
    await rejects(verify(fixture), /mismatch in products/)
    fixture.products.push(fixture.products[0])
    await rejects(verify(fixture), /duplicate ID/)
    console.log('Rejected inconsistent stock and duplicate IDs')
  } else {
    await verify(JSON.parse(await readFile(process.argv[2], 'utf8')))
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message)
  process.exitCode = 1
}
