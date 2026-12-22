import { build } from 'vite'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'

export const origin = 'http://127.0.0.1:5199'
export async function sandbox(headless = true) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE records (store TEXT, id TEXT, body TEXT, PRIMARY KEY(store,id))')
  const put = db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)')
  const read = db.prepare('SELECT body FROM records WHERE store=? ORDER BY rowid LIMIT ? OFFSET ?')
  process.env.VITE_CUSTOMER_CREDIT = 'true'
  process.env.VITE_SUPABASE_URL = origin
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-only'
  const bundle = await build({
    logLevel: 'error', envFile: false,
    build: { write: false }
  })
  const files = new Map(bundle.output.map(f => ['/' + f.fileName, f.code ?? f.source]))
  if (![...files.values()].some(body => String(body).includes(origin))) throw Error('Missing isolated endpoint')
  const browser = await chromium.launch({headless, channel:existsSync(chromium.executablePath()) ? undefined : 'chrome'})
  const context = await browser.newContext({ serviceWorkers:'block', viewport:{width:1280,height:900} })
  const blocked = []
  await context.routeWebSocket(/.*/, socket => {
    if (!socket.url().startsWith(origin.replace('http:', 'ws:') + '/realtime/')) blocked.push('external socket')
    // Never connect to a server.
  })
  await context.route('**/*', route => {
    const req = route.request()
    const {origin: host, pathname, searchParams} = new URL(req.url())
    const reject = () => { blocked.push(pathname); return route.abort() }
    if (host === 'https://fonts.googleapis.com') return route.fulfill({contentType:'text/css',body:''})
    if (host !== origin) return reject()
    const path = pathname === '/' ? '/index.html' : pathname
    if (files.has(path)) return route.fulfill({
      body: Buffer.from(files.get(path)),
      contentType: path.endsWith('.wasm') ? 'application/wasm' : path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html'
    })
    const user = {id:'test-shop',email:'shop@example.invalid'}
    if (path === '/auth/v1/token' && req.postDataJSON().email === user.email)
      return route.fulfill({json:{user,access_token:'test-session',refresh_token:'test-refresh',expires_in:3600,token_type:'bearer'}})
    if (path === '/auth/v1/user') return route.fulfill({json:user})
    const store = path.match(/^\/rest\/v1\/(\w+)$/)?.[1]
    if (!store || req.headers().authorization !== 'Bearer test-session') return reject()
    if (req.method() === 'GET' && searchParams.get('user_id') === 'eq.' + user.id)
      return route.fulfill({json:read.all(store,Number(searchParams.get('limit') ?? 1000),Number(searchParams.get('offset'))).map(r=>JSON.parse(r.body))})
    if (req.method() === 'POST') {
      const rows = [req.postDataJSON()].flat()
      if (rows.some(r => r.user_id !== user.id || !r.id)) return reject()
      for (const row of rows) put.run(store,row.id,JSON.stringify(row))
      return route.fulfill({status:201,body:''})
    }
    return reject()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  return {browser,page,blocked,db}
}
