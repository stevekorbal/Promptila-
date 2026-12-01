import React,{useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {ShieldCheck,ArrowLeft,Lock} from 'lucide-react';

// Only used when a customer arrived via the Instant Checker report's DIY link.
// The legacy AUD-... Checkout component is intentionally not changed.
export default function InstantBlueprintCheckout(){
 const [params]=useSearchParams();
 const domain=params.get('instant_domain')||'';
 const [email,setEmail]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const busyRef=useRef(false);
 const returned=params.get('instant_return')==='1';
 const cancelled=params.get('instant_cancel')==='1';
 async function begin(e:React.FormEvent){
  e.preventDefault();
  if(busyRef.current)return;
  busyRef.current=true;setBusy(true);setError('');
  try{
   const r=await fetch('/api/create-checkout-session',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({checkout_kind:'instant_blueprint_test',domain,email})
   });
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw Error(d.error||'Test checkout is unavailable.');
   if(!d.testMode||d.status!=='pending_payment'||typeof d.url!=='string')
    throw Error('Unexpected checkout response.');
   const destination=new URL(d.url);
   if(destination.protocol!=='https:'||destination.hostname!=='checkout.stripe.com')
    throw Error('Untrusted payment destination.');
   // Stripe-hosted test checkout; a redirect is never proof of payment.
   window.location.assign(destination.href);
  }catch(err:any){setError(err.message||'Unable to open test checkout.');}
  finally{setBusy(false);busyRef.current=false;}
 }
 return <div className="min-h-screen bg-slate-50 py-14 px-4">
  <div className="max-w-xl mx-auto">
   <Link to={'/ai-visibility-checker/report/'+encodeURIComponent(domain)}
    className="text-indigo-700 inline-flex items-center gap-2 text-sm font-semibold mb-5">
    <ArrowLeft className="w-4 h-4"/>Back to your Instant Checker report
   </Link>
   <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-9">
    <div className="flex items-center gap-2 text-indigo-700 font-bold text-sm mb-4">
     <ShieldCheck className="w-5 h-5"/> Promptila · Secure test checkout
    </div>
    <h1 className="text-2xl font-extrabold text-slate-900">DIY AI Visibility Blueprint</h1>
    <p className="text-3xl font-extrabold text-indigo-700 mt-3">$299 <span className="text-sm font-medium text-slate-500">USD · One-time</span></p>
    <p className="mt-4 text-sm text-slate-600">Your Blueprint will be based on the saved Instant Checker results for <strong className="break-all">{domain}</strong>. A separate Free AI Audit is not required.</p>
    <div className="mt-5 rounded-lg bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
      <strong>Prelaunch test mode:</strong> Only Stripe test checkout is available. No paid Blueprint generation or delivery is enabled.
      {returned&&<p className="mt-2">You returned from Stripe. This return does not confirm payment or trigger fulfillment.</p>}
      {cancelled&&<p className="mt-2">The test checkout was canceled. You may reopen your existing session.</p>}
    </div>
    <form onSubmit={begin} className="mt-7 space-y-5">
     <label className="block text-sm font-semibold text-slate-800">Customer email
      <input type="email" required maxLength={254} autoComplete="email"
       value={email} onChange={e=>setEmail(e.target.value)}
       placeholder="you@company.com"
       className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 focus:ring-2 focus:ring-indigo-500"/>
     </label>
     {error&&<p role="alert" className="text-sm text-rose-700 rounded-lg bg-rose-50 p-3">{error}</p>}
     <button disabled={busy||!domain} type="submit"
      className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold py-4">
      {busy?'Preparing secure test checkout…':'Continue to $299 Stripe test checkout'}
     </button>
    </form>
    <p className="mt-5 text-xs text-slate-500 flex items-start gap-2">
     <Lock className="w-4 h-4 flex-shrink-0"/> Your complete technical findings remain private. Starting checkout does not constitute payment or delivery.
    </p>
   </div>
  </div>
 </div>;
}
