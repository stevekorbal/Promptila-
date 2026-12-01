import type {VercelRequest,VercelResponse} from '@vercel/node';
import {randomUUID} from 'node:crypto';
import Stripe from 'stripe';
import {createClient} from '@supabase/supabase-js';

type Outcome={status:number;body:Record<string,unknown>};

/** Testable server-side operation: only server-generated identifiers can bind a scan to Stripe. */
export async function openInstantBlueprintTestCheckout(db:any,stripe:any,domain:string,email:string):Promise<Outcome>{
 // Exact hostname is a public report locator, not authorization to scan evidence.
 // service_role RPC resolves the internal scan UUID, validates status/version/freshness
 // and freezes all 25 checks without returning them to the browser.
 const {data,error}=await db.rpc('reserve_instant_blueprint_test_checkout',{
  p_domain:domain,p_customer_email:email,p_server_attempt_key:randomUUID()
 });
 if(error){
  console.warn('Instant Blueprint reservation rejected',{code:error.code});
  return {status:409,body:{error:'This saved scan is unavailable or expired. Run a fresh Instant Checker scan before checkout.'}};
 }
 const pending=Array.isArray(data)?data[0]:null;
 if(!pending?.order_id||pending.source_domain!==domain)
  return {status:503,body:{error:'Unable to reserve this saved scan.'}};
 const orderId=String(pending.order_id);
 if(pending.stripe_session_id){
  const previous=await stripe.checkout.sessions.retrieve(String(pending.stripe_session_id));
  if(previous.livemode||previous.metadata?.instant_order_id!==orderId||
    previous.metadata?.purpose!=='instant_blueprint_test_hold'||
    previous.customer_email?.toLowerCase()!==email||
    previous.amount_total!==29900||previous.currency!=='usd')
   return {status:409,body:{error:'This checkout requires manual review. No new payment was created.'}};
  if(previous.status!=='open'||previous.payment_status!=='unpaid'||!previous.url)
   return {status:409,body:{error:'The existing test checkout is no longer open. No duplicate checkout was created.'}};
  return {status:200,body:{url:previous.url,sessionId:previous.id,orderId,status:'pending_payment',reused:true,testMode:true}};
 }

 // Intentionally use a new, HOLD-only metadata purpose, NOT the legacy
 // service='diy' and NOT an AUD-* audit ID. No old fulfillment flow is eligible.
 const paymentMetadata={purpose:'instant_blueprint_test_hold',instant_order_id:orderId};
 const back='https://www.promptila.com/checkout?service=diy&instant_domain='+encodeURIComponent(domain);
 const session=await stripe.checkout.sessions.create({
  mode:'payment',
  line_items:[{price_data:{
   currency:'usd',unit_amount:29900,
   product_data:{name:'Promptila DIY AI Visibility Blueprint'}
  },quantity:1}],
  customer_email:email,
  client_reference_id:orderId,
  metadata:paymentMetadata,
  payment_intent_data:{metadata:paymentMetadata,receipt_email:email},
  success_url:back+'&instant_return=1',
  cancel_url:back+'&instant_cancel=1'
 },{idempotencyKey:'instant-blueprint-test-checkout-'+orderId});
 if(session.livemode||session.amount_total!==29900||session.currency!=='usd'||
   session.client_reference_id!==orderId||session.customer_email?.toLowerCase()!==email||
   !session.id.startsWith('cs_test_')||!session.url||
   new URL(session.url).hostname!=='checkout.stripe.com')
  throw Error('Unexpected Stripe test Checkout Session response');

 const linked=await db.rpc('attach_instant_blueprint_test_checkout_session',{
  p_order_id:orderId,p_session_id:session.id
 });
 if(linked.error||linked.data!==true)
  throw Error('Unable to associate Stripe session with frozen order');
 return {status:200,body:{
  url:session.url,sessionId:session.id,orderId,status:'pending_payment',
  reused:false,testMode:true
 }};
}

export default async function handler(req:VercelRequest,res:VercelResponse){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 const secret=process.env.STRIPE_SECRET_KEY||'';
 const publishable=process.env.STRIPE_PUBLISHABLE_KEY||'';
 // Fail closed if any production/live key is configured.
 if(!secret.startsWith('sk_test_')||!publishable.startsWith('pk_test_'))
  return res.status(503).json({error:'Instant Blueprint checkout is available in Stripe test mode only.'});
 const dbUrl=(process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL||'')
  .replace(/\/rest\/v1\/?$/,'').replace(/\/$/,'');
 const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY||'';
 if(!dbUrl||!serviceKey)return res.status(503).json({error:'Checkout is not configured.'});
 const domain=req.body?.domain,emailInput=req.body?.email;
 if(typeof domain!=='string'||domain.length>253||domain!==domain.trim()||
   domain!==domain.toLowerCase()||
   !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(domain)||!domain.includes('.')||
   domain.includes('..')||domain.split('.').some(x=>x.length>63||x.startsWith('-')||x.endsWith('-')))
  return res.status(400).json({error:'Open a saved Instant Checker report to begin checkout.'});
 if(typeof emailInput!=='string'||emailInput.length>254||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim()))
  return res.status(400).json({error:'Enter a valid customer email address.'});
 const email=emailInput.trim().toLowerCase();
 try{
  const db=createClient(dbUrl,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const stripe=new Stripe(secret);
  const result=await openInstantBlueprintTestCheckout(db,stripe,domain,email);
  return res.status(result.status).json(result.body);
 }catch(error:any){
  console.error('Instant Blueprint test checkout failed',error?.type||error?.code||'internal');
  return res.status(503).json({error:'Unable to initialize Stripe test checkout. No order has been marked paid.'});
 }
}
