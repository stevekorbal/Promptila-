import type {VercelRequest,VercelResponse} from '@vercel/node';
import {randomUUID} from 'node:crypto';
import Stripe from 'stripe';
import {createClient} from '@supabase/supabase-js';

// Step 3 only: authorize a frozen Instant Checker snapshot and open Stripe TEST
// Checkout. Do not mark an order paid; no webhook, delivery or AI generation.
export default async function handler(req:VercelRequest,res:VercelResponse){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 const secret=process.env.STRIPE_SECRET_KEY||'';
 const publishable=process.env.STRIPE_PUBLISHABLE_KEY||'';
 if(!secret.startsWith('sk_test_')||!publishable.startsWith('pk_test_'))
  return res.status(503).json({error:'Instant Blueprint checkout is available in Stripe test mode only.'});
 const dbUrl=(process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL||'')
  .replace(/\/rest\/v1\/?$/,'').replace(/\/$/,'');
 const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY||'';
 if(!dbUrl||!serviceKey)return res.status(503).json({error:'Checkout is not configured.'});
 const rawDomain=req.body?.domain;
 const rawEmail=req.body?.email;
 if(typeof rawDomain!=='string'||rawDomain.length>253||rawDomain!==rawDomain.trim()||
   rawDomain!==rawDomain.toLowerCase()||
   !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(rawDomain)||!rawDomain.includes('.')||
   rawDomain.includes('..')||rawDomain.split('.').some(x=>x.length>63||x.startsWith('-')||x.endsWith('-')))
  return res.status(400).json({error:'Open a saved Instant Checker report to begin checkout.'});
 if(typeof rawEmail!=='string'||rawEmail.length>254||
   !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail.trim()))
  return res.status(400).json({error:'Enter a valid customer email address.'});
 const email=rawEmail.trim().toLowerCase();
 const domain=rawDomain;
 try{
  // Exact canonical hostname is a PUBLIC report locator, not an authorization
  // token or raw scan reference. The service-role-only RPC resolves the UUID
  // and validates current status/version/freshness and all 25 checks.
  const db=createClient(dbUrl,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.rpc('reserve_instant_blueprint_test_checkout',{
   p_domain:domain,p_customer_email:email,p_server_attempt_key:randomUUID()
  });
  if(error){
   console.warn('Instant Blueprint reservation rejected',{code:error.code});
   return res.status(409).json({error:'This saved scan is unavailable or expired. Run a fresh Instant Checker scan before checkout.'});
  }
  const pending=Array.isArray(data)?data[0]:null;
  if(!pending?.order_id||pending.source_domain!==domain)
   return res.status(503).json({error:'Unable to reserve this saved scan.'});

  const stripe=new Stripe(secret);
  const orderId:String=String(pending.order_id);
  if(pending.stripe_session_id){
   const previous=await stripe.checkout.sessions.retrieve(String(pending.stripe_session_id));
   if(previous.livemode||previous.metadata?.instant_order_id!==orderId||
     previous.metadata?.purpose!=='instant_blueprint_test_hold'||
     previous.customer_email?.toLowerCase()!==email||
     previous.amount_total!==29900||previous.currency!=='usd')
    return res.status(409).json({error:'This checkout requires manual review. No new payment was created.'});
   if(previous.status!=='open'||previous.payment_status!=='unpaid'||!previous.url)
    return res.status(409).json({error:'The existing test checkout is no longer open. No duplicate checkout was created.'});
   return res.status(200).json({url:previous.url,sessionId:previous.id,orderId,status:'pending_payment',reused:true,testMode:true});
  }

  // The fixed price and order association originate exclusively on the server.
  // Purpose is deliberately NOT "diy": legacy audit-based Stripe handlers
  // must never interpret this prelaunch test checkout as a paid Blueprint.
  const paymentMetadata={
   purpose:'instant_blueprint_test_hold',instant_order_id:orderId
  };
  const base='https://www.promptila.com';
  const back=base+'/checkout?service=diy&instant_domain='+encodeURIComponent(domain);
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
  return res.status(200).json({
   url:session.url,sessionId:session.id,orderId,status:'pending_payment',
   reused:false,testMode:true
  });
 }catch(error:any){
  console.error('Instant Blueprint test checkout failed',error?.type||error?.code||'internal');
  return res.status(503).json({error:'Unable to initialize Stripe test checkout. No order has been marked paid.'});
 }
}
