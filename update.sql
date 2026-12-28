begin;
create table public.attendance (
  user_id uuid not null references public.profiles on delete cascade,
  day date not null,
  check_in timestamptz not null,
  check_out timestamptz,
  primary key (user_id, day)
);
alter table public.attendance enable row level security;
create policy read_attendance on public.attendance for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
grant select on public.attendance to authenticated;

-- carry over existing taps: first and last of each day
insert into public.attendance
select user_id, (at at time zone 'Asia/Kolkata')::date, min(at),
       case when max(at) - min(at) >= interval '5 minutes' then max(at) end
from public.punches group by 1, 2;

drop function public.punch();
create function public.punch() returns public.attendance
language plpgsql security definer set search_path = '' as $$
declare r public.attendance; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into public.attendance (user_id, day, check_in)
  values (auth.uid(), today, now()) on conflict do nothing;
  update public.attendance set check_out = now()
    where user_id = auth.uid() and day = today
      and now() - check_in >= interval '5 minutes';
  select * into r from public.attendance where user_id = auth.uid() and day = today;
  return r;
end $$;
revoke execute on function public.punch() from public, anon;
grant execute on function public.punch() to authenticated;
commit;
