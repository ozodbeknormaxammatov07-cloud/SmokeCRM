# Customer credit (Qarz)

The isolated browser suite and scripts/demo.mjs enable this feature. Normal Vite builds
keep it off until VITE_CUSTOMER_CREDIT=true is set. No schema changes run at startup.

## Daily use

- Open Qarz and choose + Mijoz. Name is required. Phone and notes are optional.
- For existing balances, open the customer and choose + Qarz. These entries do not
  change product stock, sales or cash. Enter the due date if known.
- For a new sale, use Sotuv, Qarz, select or create the customer, then Qarzga sotish.
  The sale reduces inventory and counts in sales and profit once. The optional due date
  applies to each sale line. Do not add another manual debt for the same sale.
- For a partial sale, select Naqd, Plastik or Click and check Qisman to'lov.
  Enter the amount received and choose a customer. Only the unpaid portion becomes
  debt. A 100,000 sale with 60,000 cash adds 60,000 to the drawer and 40,000
  to the selected customer's balance. The upfront amount is part of the sale,
  not a separate repayment. For multiple items it is distributed proportionally
  in whole so'm, so cancelling a line reverses that line's share.
- Choose To'lov olish for a partial or full repayment. Naqd enters the drawer once.
  Plastik and Click reduce debt without changing drawer cash. Receipts do not create
  another sale. Payments cover earliest deadlines first, then undated debts.
- An unpaid amount becomes overdue the day after its deadline in the device time zone.
  Yopilgan lists customers with settled debts. New customers appear in Barchasi.
- Both roles can add customers, record credit and collect payments. Only administrators
  can edit customer details or cancel credit records in the interface. Cancel a credit
  sale in Sotuv or Hisobot, not by posting a fake payment. Reverse payments first if a
  cancellation would cause a negative balance. Role restrictions follow the existing
  client-side staff model. The database authenticates shops.

## Release checklist

Follow docs/safeguards.md. Use an isolated Supabase project with test data first.
Apply supabase/customer_credit.sql once after schema.sql. Test authenticated reads,
writes, simultaneous payments, Realtime and recovery before release. Check that no
legacy till is still using an older client before posting real credit. Older clients
do not understand debt backups or cash receipts.

Set VITE_CUSTOMER_CREDIT=true at build time after the migration. When enabled, Kassa
and the dashboard calculate drawer cash from all transactions instead of the latest
300. Reconcile against a physical count before rollout. Verify total debt, payments,
cash and stock after an offline restore. JSON backups with customer data use version 3.
The Excel sales download is not a customer backup. Protect contact data in exports.

Do not roll back to a credit-unaware build or restore a pre-credit backup over later
credit activity. Pause writes and reconcile in a separate copy before recovery.
