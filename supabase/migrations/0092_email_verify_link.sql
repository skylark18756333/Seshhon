-- 0092 "Verify me" button in the email (Sarah, 2026-12-16).
-- Every confirm-email and login-code email now also carries a one-time link (cruzy.au/verify#<token>) next to
-- the 6-digit code. Tapping "Yes, verify me" on that page, on any phone or computer, does what typing the code
-- does: it lets in the sign-in that asked for the code (or confirms the new email). The app is watching and
-- moves on by itself. The code still works as a backup.
--  * The token is 24 random bytes; only its SHA-256 is stored. It runs out with the code (10 minutes) and works once.
--  * The page needs a tap on a button, so mail scanners that open links can't verify anyone by themselves.
--  * It only lets in the sign-in that already typed the right password and asked for the code.
-- Needs 0018 (and 0034). Safe to run more than once.

alter table private.two_step add column if not exists link_hash text;
alter table private.two_step add column if not exists link_session uuid;
create index if not exists two_step_link on private.two_step (link_hash);

-- The same as 0018, plus the link token (returned as 'link' for the email-code function to put in the email).
create or replace function public.two_step_make_code(p_user uuid, p_session uuid, p_purpose text, p_email text default null)
returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  t private.two_step;
  mail text := lower(btrim(coalesce(p_email, '')));
  link text := encode(extensions.gen_random_bytes(24), 'hex');
  code text := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
begin
  if p_user is null then raise exception 'Sign in first.'; end if;
  select * into t from private.two_step where user_id = p_user;
  if p_purpose = 'setup' then
    if not exists (select 1 from public.account_logins where user_id = p_user) then raise exception 'Save a username and password first.'; end if;
    if mail !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(mail) > 254 then raise exception 'Enter a real email address.'; end if;
    if t.email is not null and not private.session_verified(p_user, p_session) then raise exception 'Type the code from your email first.'; end if;
  elsif p_purpose = 'login' then
    if t.email is null then raise exception 'This account doesn''t use email codes.'; end if;
    if private.session_verified(p_user, p_session) then raise exception 'You''re already logged in.'; end if;
    mail := t.email;
  else
    raise exception 'Unknown code type.';
  end if;

  delete from private.two_step_sends where at < now() - interval '1 day';
  if (select count(*) from private.two_step_sends where user_id = p_user and at > now() - interval '1 hour') >= 5
     or (select count(*) from private.two_step_sends where user_id = p_user) >= 20 then
    raise exception 'Too many codes sent. Wait a while, then try again.';
  end if;
  insert into private.two_step_sends (user_id) values (p_user);

  insert into private.two_step (user_id, pending_email, code_hash, code_purpose, code_expires, code_tries, link_hash, link_session, updated_at)
  values (p_user, case when p_purpose = 'setup' then mail end, extensions.crypt(code, extensions.gen_salt('bf', 8)), p_purpose, now() + interval '10 minutes', 0,
    encode(extensions.digest(link, 'sha256'), 'hex'), p_session, now())
  on conflict (user_id) do update set
    pending_email = case when p_purpose = 'setup' then mail else private.two_step.pending_email end,
    code_hash = excluded.code_hash, code_purpose = excluded.code_purpose, code_expires = excluded.code_expires,
    code_tries = 0, link_hash = excluded.link_hash, link_session = excluded.link_session, updated_at = now();
  return jsonb_build_object('email', mail, 'code', code, 'link', link);
end;
$$;


-- The verify page. p_go false: what the link is for, to show before the tap. p_go true: verify.
create or replace function public.two_step_link(p_token text, p_go boolean default false) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  t private.two_step;
  uname text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{48}$' then
    return jsonb_build_object('ok', false, 'message', 'This link isn''t right. Use the code in the email instead.');
  end if;
  select * into t from private.two_step where link_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') for update;
  if not found or t.code_hash is null or t.code_expires < now() or t.code_tries >= 5 then
    return jsonb_build_object('ok', false, 'message', 'This link has run out or was already used. Ask the app for a new code.');
  end if;
  select l.username into uname from public.account_logins l where l.user_id = t.user_id;
  if not p_go then
    return jsonb_build_object('ok', true, 'ready', true, 'purpose', t.code_purpose, 'username', uname,
      'email', private.email_hint(case when t.code_purpose = 'setup' then t.pending_email else t.email end));
  end if;
  if t.code_purpose = 'setup' then
    update private.two_step set email = pending_email, pending_email = null, code_hash = null, code_tries = 0, link_hash = null, updated_at = now() where user_id = t.user_id;
  else
    update private.two_step set code_hash = null, code_tries = 0, link_hash = null, updated_at = now() where user_id = t.user_id;
  end if;
  perform private.mark_verified(t.user_id, t.link_session);
  return jsonb_build_object('ok', true, 'purpose', t.code_purpose, 'username', uname);
end;
$$;

-- Typing the code uses up the link too.
create or replace function private.two_step_link_spent() returns trigger
language plpgsql set search_path = public, private as $$
begin
  if new.code_hash is null then new.link_hash := null; end if;
  return new;
end;
$$;
drop trigger if exists two_step_link_spent on private.two_step;
create trigger two_step_link_spent before update on private.two_step for each row execute function private.two_step_link_spent();

revoke all on function public.two_step_make_code(uuid, uuid, text, text), public.two_step_link(text, boolean) from public, anon, authenticated;
grant execute on function public.two_step_make_code(uuid, uuid, text, text) to service_role;
grant execute on function public.two_step_link(text, boolean) to anon, authenticated, needs_code;

insert into private.migration_log (file) select '0092_email_verify_link' where not exists (select 1 from private.migration_log where file = '0092_email_verify_link');
