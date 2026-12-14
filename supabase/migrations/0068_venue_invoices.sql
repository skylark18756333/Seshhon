-- Venue invoices and payments, between Cruzy staff (Admin on the website) and venue accounts (website only).
-- Admin writes an invoice for a venue as a draft, sends it (it gets its number and is locked), records payments
-- and can void it with a reason. The venue sees its sent invoices, how to pay, and can tell Cruzy it has paid.
-- Payment is by bank transfer for now (Admin ticks it paid); a card button can be added later without changing this.
-- Records are kept: a sent invoice can never be deleted or edited, only voided, and every payment stays. Tax law asks
-- for 5 years; keep_until shows when that ends. The business details on an invoice are copied in when it is sent,
-- so later changes to the company name, ABN or bank never change an old invoice.
-- A PDF copy of each sent invoice is also emailed to the venue and to Cruzy's accounts inbox (invoice-email function),
-- so there is a second copy outside the database. Nothing here is ever deleted automatically.
-- Needs 0018, 0019 and 0053. Safe to run more than once.

create table if not exists private.billing_settings (
  id boolean primary key default true check (id),
  business_name text not null default 'Cruzy (company name to come)',
  abn text not null default '',
  address text not null default '',
  email text not null default 'support@cruzy.au',
  bank_name text not null default '',
  bsb text not null default '',
  account_no text not null default '',
  gst_registered boolean not null default false,
  terms_days integer not null default 14 check (terms_days between 0 and 90),
  updated_at timestamptz not null default now());
alter table private.billing_settings add column if not exists accounts_email text not null default 'support@cruzy.au';   -- gets a copy of every invoice
insert into private.billing_settings (id) values (true) on conflict do nothing;

create sequence if not exists private.invoice_no_seq start 1001;

create table if not exists private.invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique,                                   -- given when sent, e.g. CRZ-1001
  venue_id uuid references public.venues (id) on delete set null,
  venue_name text not null,                             -- kept even if the venue is later removed
  bill_to text not null default '',                     -- business name, ABN and address of the venue, as typed
  items jsonb not null default '[]'::jsonb,             -- [{ "text": "Venue Plus, January", "qty": 1, "cents": 7900 }]
  subtotal_cents bigint not null default 0,
  gst_cents bigint not null default 0,
  total_cents bigint not null default 0,
  notes text not null default '',
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'void')),
  issued_on date,
  due_on date,
  issuer jsonb,                                         -- copy of billing_settings when sent
  venue_says_paid_at timestamptz,
  void_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  paid_at timestamptz,
  voided_at timestamptz);
alter table private.invoices add column if not exists billing_email text not null default '';   -- venue's email for invoices; empty = the venue account's email
alter table private.invoices add column if not exists emailed_at timestamptz;
alter table private.invoices add column if not exists emailed_to text;
create index if not exists invoices_venue_idx on private.invoices (venue_id, created_at desc);

create table if not exists private.invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references private.invoices (id) on delete restrict,
  cents bigint not null check (cents > 0),
  method text not null default 'Bank transfer',
  reference text not null default '',
  paid_on date not null default current_date,
  recorded_by uuid,
  created_at timestamptz not null default now());

alter table private.billing_settings enable row level security;
alter table private.invoices enable row level security;
alter table private.invoice_payments enable row level security;
revoke all on private.billing_settings, private.invoices, private.invoice_payments from public, anon, authenticated;

-- Records can't be lost: only a draft can be deleted, and a sent invoice's amounts and items never change.
create or replace function private.invoice_guard() returns trigger language plpgsql as $f$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Sent invoices are kept for tax records. Void it instead.'; end if;
    return old;
  end if;
  if old.status <> 'draft' and (new.items is distinct from old.items or new.total_cents is distinct from old.total_cents or new.number is distinct from old.number
     or new.venue_name is distinct from old.venue_name or new.bill_to is distinct from old.bill_to or new.issuer is distinct from old.issuer or new.issued_on is distinct from old.issued_on) then
    raise exception 'A sent invoice can''t be changed. Void it and make a new one.';
  end if;
  return new;
end $f$;
drop trigger if exists invoice_guard on private.invoices;
create trigger invoice_guard before update or delete on private.invoices for each row execute function private.invoice_guard();
create or replace function private.payment_guard() returns trigger language plpgsql as $f$ begin raise exception 'Payments are kept for tax records.'; end $f$;
drop trigger if exists payment_guard on private.invoice_payments;
create trigger payment_guard before update or delete on private.invoice_payments for each row execute function private.payment_guard();

-- One invoice as JSON, with its payments and what is still owed.
create or replace function private.invoice_json(i private.invoices) returns jsonb language sql stable security definer set search_path = public, private as $f$
  select to_jsonb(i) - 'created_by' || jsonb_build_object(
    'paid_cents', coalesce((select sum(cents) from private.invoice_payments p where p.invoice_id = i.id), 0),
    'owing_cents', case when i.status in ('sent', 'paid') then greatest(i.total_cents - coalesce((select sum(cents) from private.invoice_payments p where p.invoice_id = i.id), 0), 0) else 0 end,
    'overdue', i.status = 'sent' and i.due_on < (now() at time zone 'Australia/Perth')::date,
    'keep_until', (coalesce(i.paid_at, i.voided_at, i.sent_at, i.created_at) + interval '5 years')::date,
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'cents', p.cents, 'method', p.method, 'reference', p.reference, 'paid_on', p.paid_on) order by p.paid_on, p.created_at) from private.invoice_payments p where p.invoice_id = i.id), '[]'::jsonb))
$f$;
revoke all on function private.invoice_json(private.invoices) from public, anon, authenticated;

create or replace function public.admin_billing_settings() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return (select to_jsonb(s) - 'id' from private.billing_settings s);
end $f$;

create or replace function public.admin_save_billing_settings(p jsonb) returns jsonb language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  update private.billing_settings set
    business_name = left(coalesce(nullif(trim(p->>'business_name'), ''), business_name), 120), abn = left(regexp_replace(coalesce(p->>'abn', abn), '[^0-9 ]', '', 'g'), 20),
    address = left(coalesce(p->>'address', address), 200), email = left(coalesce(p->>'email', email), 120),
    bank_name = left(coalesce(p->>'bank_name', bank_name), 80), bsb = left(regexp_replace(coalesce(p->>'bsb', bsb), '[^0-9-]', '', 'g'), 7),
    account_no = left(regexp_replace(coalesce(p->>'account_no', account_no), '[^0-9 ]', '', 'g'), 20),
    accounts_email = left(coalesce(p->>'accounts_email', accounts_email), 120),
    gst_registered = coalesce((p->>'gst_registered')::boolean, gst_registered), terms_days = least(greatest(coalesce((p->>'terms_days')::int, terms_days), 0), 90), updated_at = now();
  perform private.log_admin('billing_settings', p);
  return public.admin_billing_settings();
end $f$;

create or replace function public.admin_invoices() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(private.invoice_json(i) order by i.created_at desc) from private.invoices i), '[]'::jsonb);
end $f$;

drop function if exists public.admin_save_invoice(uuid, uuid, text, jsonb, text);
-- Make or change a draft. Items: [{ text, qty, cents }] where cents is the price of one, before GST.
create or replace function public.admin_save_invoice(p_id uuid, p_venue uuid, p_bill_to text, p_items jsonb, p_notes text, p_email text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare clean jsonb; sub bigint; gst bigint; vname text; inv private.invoices;
begin
  perform private.require_admin();
  select name into vname from public.venues where id = p_venue;
  if vname is null then raise exception 'Pick a venue.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('text', left(trim(x->>'text'), 200), 'qty', greatest(coalesce((x->>'qty')::numeric, 1), 0), 'cents', coalesce((x->>'cents')::bigint, 0))), '[]'::jsonb)
    into clean from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x where trim(coalesce(x->>'text', '')) <> '';
  if jsonb_array_length(clean) = 0 then raise exception 'Add at least one line.'; end if;
  select coalesce(sum(round((x->>'qty')::numeric * (x->>'cents')::bigint)), 0) into sub from jsonb_array_elements(clean) x;
  gst := case when (select gst_registered from private.billing_settings) then round(sub * 0.1) else 0 end;
  if p_id is null then
    insert into private.invoices (venue_id, venue_name, bill_to, items, subtotal_cents, gst_cents, total_cents, notes, billing_email, created_by)
    values (p_venue, vname, left(coalesce(p_bill_to, ''), 400), clean, sub, gst, sub + gst, left(coalesce(p_notes, ''), 1000), left(trim(coalesce(p_email, '')), 254), auth.uid()) returning * into inv;
  else
    update private.invoices set venue_id = p_venue, venue_name = vname, bill_to = left(coalesce(p_bill_to, ''), 400), items = clean, subtotal_cents = sub, gst_cents = gst, total_cents = sub + gst, notes = left(coalesce(p_notes, ''), 1000), billing_email = left(trim(coalesce(p_email, '')), 254)
      where id = p_id and status = 'draft' returning * into inv;
    if inv.id is null then raise exception 'Only a draft can be changed.'; end if;
  end if;
  return private.invoice_json(inv);
end $f$;

-- Send: gives the number, dates it, copies the business details in, and shows it to the venue.
create or replace function public.admin_send_invoice(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare s private.billing_settings; inv private.invoices; today date := (now() at time zone 'Australia/Perth')::date;
begin
  perform private.require_admin();
  select * into s from private.billing_settings;
  update private.invoices set status = 'sent', number = 'CRZ-' || nextval('private.invoice_no_seq'), issued_on = today, due_on = today + s.terms_days, sent_at = now(),
    issuer = to_jsonb(s) - 'id' - 'updated_at'
    where id = p_id and status = 'draft' returning * into inv;
  if inv.id is null then raise exception 'That invoice has already been sent.'; end if;
  perform private.log_admin('invoice_sent', jsonb_build_object('invoice', inv.number, 'venue', inv.venue_name, 'total_cents', inv.total_cents));
  return private.invoice_json(inv);
end $f$;

create or replace function public.admin_delete_invoice(p_id uuid) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  delete from private.invoices where id = p_id and status = 'draft';
  if not found then raise exception 'Only a draft can be deleted. Void a sent invoice instead.'; end if;
end $f$;

create or replace function public.admin_record_payment(p_id uuid, p_cents bigint, p_method text, p_reference text, p_paid_on date) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare inv private.invoices;
begin
  perform private.require_admin();
  select * into inv from private.invoices where id = p_id for update;
  if inv.id is null or inv.status not in ('sent', 'paid') then raise exception 'Payments go on a sent invoice.'; end if;
  if coalesce(p_cents, 0) <= 0 then raise exception 'Type the amount paid.'; end if;
  insert into private.invoice_payments (invoice_id, cents, method, reference, paid_on, recorded_by)
  values (p_id, p_cents, left(coalesce(nullif(trim(p_method), ''), 'Bank transfer'), 40), left(coalesce(p_reference, ''), 120), coalesce(p_paid_on, (now() at time zone 'Australia/Perth')::date), auth.uid());
  update private.invoices set status = 'paid', paid_at = coalesce(paid_at, now())
    where id = p_id and status = 'sent' and (select sum(cents) from private.invoice_payments where invoice_id = p_id) >= total_cents;
  perform private.log_admin('invoice_payment', jsonb_build_object('invoice', inv.number, 'cents', p_cents, 'method', p_method));
  return (select private.invoice_json(i) from private.invoices i where i.id = p_id);
end $f$;

create or replace function public.admin_void_invoice(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare inv private.invoices;
begin
  perform private.require_admin();
  if trim(coalesce(p_reason, '')) = '' then raise exception 'Say why it''s being voided.'; end if;
  if exists (select 1 from private.invoice_payments where invoice_id = p_id) then raise exception 'This invoice has payments on it, so it can''t be voided.'; end if;
  update private.invoices set status = 'void', voided_at = now(), void_reason = left(trim(p_reason), 200) where id = p_id and status = 'sent' returning * into inv;
  if inv.id is null then raise exception 'Only an unpaid sent invoice can be voided.'; end if;
  perform private.log_admin('invoice_void', jsonb_build_object('invoice', inv.number, 'reason', p_reason));
  return private.invoice_json(inv);
end $f$;

-- The venue's side: its sent, paid and void invoices (never drafts), plus how to pay.
create or replace function public.venue_invoices(p_venue uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  if coalesce(private.role_of(auth.uid()), '') <> 'admin' then perform private.require_my_venue(p_venue); end if;
  return jsonb_build_object(
    'invoices', coalesce((select jsonb_agg(private.invoice_json(i) order by i.sent_at desc) from private.invoices i where i.venue_id = p_venue and i.status <> 'draft'), '[]'::jsonb));
end $f$;

-- "We've paid": tells Cruzy staff to look for the transfer. It doesn't mark the invoice paid.
create or replace function public.venue_says_paid(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, private as $f$
declare v uuid;
begin
  select venue_id into v from private.invoices where id = p_id and status = 'sent';
  if v is null then raise exception 'That invoice isn''t waiting for payment.'; end if;
  if not exists (select 1 from public.venue_staff s where s.venue_id = v and s.user_id = auth.uid()) then raise exception 'Only this venue''s account can do that.'; end if;
  update private.invoices set venue_says_paid_at = now() where id = p_id;
  return public.venue_invoices(v);
end $f$;

-- For the invoice-email function: the invoice, who to send it to, and the accounts inbox. Admin only, sent invoices only.
-- The venue's address is the one typed on the invoice, else each venue account's confirmed login email.
create or replace function public.admin_invoice_email(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
declare inv private.invoices;
begin
  perform private.require_admin();
  select * into inv from private.invoices where id = p_id and status <> 'draft';
  if inv.id is null then raise exception 'Send the invoice first.'; end if;
  return private.invoice_json(inv) || jsonb_build_object(
    'to', case when inv.billing_email <> '' then jsonb_build_array(inv.billing_email) else coalesce((select jsonb_agg(distinct e) from (
      select coalesce(t.email, u.email) e from public.venue_staff s left join private.two_step t on t.user_id = s.user_id left join auth.users u on u.id = s.user_id where s.venue_id = inv.venue_id) x where e is not null and e <> ''), '[]'::jsonb) end,
    'accounts', (select accounts_email from private.billing_settings));
end $f$;
create or replace function public.admin_invoice_emailed(p_id uuid, p_to text) returns void language plpgsql security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  update private.invoices set emailed_at = now(), emailed_to = left(p_to, 500) where id = p_id and status <> 'draft';
  perform private.log_admin('invoice_emailed', jsonb_build_object('invoice', p_id, 'to', p_to));
end $f$;

revoke all on function public.admin_invoice_email(uuid), public.admin_invoice_emailed(uuid, text) from public, anon;
grant execute on function public.admin_invoice_email(uuid), public.admin_invoice_emailed(uuid, text) to authenticated;
revoke all on function public.admin_billing_settings(), public.admin_save_billing_settings(jsonb), public.admin_invoices(), public.admin_save_invoice(uuid, uuid, text, jsonb, text, text),
  public.admin_send_invoice(uuid), public.admin_delete_invoice(uuid), public.admin_record_payment(uuid, bigint, text, text, date), public.admin_void_invoice(uuid, text),
  public.venue_invoices(uuid), public.venue_says_paid(uuid) from public, anon;
grant execute on function public.admin_billing_settings(), public.admin_save_billing_settings(jsonb), public.admin_invoices(), public.admin_save_invoice(uuid, uuid, text, jsonb, text, text),
  public.admin_send_invoice(uuid), public.admin_delete_invoice(uuid), public.admin_record_payment(uuid, bigint, text, text, date), public.admin_void_invoice(uuid, text),
  public.venue_invoices(uuid), public.venue_says_paid(uuid) to authenticated;

notify pgrst, 'reload schema';
insert into private.migration_log (file) values ('0068_venue_invoices');
