import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
// Preserve the existing payment metadata rules without a Vercel runtime import.
function cleanMetaString(val: any, maxLength = 200): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLength);
}

function normalizeService(service: any): 'diy' | 'dfy' | 'monitoring' {
  const s = String(service || '').toLowerCase().trim();
  if (s === 'dfy' || s === 'optimization') return 'dfy';
  if (s === 'monitoring' || s === 'monthly') return 'monitoring';
  return 'diy';
}

function sanitizeAuditId(auditId: any): string {
  if (!auditId) return '';
  const cleaned = String(auditId).trim().toUpperCase();
  return /^AUD-\d{4,}$/.test(cleaned) ? cleaned.slice(0, 200) : '';
}

function extractStripeMetadata(body: any): {
  service: 'diy' | 'dfy' | 'monitoring';
  audit_id: string;
  customer_email: string;
  customer_name: string;
  customer_phone: string;
  business_name: string;
  website: string;
} {
  const emailRaw = body?.customer_email ?? body?.email ?? '';
  const email = String(emailRaw).trim().toLowerCase().slice(0, 200);

  const nameRaw =
    body?.customer_name ??
    `${body?.firstName || ''} ${body?.lastName || ''}`.trim();
  const name = cleanMetaString(nameRaw, 200);
  const customer_phone = cleanMetaString(body?.customer_phone ?? body?.phone ?? '', 50);

  const businessRaw = body?.business_name ?? body?.businessName ?? '';
  const business = cleanMetaString(businessRaw, 200);

  const websiteRaw = body?.website ?? '';
  const website = cleanMetaString(websiteRaw, 200);

  const auditIdRaw = body?.audit_id ?? body?.auditId ?? '';
  const audit_id = sanitizeAuditId(auditIdRaw);

  const service = normalizeService(body?.service);

  return {
    service,
    audit_id,
    customer_email: email,
    customer_name: name,
    customer_phone,
    business_name: business,
    website,
  };
}



function getStripeInstance(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY || '';
  return new Stripe(secretKey);
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  // Isolated test-only Instant Checker purchase path. Legacy audit, DFY and
  // monitoring checkout calls continue through the unchanged branch below.
  if(req.body?.checkout_kind==='instant_blueprint_test')
    return instantBlueprintTestHandler(req,res);


  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return res.status(500).json({
      error: 'Stripe secret key is not configured',
    });
  }

  try {
    const stripe = getStripeInstance();
    const body = req.body || {};
    const metadata = extractStripeMetadata(body);
    const customerEmail = metadata.customer_email;
    const isSubscription = metadata.service === 'monitoring';

    // Configure line items based on service - never take amount from browser
    let lineItems: Stripe.Checkout.SessionCreateParams.LineItem[];

    if (metadata.service === 'diy') {
      // Replaced old $297 Price ID price_1UJC8aEiysYUzP6RcCbZ4kYP with inline 29900 cents
      lineItems = [
        {
          price_data: {
            currency: 'usd',
            unit_amount: 29900,
            product_data: {
              name: 'AI Visibility Blueprint (DIY)',
            },
          },
          quantity: 1,
        },
      ];
    } else if (metadata.service === 'dfy') {
      lineItems = [
        {
          price_data: {
            currency: 'usd',
            unit_amount: 99900,
            product_data: {
              name: 'Turnkey DFY AI Visibility Optimization',
            },
          },
          quantity: 1,
        },
      ];
    } else {
      // Monthly Monitoring subscription ($99/mo)
      lineItems = [
        {
          price_data: {
            currency: 'usd',
            unit_amount: 9900,
            recurring: {
              interval: 'month',
            },
            product_data: {
              name: 'Monthly AI Visibility Monitoring',
            },
          },
          quantity: 1,
        },
      ];
    }

    const cancelQuery = new URLSearchParams({ service: metadata.service });
    if (metadata.audit_id) {
      cancelQuery.set('audit_id', metadata.audit_id);
    }

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      mode: isSubscription ? 'subscription' : 'payment',
      line_items: lineItems,
      metadata,
      success_url:
        'https://www.promptila.com/checkout/success?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: `https://www.promptila.com/checkout?${cancelQuery.toString()}`,
    };

    if (customerEmail) {
      sessionParams.customer_email = customerEmail;
    }

    if (metadata.audit_id) {
      sessionParams.client_reference_id = metadata.audit_id;
    }

    if (isSubscription) {
      // Stripe refuses payment_intent_data for subscriptions
      sessionParams.subscription_data = {
        metadata,
      };
    } else {
      const paymentIntentData: Stripe.Checkout.SessionCreateParams.PaymentIntentData = {
        metadata,
      };
      if (customerEmail) {
        paymentIntentData.receipt_email = customerEmail;
      }
      sessionParams.payment_intent_data = paymentIntentData;
    }

    const session = await stripe.checkout.sessions.create(sessionParams);

    return res.status(200).json({
      url: session.url,
      sessionId: session.id,
      metadata,
    });
  } catch (error: any) {
    console.error('Stripe checkout error:', error);

    return res.status(500).json({
      error: 'Unable to create checkout session',
      message: error?.message || String(error),
    });
  }
}

// Bundled into the existing Vercel Checkout function: Hobby limits deployments
// to 12 functions. This code never marks paid or initiates Blueprint delivery.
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

async function instantBlueprintTestHandler(req:VercelRequest,res:VercelResponse){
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
