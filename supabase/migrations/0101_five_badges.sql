-- Show up to 5 badges on your page and Home card, in the order you pick (Sarah, 2026-12-18). Was 3.
alter table private.profile_style drop constraint if exists profile_style_badges_check;
alter table private.profile_style add constraint profile_style_badges_check check (cardinality(badges) <= 5);

create or replace function public.set_profile_style(p_theme text default null, p_frame text default null, p_badges text[] default null) returns jsonb
language plpgsql security definer set search_path = public, private as $f$
declare me uuid := auth.uid(); lvl integer;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  lvl := (private.level_json(me) ->> 'level')::integer;
  if p_theme is not null and p_theme not in ('neon', 'sunset', 'ocean', 'pop', 'lime', 'mono', 'aurora', 'ember') then raise exception 'Pick one of the themes.'; end if;
  if p_theme in ('aurora', 'ember') and lvl < 3 then raise exception 'That theme unlocks at level 3.'; end if;
  if p_frame is not null and p_frame not in ('glow', 'neon', 'gold', 'rainbow', 'none', 'pulse', 'spectrum', 'holo') then raise exception 'Pick one of the frames.'; end if;
  if p_frame = 'pulse' and lvl < 2 then raise exception 'That frame unlocks at level 2.'; end if;
  if p_frame = 'spectrum' and lvl < 5 then raise exception 'That frame unlocks at level 5.'; end if;
  if p_frame = 'holo' and lvl < 10 then raise exception 'That frame unlocks at level 10.'; end if;
  if p_badges is not null and cardinality(p_badges) > 5 then raise exception 'Pick up to 5 badges to show.'; end if;
  insert into private.profile_style (user_id) values (me) on conflict do nothing;
  update private.profile_style set theme = coalesce(p_theme, theme), frame = coalesce(p_frame, frame),
    badges = coalesce(p_badges, badges), updated_at = now()
  where user_id = me;
  return public.profile_style(me);
end $f$;
revoke all on function public.set_profile_style(text, text, text[]) from public, anon;
grant execute on function public.set_profile_style(text, text, text[]) to authenticated;
insert into private.migration_log (file) select '0101_five_badges' where not exists (select 1 from private.migration_log where file = '0101_five_badges');
