-- A fresh explicit owner search may repeat completed criteria. Same operation UUID,
-- unresolved attempts, rate pacing and daily capacity remain hard stops.
-- Preserve all previous receipts; the original RPC still refuses same-day duplicates.
alter table public.urenavi_personal_rakuten_attempts
  drop constraint urenavi_personal_rakuten_attempts_request_day_query_hash_key;
create index urenavi_personal_rakuten_attempts_request_day_idx
  on public.urenavi_personal_rakuten_attempts(request_day);
create function public.urenavi_claim_personal_rakuten_intent(p_nonce uuid,p_key text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare day_jst date := (clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  perform pg_advisory_xact_lock(261122,4);
  if p_nonce is null or p_key is null or p_key !~ '^[a-f0-9]{64}$' or
     exists(select 1 from public.urenavi_mode_a_preview_attempts where state='pending') or
     exists(select 1 from public.urenavi_personal_rakuten_attempts where nonce=p_nonce or state='pending' or finished_at>clock_timestamp()-interval '2 seconds') or
     (select count(*) from public.urenavi_personal_rakuten_attempts where request_day=day_jst)>=60 then return false;
  end if;
  insert into public.urenavi_personal_rakuten_attempts(nonce,query_hash,request_day) values(p_nonce,p_key,day_jst);
  return true;
end $$;
revoke all on function public.urenavi_claim_personal_rakuten_intent(uuid,text) from public,anon,authenticated;
grant execute on function public.urenavi_claim_personal_rakuten_intent(uuid,text) to service_role;
