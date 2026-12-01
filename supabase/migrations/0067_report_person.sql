-- Report a person, not just a sesh chat message (from their profile or from a friend chat).
-- Friend chats are locked on the phones, so the server never sees them. When you report someone from a chat, your
-- phone adds their last few messages to the report, because you chose to share them. Admins see these in
-- the Reports inbox on the website. Reports are still deleted after 90 days (0025).
-- Also adds admin_reports(): the Reports inbox on the admin website, urgent first, with a 24-hour reply clock.
-- Needs 0004, 0006, 0019 and 0053. Safe to run more than once.

create or replace function public.report_user(p_user uuid, p_reason text, p_details text) returns jsonb
language plpgsql security definer set search_path = public as $f$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_user is null or p_user = me or not exists (select 1 from public.profiles where id = p_user) then raise exception 'That account is no longer there.'; end if;
  if (select count(*) from public.reports where reporter = me and created_at > now() - interval '1 day') >= 20 then raise exception 'You have sent a lot of reports today. Try again tomorrow.'; end if;
  insert into public.reports (reporter, reported, sesh_id, message_body, reason)
  values (me, p_user, null, '[Reported person] ' || left(coalesce(nullif(trim(p_details), ''), 'No messages attached.'), 2000), left(coalesce(p_reason, ''), 200));
  return '{}'::jsonb;
end $f$;
revoke all on function public.report_user(uuid, text, text) from public, anon;
grant execute on function public.report_user(uuid, text, text) to authenticated;


-- The Reports inbox. Urgent = threats, might be under 18, unwanted sexual messages, or 3+ different people reported
-- the same account in the last 7 days. due_at is 24 hours after the report. Urgent first, then oldest first.
create or replace function public.admin_reports() returns jsonb
language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(x order by (x->>'urgent')::boolean desc, x->>'created_at') from (
    select jsonb_build_object('id', r.id, 'created_at', r.created_at, 'due_at', r.created_at + interval '24 hours',
      'reason', nullif(r.reason, ''), 'body', r.message_body, 'person', starts_with(r.message_body, '[Reported person]'),
      'reported', r.reported, 'reported_name', p.name, 'reported_username', l.username, 'reporter_name', q.name,
      'suspended', exists (select 1 from private.suspended s where s.user_id = r.reported),
      'others', (select count(distinct r2.reporter) from public.reports r2 where r2.reported = r.reported and r2.created_at > now() - interval '7 days'),
      'urgent', coalesce(r.reason, '') in ('Threats or violence', 'Might be under 18', 'Unwanted sexual messages')
        or (select count(distinct r2.reporter) from public.reports r2 where r2.reported = r.reported and r2.created_at > now() - interval '7 days') >= 3) x
    from public.reports r left join public.profiles p on p.id = r.reported left join public.profiles q on q.id = r.reporter
    left join public.account_logins l on l.user_id = r.reported) t), '[]'::jsonb);
end $f$;
revoke all on function public.admin_reports() from public, anon, authenticated;
grant execute on function public.admin_reports() to authenticated;

insert into private.migration_log (file) values ('0067_report_person');
