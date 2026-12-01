create or replace function public.reserve_instant_blueprint_test_checkout(
 p_domain text,p_customer_email text,p_server_attempt_key uuid
) returns table(order_id uuid,stripe_session_id text,source_domain text)
language plpgsql security invoker set search_path='' as $$
declare s public.instant_scans%rowtype; o uuid; email text:=lower(trim(p_customer_email));
begin
 if p_domain is null or length(p_domain)>253 or p_domain<>lower(p_domain)
    or p_domain!~'^[a-z0-9][a-z0-9.-]*[a-z0-9]$'
    or position('.' in p_domain)=0 then raise exception 'Invalid public report hostname'; end if;
 select * into s from public.instant_scans where domain=p_domain;
 if not found then raise exception 'No matching Instant Checker report'; end if;
 begin
  o:=private.reserve_instant_blueprint_snapshot(s.id,email,p_server_attempt_key);
 exception when unique_violation then
  -- Concurrent requests race at the unique pending-order constraint.
  -- Reuse the winner's pending order, not a second pending/paid record.
  select p.id into o from private.instant_blueprint_purchase_snapshots p
   where p.source_scan_id=s.id and p.customer_email=email and p.status='pending_payment';
  if o is null then raise;end if;
 end;
 return query select p.id,p.stripe_checkout_session_id,p.source_domain
 from private.instant_blueprint_purchase_snapshots p where p.id=o;
end $$;
revoke all on function public.reserve_instant_blueprint_test_checkout(text,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_instant_blueprint_test_checkout(text,text,uuid) to service_role;