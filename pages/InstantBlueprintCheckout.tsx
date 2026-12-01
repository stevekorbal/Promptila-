import React,{useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {ArrowLeft,Check,Globe,Lock,Mail,ShieldCheck,User} from 'lucide-react';

// Uses the existing /checkout route, the existing Promptila checkout layout,
// and the Step 3 server-only Stripe TEST path. No legacy AUD-* workflow changes.
export default function InstantBlueprintCheckout(){
 const [params]=useSearchParams();
 const domain=params.get('instant_domain')||'';
 const [form,setForm]=useState({firstName:'',lastName:'',email:''});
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
   if(!domain)throw Error('Choose a completed Instant Checker report before checkout.');
   const r=await fetch('/api/create-checkout-session',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({checkout_kind:'instant_blueprint_test',domain,email:form.email.trim()})
   });
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw Error(d.error||'Stripe test checkout is unavailable.');
   if(!d.testMode||d.status!=='pending_payment'||typeof d.url!=='string')
    throw Error('Unexpected checkout response.');
   const destination=new URL(d.url);
   if(destination.protocol!=='https:'||destination.hostname!=='checkout.stripe.com')
    throw Error('Untrusted payment destination.');
   // Return or redirect alone is never proof of payment.
   window.location.assign(destination.href);
  }catch(err:any){setError(err.message||'Unable to open test checkout.');}
  finally{setBusy(false);busyRef.current=false;}
 }

 const fieldClass='w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500';
 const labelClass='block text-xs font-bold uppercase tracking-wide text-slate-700 mb-2';
 return <div className="min-h-screen bg-slate-50 pt-28 pb-20">
  <div className="max-w-6xl mx-auto px-4 sm:px-6">
   <Link to={domain?'/ai-visibility-checker/report/'+encodeURIComponent(domain):'/ai-visibility-checker'}
    className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-indigo-700 mb-7">
    <ArrowLeft className="w-4 h-4"/>Back to Instant Checker
   </Link>
   <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Get Your AI Visibility Blueprint</h1>
   <p className="mt-2 text-sm text-slate-500">Your personalized Blueprint uses your saved Instant Checker results. No separate Free AI Audit is required.</p>
   <div className="inline-flex bg-white border border-slate-200 rounded-xl shadow-sm p-1.5 mt-7 mb-8 text-sm">
    <span className="bg-indigo-600 text-white font-semibold px-4 py-2.5 rounded-lg">AI Visibility Blueprint <span className="ml-1 text-xs opacity-80">$299</span></span>
    <Link to="/checkout?service=dfy" className="px-4 py-2.5 text-slate-600 hover:text-indigo-700">Done-For-You Optimization <span className="text-xs">$999</span></Link>
   </div>

   <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
    <div className="lg:col-span-7 space-y-6">
     <form onSubmit={begin} id="instant-blueprint-checkout-form" className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
      <div className="flex items-center gap-3 border-b border-slate-100 pb-5 mb-6">
       <span className="bg-indigo-50 text-indigo-700 w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm">1</span>
       <div><h2 className="text-lg font-bold text-slate-900">Your details</h2><p className="text-xs text-slate-500">Enter your details below.</p></div>
      </div>
      <p className="text-sm text-slate-600 mb-6">Your email will be associated with the exact saved scan selected for your $299 Blueprint.</p>
      <div className="grid sm:grid-cols-2 gap-4">
       <label><span className={labelClass}>First name</span><span className="relative block"><User className="absolute left-3 top-3.5 h-4 w-4 text-slate-400"/><input className={fieldClass+' pl-10'} autoComplete="given-name" maxLength={100} placeholder="Jane" value={form.firstName} onChange={e=>setForm(v=>({...v,firstName:e.target.value}))}/></span></label>
       <label><span className={labelClass}>Last name</span><input className={fieldClass} autoComplete="family-name" maxLength={100} placeholder="Doe" value={form.lastName} onChange={e=>setForm(v=>({...v,lastName:e.target.value}))}/></label>
       <label className="sm:col-span-2"><span className={labelClass}>Work email *</span><span className="relative block"><Mail className="absolute left-3 top-3.5 h-4 w-4 text-slate-400"/><input className={fieldClass+' pl-10'} type="email" autoComplete="email" required maxLength={254} placeholder="jane@company.com" value={form.email} onChange={e=>setForm(v=>({...v,email:e.target.value}))}/></span></label>
       <div className="sm:col-span-2"><span className={labelClass}>Website selected from Instant Checker</span>
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-sm text-slate-700 break-all">
         <Globe className="w-4 h-4 text-slate-500 shrink-0"/>{domain||'No saved scan selected'}
        </div>
       </div>
      </div>
      {domain?
       <div className="mt-6 bg-indigo-50 border border-indigo-100 rounded-xl p-4 text-sm text-indigo-900">
        <strong>Instant Checker scan selected</strong>
        <p className="text-xs mt-2">We will verify the saved scan, its seven-day eligibility and the original score on the server before opening Stripe. Technical evidence stays private.</p>
       </div>:
       <div className="mt-6 bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900">
        <strong>Connect your Instant Checker report</strong>
        <p className="mt-1">Open your saved report and select Get DIY Blueprint to associate the correct website.</p>
        <Link className="underline font-semibold inline-block mt-2" to="/ai-visibility-checker">Open the free Instant Checker</Link>
       </div>}
      {error&&<p role="alert" className="mt-4 p-3 rounded-lg bg-rose-50 text-rose-700 text-sm">{error}</p>}
      <button className="mt-6 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 py-4 text-white font-extrabold disabled:opacity-60 lg:hidden" disabled={!domain||busy} type="submit">
       {busy?'Preparing test checkout…':'Continue to $299 Stripe test checkout'}
      </button>
     </form>
     <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
      <div className="flex gap-3 items-center border-b border-slate-100 pb-5 mb-6">
       <span className="bg-indigo-50 text-indigo-700 w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm">2</span>
       <div><h2 className="text-lg font-bold text-slate-900">Payment Information</h2><p className="text-xs text-slate-500">Secure Stripe-hosted test checkout</p></div>
      </div>
      <div className="rounded-xl border border-indigo-100 bg-indigo-50 px-5 py-7 text-center text-sm text-indigo-900">
       <Lock className="mx-auto h-6 w-6 mb-3"/>
       <strong>Prelaunch test mode</strong>
       <p className="mt-2">After you submit your email, you'll proceed to Stripe's hosted TEST checkout. No paid Blueprint generation or customer delivery is enabled.</p>
       {returned&&<p className="mt-2 font-semibold">You returned from Stripe. A return does not confirm payment or enable fulfillment.</p>}
       {cancelled&&<p className="mt-2 font-semibold">The test checkout was canceled. You can reopen the existing session.</p>}
      </div>
      <p className="mt-4 text-xs text-slate-500 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-600"/>Payment details are handled by Stripe, not stored on Promptila servers.</p>
     </section>
    </div>

    <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-7">
     <div className="flex items-center justify-between border-b border-slate-100 pb-5 mb-5"><h2 className="text-lg font-bold text-slate-900">Order Summary</h2><span className="text-xs text-slate-500">1 Item</span></div>
     <div className="rounded-xl bg-slate-50 border border-slate-100 p-5">
      <p className="text-xs uppercase tracking-wide font-bold text-indigo-600">Selected service</p>
      <div className="flex justify-between font-bold mt-1 gap-2"><span>AI Visibility Blueprint</span><span>$299</span></div>
      <p className="text-xs text-slate-600 mt-3">A website-specific implementation plan based on your existing Instant Checker evidence.</p>
      <div className="mt-4 pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-600">
       <p className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0"/>Full 25-check technical diagnosis</p>
       <p className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0"/>Prioritized implementation guidance</p>
       <p className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0"/>Business-specific AI visibility recommendations</p>
      </div>
     </div>
     <div className="mt-5 space-y-3 text-sm">
      <div className="flex justify-between text-slate-600"><span>Service subtotal</span><span>$299</span></div>
      <div className="flex justify-between text-slate-600"><span>Billing</span><span>One-time payment</span></div>
      <div className="flex justify-between text-slate-600"><span>Test checkout amount</span><span>$299 USD</span></div>
      <div className="flex justify-between border-t border-slate-100 pt-4 items-center font-bold"><span>Checkout total</span><span className="text-2xl text-indigo-600">$299</span></div>
     </div>
     <p className="text-xs text-slate-500 mt-3">Prelaunch TEST only. A Stripe redirect does not trigger payment fulfillment.</p>
     <button form="instant-blueprint-checkout-form" type="submit" disabled={!domain||busy}
      className="hidden lg:block mt-5 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 py-4 text-white font-bold disabled:opacity-60">
      {busy?'Preparing test checkout…':'Continue to Stripe TEST checkout • $299'}
     </button>
     <p className="mt-5 text-xs text-slate-500 flex items-center gap-2"><Lock className="w-4 h-4"/>Stripe-hosted secure checkout</p>
    </aside>
   </div>
  </div>
 </div>;
}
