-- One-time migration after schema.sql. Enable VITE_CUSTOMER_CREDIT=true only after migration.
begin;
create table public.debtors (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null check (length(trim(name)) > 0),
  phone text not null default '',
  note text not null default '',
  updated_at bigint not null,
  primary key(user_id,id)
);
create unique index debtor_phone on public.debtors(user_id, regexp_replace(phone, '[^0-9]', '', 'g')) where phone <> '';
create unique index debtor_name_without_phone on public.debtors(user_id, lower(trim(name))) where phone = '';

create table public.debt_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  debtor_id text not null,
  kind text not null check (kind in ('debt','payment')),
  amount bigint not null check (amount between 1 and 9007199254740991),
  ts bigint not null,
  method text,
  due_date date,
  note text not null default '',
  user_name text not null,
  user_role text not null,
  voided boolean not null default false,
  voided_by text,
  voided_at bigint,
  primary key(user_id,id),
  foreign key(user_id,debtor_id) references public.debtors(user_id,id),
  check ((kind='debt' and method is null) or
         (kind='payment' and method is not null and method in ('cash','card','click') and due_date is null))
);
create index debt_entries_customer on public.debt_entries(user_id,debtor_id);
alter table public.transactions
  add column paid_now bigint not null default 0,
  add column paid_via text,
  add constraint credit_upfront check (
    (paid_now=0 and paid_via is null) or
    (payment_method is not distinct from 'credit' and paid_now>0 and paid_now<=total_amount
      and paid_via is not null and paid_via in ('cash','card','click'))
  ),
  add column debtor_id text,
  add column due_date date,
  add constraint credit_customer foreign key(user_id,debtor_id) references public.debtors(user_id,id),
  add constraint credit_sale check (
    case when payment_method='credit' then type='SALE' and debtor_id is not null and total_amount > 0
    else debtor_id is null and due_date is null end
  );
create index credit_sales_customer on public.transactions(user_id,debtor_id) where payment_method='credit';

alter table public.debtors enable row level security;
alter table public.debt_entries enable row level security;
create policy own_debtors on public.debtors for all to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy own_debt_entries on public.debt_entries for all to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
grant select,insert,update,delete on public.debtors, public.debt_entries to authenticated;

-- Serialize balance checks per customer across tills. Re-check after changes that
-- reduce a balance, including cancellation of an already paid sale.
create function public.check_customer_balance() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  shop uuid;
  customer text;
  balance numeric;
begin
  if tg_op = 'UPDATE' and (old.user_id,old.debtor_id) is distinct from (new.user_id,new.debtor_id) then
    raise exception 'Cannot reassign a credit record';
  end if;
  if tg_op = 'DELETE' then
    shop := old.user_id;
    customer := old.debtor_id;
  else
    shop := new.user_id;
    customer := new.debtor_id;
  end if;
  if customer is null then return null; end if;
  if tg_table_name = 'transactions' and tg_op = 'INSERT' then return null; end if;
  perform 1 from public.debtors where user_id=shop and id=customer for no key update;
  select coalesce((select sum(total_amount - paid_now) from public.transactions
      where user_id=shop and debtor_id=customer and payment_method='credit' and not voided and reversal_of is null),0)
    + coalesce((select sum(case when kind='payment' then -amount else amount end)
      from public.debt_entries where user_id=shop and debtor_id=customer and not voided),0)
    into balance;
  if balance < 0 then raise exception 'Payment exceeds customer balance'; end if;
  return null;
end $$;
create trigger check_debt_balance after insert or update or delete on public.debt_entries
  for each row execute function public.check_customer_balance();
create trigger check_credit_balance after update or delete on public.transactions
  for each row execute function public.check_customer_balance();

do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime' and not puballtables) then
    alter publication supabase_realtime add table public.debtors, public.debt_entries;
  end if;
end $$;
commit;
