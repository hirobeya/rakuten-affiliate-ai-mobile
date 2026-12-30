-- Personal owner-only Rakuten lookup. Existing fixed trial receipts are not modified.
create table public.urenavi_personal_rakuten_attempts (
  nonce uuid primary key,
  query_hash text not null check (query_hash ~ '^[a-f0-9]{64}$'),
  request_day date not null,
  reserved_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  state text not null default 'pending' check (state in ('pending','ready')),
  unique(request_day,query_hash),
  check ((state='pending' and finished_at is null) or (state='ready' and finished_at is not null))
);
alter table public.urenavi_personal_rakuten_attempts enable row level security;
revoke all on public.urenavi_personal_rakuten_attempts from public,anon,authenticated;
grant select,insert,update on public.urenavi_personal_rakuten_attempts to service_role;
create function public.urenavi_claim_personal_rakuten(p_nonce uuid,p_key text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare day_jst date := (clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  perform pg_advisory_xact_lock(261122,4);
  if p_nonce is null or p_key is null or p_key !~ '^[a-f0-9]{64}$' or
     exists(select 1 from public.urenavi_mode_a_preview_attempts where state='pending') or
     exists(select 1 from public.urenavi_personal_rakuten_attempts where state='pending' or finished_at>clock_timestamp()-interval '2 seconds') or
     exists(select 1 from public.urenavi_personal_rakuten_attempts where request_day=day_jst and query_hash=p_key) or
     (select count(*) from public.urenavi_personal_rakuten_attempts where request_day=day_jst)>=60 then return false;
  end if;
  insert into public.urenavi_personal_rakuten_attempts(nonce,query_hash,request_day) values(p_nonce,p_key,day_jst);
  return true;
end $$;
create function public.urenavi_finish_personal_rakuten(p_nonce uuid)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(261122,4);
  update public.urenavi_personal_rakuten_attempts set state='ready',finished_at=clock_timestamp() where nonce=p_nonce and state='pending';
  return found;
end $$;
revoke all on function public.urenavi_claim_personal_rakuten(uuid,text) from public,anon,authenticated;
revoke all on function public.urenavi_finish_personal_rakuten(uuid) from public,anon,authenticated;
grant execute on function public.urenavi_claim_personal_rakuten(uuid,text) to service_role;
grant execute on function public.urenavi_finish_personal_rakuten(uuid) to service_role;
grant select on public.urenavi_mode_a_preview_attempts to service_role;
