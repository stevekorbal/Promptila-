-- Step 3, applied to existing Supabase project.
-- The original audit/DFY/instant-scanner tables and checkout endpoints are untouched.
-- "private" stays unexposed in PostgREST; these RPCs are service_role ONLY.
alter table private.instant_blueprint_purchase_snapshots
 add column stripe_checkout_session_id text unique;

create function public.reserve_instant_blueprint_test_checkout(
 p_domain text,p_customer_email text,p_server_attempt_key uuid
) returns table(order_id uuid,stripe_session_id text,source_domain text)
language plpgsql security invoker set search_path='' as $$
declare s public.instant_scans%rowtype; o uuid;
begin
 if p_domain is null or length(p_domain)>253 or p_domain<>lower(p_domain)
    or p_domain!~'^[a-z0-9][a-z0-9.-]*[a-z0-9]$'
    or position('.' in p_domain)=0 then raise exception 'Invalid public report hostname'; end if;
 select * into s from public.instant_scans where domain=p_domain;
 if not found then raise exception 'No matching Instant Checker report'; end if;
 o:=private.reserve_instant_blueprint_snapshot(s.id,p_customer_email,p_server_attempt_key);
 return query select p.id,p.stripe_checkout_session_id,p.source_domain
 from private.instant_blueprint_purchase_snapshots p where p.id=o;
end $$;

create function public.attach_instant_blueprint_test_checkout_session(
 p_order_id uuid,p_session_id text
) returns boolean
language plpgsql security invoker set search_path='' as $$
declare saved text;
begin
 if p_order_id is null or p_session_id is null
    or p_session_id !~ '^cs_test_[a-zA-Z0-9_]+$'
    or length(p_session_id)>255 then raise exception 'Invalid Stripe test session'; end if;
 update private.instant_blueprint_purchase_snapshots
 set stripe_checkout_session_id=p_session_id
 where id=p_order_id and status='pending_payment'
 and (stripe_checkout_session_id is null or stripe_checkout_session_id=p_session_id)
 returning stripe_checkout_session_id into saved;
 return saved=p_session_id;
end $$;

revoke all on function public.reserve_instant_blueprint_test_checkout(text,text,uuid)
 from public,anon,authenticated;
revoke all on function public.attach_instant_blueprint_test_checkout_session(uuid,text)
 from public,anon,authenticated;
grant execute on function public.reserve_instant_blueprint_test_checkout(text,text,uuid) to service_role;
grant execute on function public.attach_instant_blueprint_test_checkout_session(uuid,text) to service_role;
