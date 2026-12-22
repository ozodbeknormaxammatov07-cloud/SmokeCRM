# SmokeCRM change and rollback checklist

Baseline for this review is 16f682d on main. Confirm the actual deployed revision separately.
The running localhost:5173 app can write to the shared Supabase shop. Keep tests off it.
The older IndexedDB description in README is obsolete. The app hydrates a memory cache from Supabase.

## Safe development

- Use Node 24, npm ci and npx playwright install chromium (installed Chrome also works).
- Use node scripts/demo.mjs for manual testing. Only the launched window is isolated.
  Invent a staff name and password. Never import actual records. Close to discard.
  Restart after code changes. The virtual URL does not serve other browsers.
- Run npm run check, npm run build, npm run e2e and node scripts/verify-backup.mjs --self-test.
  The GitHub workflow runs these checks on push and pull requests once published.
  It has no deployment step. Keep credentials and customer data out of Git and CI.
- The test browser serves a fresh build through Playwright interception, simulates shop login
  and uses in-memory SQLite for REST reads and upserts. No requests are forwarded.
  Realtime, real authentication, SQL constraints, RLS and simultaneous tills need a
  separate disposable Supabase project before releasing changes affecting those paths.
  Never point those tests at the live project. Check two shops cannot read or alter each
  other's records, simultaneous last-item sales and network failure between related writes.

## Permissions review

App.tsx and lib/auth.ts allow cashiers sales and product browsing. Admin access covers
dashboard, receiving, suppliers, orders, reports, cash drawer, staff, product changes and voids.
The browser tests check routes, navigation and hidden cost columns. The checked-in SQL
policies scope records to the shop login. Staff share this identity. Hiding controls
does not enforce staff roles at the database. Review server-side authorization before
giving untrusted devices access. No deployed policies were inspected or changed.

## Recovery gate

1. Before release record the deployed artifact, revision, schema version and backup time.
   Obtain a verified full provider recovery point covering database and accounts.
   Rehearse recovery in a separate authorized environment. Keep the original untouched.
2. For an existing business JSON export run node scripts/verify-backup.mjs "absolute-file-path"
   locally outside CI. Store the file outside the repo. This checks IDs and restore/re-export
   equality including ledger-derived stock. Compare counts, stock, sales, debts and cash
   against independent dated totals. A round trip cannot detect missing source rows.
   JSON excludes staff accounts, deleted products, auth and database configuration.
3. Stop release for failed checks, missing recovery evidence or unexplained differences.
   Keep schema changes additive and compatible with the previous app. Review and approve
   deployment separately. Never use reset or in-app restore to test recovery on live data.
4. On regression pause affected writes, preserve new transactions and logs, and roll back
   the application to the recorded artifact if schema-compatible. Check login, stock,
   cash and reports against the recorded totals and intervening activity. If data is
   affected, reconcile in a separate restored copy first. Obtain explicit approval for
   any live repair. Restore clears stores before writing them and can fail partway.
   Resume sales only after reconciliation and owner sign-off.
