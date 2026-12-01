-- Applied to Supabase project gyvzllrcwizflcdnvzkk in Step 2.
-- Test-mode infrastructure only: no payment, n8n, or customer fulfillment.
-- Private schema is not exposed through public Supabase Data API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table private.instant_blueprint_purchase_snapshots (
 id uuid primary key default gen_random_uuid(),
 server_attempt_key uuid not null unique,
 source_scan_id uuid not null references public.instant_scans(id) on delete restrict,
 source_domain text not null,
 source_scanned_at timestamptz not null,
 source_score_version text not null,
 customer_email text not null,
 amount_cents integer not null default 29900 check (amount_cents=29900),
 currency text not null default 'usd' check (currency='usd'),
 status text not null default 'pending_payment'
   check (status in ('pending_payment','paid','cancelled','fulfilled')),
 stripe_payment_intent_id text unique,
 full_scan_snapshot jsonb not null,
 display_readiness jsonb not null,
 created_at timestamptz not null default now(),
 constraint snapshot_25_checks check (
  jsonb_typeof(full_scan_snapshot->'checks')='array'
  and jsonb_array_length(full_scan_snapshot->'checks')=25),
 constraint snapshot_not_empty check (
  jsonb_typeof(full_scan_snapshot)='object'
  and jsonb_typeof(display_readiness)='object'),
 constraint snapshot_display_present check (
  display_readiness ? 'overall' and display_readiness ? 'engines')
);
create unique index instant_blueprint_one_pending_per_scan_email
 on private.instant_blueprint_purchase_snapshots(source_scan_id,lower(customer_email))
 where status='pending_payment';
create index instant_blueprint_purchase_scan_idx
 on private.instant_blueprint_purchase_snapshots(source_scan_id);
alter table private.instant_blueprint_purchase_snapshots enable row level security;
revoke all on private.instant_blueprint_purchase_snapshots from public,anon,authenticated;
grant select,insert,update on private.instant_blueprint_purchase_snapshots to service_role;

CREATE OR REPLACE FUNCTION private.reject_instant_snapshot_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if tg_op='DELETE' then raise exception 'Purchase evidence cannot be deleted'; end if;
 if old.server_attempt_key is distinct from new.server_attempt_key
   or old.source_scan_id is distinct from new.source_scan_id
   or old.source_domain is distinct from new.source_domain
   or old.source_scanned_at is distinct from new.source_scanned_at
   or old.source_score_version is distinct from new.source_score_version
   or old.customer_email is distinct from new.customer_email
   or old.amount_cents is distinct from new.amount_cents
   or old.currency is distinct from new.currency
   or old.full_scan_snapshot is distinct from new.full_scan_snapshot
   or old.display_readiness is distinct from new.display_readiness
   or old.created_at is distinct from new.created_at
 then raise exception 'Purchased scan provenance and evidence are immutable'; end if;
 return new;
end $function$
;

CREATE OR REPLACE FUNCTION private.instant_readiness_for_snapshot(p_result jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 cats text[]:=array['AI crawler access','Structured data','Semantic structure','Content and entity signals','llms.txt','Technical health'];
 maxima integer[]:=array[25,20,20,15,10,10];
 providers text[]:=array['ChatGPT','Gemini','Claude','Perplexity'];
 weights integer[][]:=array[
  array[30,20,15,20,5,10],
  array[25,20,20,20,5,10],
  array[30,15,20,20,5,10],
  array[30,15,20,20,5,10]];
 passes integer[]:=array[0,0,0,0,0,0];
 unknowns integer[]:=array[0,0,0,0,0,0];
 item jsonb; ci int; pi int; hits int:=0; total int:=0; uncertain int:=0;
 low numeric; high numeric; engines jsonb:='{}'::jsonb;
 nmin int; nmax int; value_int int; status_text text;
begin
 if jsonb_typeof(p_result->'checks')<>'array'
    or jsonb_array_length(p_result->'checks')<>25 then
  raise exception 'Expected 25 source checks';
 end if;
 for item in select value from jsonb_array_elements(p_result->'checks') loop
  hits:=hits+1; ci:=array_position(cats,item->>'category');
  if ci is null or item->>'status' not in ('pass','fail','unverified')
    or jsonb_typeof(item->'points')<>'number'
    or (item->>'points')::numeric<>trunc((item->>'points')::numeric)
    or (item->>'points')::integer<0 then
    raise exception 'Invalid source check';
  end if;
  if item->>'status'='pass' then passes[ci]:=passes[ci]+(item->>'points')::integer; end if;
  if item->>'status'='unverified' then unknowns[ci]:=unknowns[ci]+(item->>'points')::integer; end if;
 end loop;
 for ci in 1..6 loop
  if passes[ci]+unknowns[ci]>maxima[ci] then
   raise exception 'Source category points exceed approved maximum';
  end if;
  total:=total+passes[ci];uncertain:=uncertain+unknowns[ci];
 end loop;
 if p_result->'provisional' is not null and (
  coalesce((p_result->'provisional'->>'minimum')::integer,-1)<>total
  or coalesce((p_result->'provisional'->>'maximum')::integer,-1)<>total+uncertain
  or coalesce((p_result->'provisional'->>'unknown_points')::integer,-1)<>uncertain
 ) then raise exception 'Stored uncertainty does not match source checks'; end if;
 for pi in 1..4 loop
  low:=0;high:=0;
  for ci in 1..6 loop
   low:=low+(weights[pi][ci]::numeric*passes[ci]/maxima[ci]);
   high:=high+(weights[pi][ci]::numeric*(passes[ci]+unknowns[ci])/maxima[ci]);
  end loop;
  nmin:=round(low);nmax:=round(high);
  engines:=engines||jsonb_build_object(providers[pi],jsonb_build_object(
   'value',case when uncertain<=5 then round((low+high)/2)::int else null end,
   'minimum',nmin,'maximum',nmax,'estimated',uncertain>0));
 end loop;
 status_text:=case when uncertain=0 then 'verified' when uncertain<=5 then 'estimated' else 'range_only' end;
 value_int:=case when uncertain<=5 then round(total+uncertain::numeric/2)::int else null end;
 return jsonb_build_object(
   'policy','bounded-evidence-v1','status',status_text,
   'overall',jsonb_build_object('value',value_int,'minimum',total,
     'maximum',total+uncertain,'unknown_points',uncertain,'estimated',uncertain>0),
   'engines',engines,'badge_eligible',uncertain<=5);
end $function$
;

CREATE OR REPLACE FUNCTION private.reserve_instant_blueprint_snapshot(p_scan_id uuid, p_customer_email text, p_server_attempt_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 scan public.instant_scans%rowtype;
 existing private.instant_blueprint_purchase_snapshots%rowtype;
 email text:=lower(trim(p_customer_email));
 readiness jsonb;
 new_id uuid;
begin
 if p_scan_id is null or p_server_attempt_key is null
   or email is null or email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
   or length(email)>254 then raise exception 'Invalid server reservation'; end if;

 -- First reuse the exact server attempt if called again. It must belong to
 -- the SAME scan/customer, not an unrelated or attacker-supplied reference.
 select * into existing from private.instant_blueprint_purchase_snapshots
 where server_attempt_key=p_server_attempt_key;
 if found then
  if existing.source_scan_id<>p_scan_id or existing.customer_email<>email then
    raise exception 'Reservation key is bound to another purchase';
  end if;
  return existing.id;
 end if;

 select * into scan from public.instant_scans
  where id=p_scan_id for share;
 if not found or scan.status not in ('complete','incomplete')
   or scan.score_version<>'instant-v1.1-render'
   or scan.expires_at is null or scan.expires_at<=now()
   or scan.scanned_at is null
   or scan.result is null
   or scan.result->>'domain' is distinct from scan.domain
   or scan.result->>'version' is distinct from scan.score_version then
  raise exception 'An unexpired, eligible exact-version scan is required';
 end if;

 -- A second attempt for the same purchaser and scan must reuse the pending
 -- order instead of creating accidental duplicate fulfillment.
 select * into existing from private.instant_blueprint_purchase_snapshots
  where source_scan_id=p_scan_id and customer_email=email and status='pending_payment'
  for update;
 if found then return existing.id; end if;

 readiness:=private.instant_readiness_for_snapshot(scan.result);
 new_id:=gen_random_uuid();
 insert into private.instant_blueprint_purchase_snapshots(
  id,server_attempt_key,source_scan_id,source_domain,source_scanned_at,
  source_score_version,customer_email,full_scan_snapshot,display_readiness)
 values (new_id,p_server_attempt_key,scan.id,scan.domain,scan.scanned_at,
   scan.score_version,email,scan.result,readiness);
 return new_id;
end $function$
;

create trigger protect_instant_purchase_evidence
 before update or delete on private.instant_blueprint_purchase_snapshots
 for each row execute function private.reject_instant_snapshot_changes();
revoke all on function private.instant_readiness_for_snapshot(jsonb) from public,anon,authenticated;
revoke all on function private.reserve_instant_blueprint_snapshot(uuid,text,uuid) from public,anon,authenticated;
revoke all on function private.reject_instant_snapshot_changes() from public,anon,authenticated;
grant execute on function private.instant_readiness_for_snapshot(jsonb) to service_role;
grant execute on function private.reserve_instant_blueprint_snapshot(uuid,text,uuid) to service_role;
-- No public routes, triggers for fulfillment, scheduled jobs or Stripe charges.
