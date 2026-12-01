import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import handler,{openInstantBlueprintTestCheckout} from '../api/create-checkout-session.ts';

const ORDER='11111111-2222-4333-8444-555555555555';
const EMAIL='buyer@example.invalid';
const DOMAIN='www.biglakecandy.com';
const SESSION='cs_test_step3test123456';
const URL='https://checkout.stripe.com/c/pay/'+SESSION;
const snapshotReservation={order_id:ORDER,source_domain:DOMAIN,stripe_session_id:null};
function fakeStripe(existing=false){
 const calls:any[]=[];
 const stripe={
  checkout:{sessions:{
   create:async (params:any,options:any)=>{
    calls.push({kind:'create',params,options});
    return {id:SESSION,url:URL,livemode:false,currency:'usd',amount_total:29900,
      client_reference_id:ORDER,customer_email:EMAIL};
   },
   retrieve:async (id:string)=>{
    calls.push({kind:'retrieve',id});
    return {id:SESSION,url:URL,livemode:false,currency:'usd',amount_total:29900,
      client_reference_id:ORDER,customer_email:EMAIL,
      metadata:{purpose:'instant_blueprint_test_hold',instant_order_id:ORDER},
      status:'open',payment_status:'unpaid'};
   }
  }}
 };
 return {stripe,calls};
}
function fakeDb(existing=false,fail=false){
 const calls:any[]=[];
 const db={rpc:async (name:string,args:any)=>{
  calls.push({name,args});
  if(name==='reserve_instant_blueprint_test_checkout')
    return fail?{data:null,error:{code:'P0001'}}:
     {data:[{...snapshotReservation,stripe_session_id:existing?SESSION:null}],error:null};
  if(name==='attach_instant_blueprint_test_checkout_session')
    return {data:true,error:null};
  throw Error('Unexpected RPC');
 }};
 return {db,calls};
}
test('valid saved scan launches exact $299 USD test Stripe Session and binds order',async()=>{
 const {db,calls:rpcs}=fakeDb();const {stripe,calls:stripeCalls}=fakeStripe();
 const result=await openInstantBlueprintTestCheckout(db,stripe,DOMAIN,EMAIL);
 assert.equal(result.status,200);
 assert.deepEqual(result.body,{url:URL,sessionId:SESSION,orderId:ORDER,status:'pending_payment',reused:false,testMode:true});
 assert.deepEqual(rpcs.map(x=>x.name),['reserve_instant_blueprint_test_checkout','attach_instant_blueprint_test_checkout_session']);
 assert.equal(rpcs[0].args.p_domain,DOMAIN);
 assert.equal(rpcs[0].args.p_customer_email,EMAIL);
 assert.match(rpcs[0].args.p_server_attempt_key,/^[0-9a-f-]{36}$/);
 assert.deepEqual(rpcs[1].args,{p_order_id:ORDER,p_session_id:SESSION});
 const create=stripeCalls[0];
 assert.equal(create.kind,'create');
 assert.equal(create.params.line_items[0].price_data.unit_amount,29900);
 assert.equal(create.params.line_items[0].price_data.currency,'usd');
 assert.equal(create.params.line_items[0].quantity,1);
 assert.equal(create.params.mode,'payment');
 assert.equal(create.params.customer_email,EMAIL);
 assert.equal(create.params.client_reference_id,ORDER);
 assert.deepEqual(create.params.metadata,{purpose:'instant_blueprint_test_hold',instant_order_id:ORDER});
 assert.deepEqual(create.params.payment_intent_data.metadata,create.params.metadata);
 assert.equal(create.params.metadata.audit_id,undefined);
 assert.equal(create.params.metadata.service,undefined);
 assert.equal(create.options.idempotencyKey,'instant-blueprint-test-checkout-'+ORDER);
 assert.ok(!JSON.stringify(result).includes('checks'));
 assert.ok(!JSON.stringify(result).includes('full_scan_snapshot'));
});
test('repeat click reuses saved open test session; no second creation or attachment',async()=>{
 const {db,calls:rpcs}=fakeDb(true);const {stripe,calls:stripeCalls}=fakeStripe(true);
 const result=await openInstantBlueprintTestCheckout(db,stripe,DOMAIN,EMAIL);
 assert.equal(result.status,200);assert.equal(result.body.reused,true);
 assert.deepEqual(stripeCalls.map(x=>x.kind),['retrieve']);
 assert.deepEqual(rpcs.map(x=>x.name),['reserve_instant_blueprint_test_checkout']);
});
test('ineligible or expired report rejected before any Stripe operation',async()=>{
 const {db}=fakeDb(false,true);const {stripe,calls}=fakeStripe();
 const result=await openInstantBlueprintTestCheckout(db,stripe,DOMAIN,EMAIL);
 assert.equal(result.status,409);assert.equal(calls.length,0);
});
test('Stripe test session never accepted if it points to a live-mode or mismatched order',async()=>{
 const {db,calls:rpcs}=fakeDb(true);const {stripe,calls}=fakeStripe();
 stripe.checkout.sessions.retrieve=async()=>{
  calls.push({kind:'retrieve'});return {id:SESSION,url:URL,livemode:true,
   currency:'usd',amount_total:29900,customer_email:EMAIL,client_reference_id:ORDER,
   metadata:{purpose:'instant_blueprint_test_hold',instant_order_id:ORDER},status:'open',payment_status:'unpaid'};
 };
 const result=await openInstantBlueprintTestCheckout(db,stripe,DOMAIN,EMAIL);
 assert.equal(result.status,409);assert.equal(calls.length,1);
 assert.equal(rpcs.length,1);
});
function mockResponse(){
 let status=0,body:any;
 const res:any={
  setHeader:()=>res,
  status:(n:number)=>{status=n;return res;},
  json:(obj:any)=>{body=obj;return res;}
 };
 return {res,out:()=>({status,body})};
}
test('handler denies GET, production keys, invalid host and invalid email',async()=>{
 const old={STRIPE_SECRET_KEY:process.env.STRIPE_SECRET_KEY,STRIPE_PUBLISHABLE_KEY:process.env.STRIPE_PUBLISHABLE_KEY,
  SUPABASE_SERVICE_ROLE_KEY:process.env.SUPABASE_SERVICE_ROLE_KEY,SUPABASE_URL:process.env.SUPABASE_URL};
 try{
  let x=mockResponse();
  await handler({method:'GET'} as any,x.res);
  assert.equal(x.out().status,405);
  process.env.STRIPE_SECRET_KEY='sk_live_never_use';
  process.env.STRIPE_PUBLISHABLE_KEY='pk_live_never_use';
  x=mockResponse();await handler({method:'POST',body:{checkout_kind:'instant_blueprint_test',domain:DOMAIN,email:EMAIL}} as any,x.res);
  assert.equal(x.out().status,503);
  process.env.STRIPE_SECRET_KEY='sk_test_testing_only';
  process.env.STRIPE_PUBLISHABLE_KEY='pk_test_testing_only';
  process.env.SUPABASE_URL='https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY='not_a_real_key';
  x=mockResponse();await handler({method:'POST',body:{checkout_kind:'instant_blueprint_test',domain:'../private',email:EMAIL}} as any,x.res);
  assert.equal(x.out().status,400);
  x=mockResponse();await handler({method:'POST',body:{checkout_kind:'instant_blueprint_test',domain:DOMAIN,email:'no'}} as any,x.res);
  assert.equal(x.out().status,400);
 }finally{
  for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;
 }
});
test('free report uses new checkout locator; legacy audit and DFY paths remain intact',()=>{
 const report=readFileSync('pages/AIVisibilityChecker.tsx','utf8');
 const checkout=readFileSync('pages/Checkout.tsx','utf8');
 assert.match(report,/checkout\?service=diy&instant_domain=/);
 assert.match(report,/checkout\?service=dfy/);
 assert.match(checkout,/LegacyCheckout/);
 assert.match(checkout,/selectedPlan\.id !== 'diy' \|\| Boolean\(auditId\)/);
 assert.match(checkout,/instant_domain/);
 assert.match(checkout,/InstantBlueprintCheckout/);
});
