import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import {buildFixPlan} from '../api/_lib/instant-fix-plan.ts';
import {estimateReadiness} from '../api/_lib/instant-estimates.ts';
import {publicResult} from '../api/instant-checker.ts';

const groups:[string,[string,number][]][]=[
 ['AI crawler access',[['A1',5],['A2',5],['A3',5],['A4',5],['A5',5]]],
 ['Structured data',[['B1',5],['B2',5],['B3',5],['B4',5]]],
 ['Semantic structure',[['C1',5],['C2',4],['C3',5],['C4',3],['C5',3]]],
 ['Content and entity signals',[['D1',4],['D2',4],['D3',4],['D4',3]]],
 ['llms.txt',[['E1',5],['E2',3],['E3',2]]],
 ['Technical health',[['F1',3],['F2',3],['F3',2],['F4',2]]]
];
const failed=new Set(['B1','B2','B3','B4','C4','E1','E2','E3','F3']);
const checks=groups.flatMap(([category,items])=>items.map(([id,points])=>({id,category,label:id,points,status:(id==='D3'?'unverified':failed.has(id)?'fail':'pass') as 'pass'|'fail'|'unverified',evidence:id==='D3'?'About page: HTTP 403':'Checked website evidence'})));
const categories=Object.fromEntries(groups.map(([name,items])=>{
 const own=checks.filter(x=>x.category===name),verified=own.filter(x=>x.status!=='unverified');
 return [name,{score:verified.length===own.length?own.filter(x=>x.status==='pass').reduce((n,x)=>n+x.points,0):null,max:items.reduce((n,x)=>n+x[1],0),verified:verified.length,total:own.length}];
}));
const plan=buildFixPlan(checks);
const estimated_readiness=estimateReadiness(checks);
assert.equal(estimated_readiness?.overall.value,63);
assert.deepEqual(plan.map(x=>x.impact),[20,10,3,2]);
assert.ok(!plan.some(x=>x.id.includes('D3')));
const report={
 domain:'www.biglakecandy.com',url:'https://www.biglakecandy.com/',scanned_at:'2026-11-23T14:50:35.591Z',status:'incomplete',
 score:null,classification:null,categories,checks,estimated_readiness,engines:{ChatGPT:null,Gemini:null,Claude:null,Perplexity:null},
 crawlerAccess:{ChatGPT:'Allowed',Gemini:'Allowed',Claude:'Allowed',Perplexity:'Allowed'},
 js_dependent:true,elapsed_ms:6086,rendering:{status:'complete',pages:2,elapsed_ms:5735,requests:3,bytes:297314},
 summary:{strengths:['Homepage fetchable'],weaknesses:['Valid JSON-LD','Heading hierarchy'],uncertain:['About or company information'],unverified_count:1},
 provisional:{minimum:61,maximum:65,verified_points:61,unknown_points:4,is_provisional:true},
 disclaimer:'Website-signal readiness estimates only. No AI models were queried.',
 llms_note:'llms.txt is voluntary and is not a requirement or guarantee for AI recommendations.'
};
const published=publicResult({result:report});
assert.ok(published,'Public report projection missing');
const serialized=JSON.stringify(published);
for(const secret of ['checks','evidence','JSON-LD','Heading hierarchy','canonical','llms.txt','robots_rules','probes','network_events','prioritized'])assert.ok(!serialized.includes(secret),'Public API exposed '+secret);
const server=spawn('node',['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173','--strictPort'],{stdio:'ignore'});
let browser:Awaited<ReturnType<typeof puppeteer.launch>>|undefined;
try{
 let ready=false;
 for(let i=0;i<60;i++){
  try{const r=await fetch('http://127.0.0.1:4173/ai-visibility-checker');if(r.ok){ready=true;break;}}catch{}
  await new Promise(resolve=>setTimeout(resolve,300));
 }
 assert.ok(ready,'Vite preview failed to start');
 browser=await puppeteer.launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:true});
 mkdirSync('qa-screenshots',{recursive:true});
 for(const [name,width,height] of [['desktop',1280,900],['mobile',390,844]] as const){
  const page=await browser.newPage();
  try{
   let checkoutPayload:any=null;
   await page.setViewport({width,height,deviceScaleFactor:1});
   await page.setRequestInterception(true);
   page.on('request',req=>{
    if(req.url().includes('/api/create-checkout-session')&&req.method()==='POST'){
     try{checkoutPayload=JSON.parse(req.postData()||'{}');}catch{}
     void req.respond({status:503,contentType:'application/json',
      body:JSON.stringify({error:'Stripe test checkout mocked during browser QA'})});
    }else if(req.url().includes('/api/instant-checker?domain=')){
     void req.respond({status:200,contentType:'application/json',body:JSON.stringify({report:published,stale:false})});
    }else void req.continue();
   });
   await page.goto('http://127.0.0.1:4173/ai-visibility-checker/report/www.biglakecandy.com',{waitUntil:'networkidle2',timeout:30000});
   await page.waitForSelector('h2',{timeout:10000});
   const state=await page.evaluate(()=>{
    const text=document.body.innerText;
    const heading=Array.from(document.querySelectorAll('h3')).map(e=>e.textContent?.trim());
    return {text,heading,scroll:document.documentElement.scrollWidth,viewport:window.innerWidth};
   });
   assert.ok(state.text.includes('61–65'),'Provisional range missing');
   assert.ok(state.text.includes('Estimated result'),'Expected estimated result status badge');
   assert.ok(!state.text.includes('Incomplete scan'),'Old incomplete label should not appear with numerical estimate');
   assert.ok(state.text.includes('11/15'),'Confirmed business-identity category points missing');
   assert.ok(state.text.includes('4 additional points unverified'),'Unverified points not labeled');
   for(const number of ['68','67','72'])assert.ok(state.text.includes(number),'Missing numerical engine estimate '+number);
   assert.ok(state.text.includes('Score badge'),'Badge section missing');
   assert.ok(state.text.includes('Optional embeddable badge'),'Eligible estimated badge missing');
   assert.equal((state.text.match(/An estimated score is not verified/g)||[]).length,1,'Duplicate top-level estimate disclaimer');
   assert.ok(state.text.includes('Your improvement plan preview'),'Paid-plan preview missing');
   assert.ok(state.text.includes('Business information clarity'),'Broad improvement area missing');
   assert.ok(state.text.includes('$299 — DIY AI Visibility Blueprint'),'DIY pricing missing');
   assert.ok(state.text.includes('$999 — Done-For-You Optimization'),'DFY pricing missing');
   for(const secret of ['Valid JSON-LD','Heading hierarchy','canonical URL','llms.txt','Prioritized fix plan','HTTP 403','JSON-LD','Specific technical findings']){
    assert.ok(!state.text.includes(secret),'Detailed free-report leak '+secret);
   }
   const links=await page.$$eval('a[href*="/checkout?service="]',els=>els.map(el=>el.getAttribute('href')));
   assert.ok(links.some(x=>x?.includes('service=diy')&&x.includes('instant_domain=www.biglakecandy.com')),'Saved-domain DIY checkout route missing');
   assert.ok(links.some(x=>x?.includes('service=dfy')),'Existing DFY checkout route missing');
   assert.ok(state.scroll<=state.viewport+2,`${name} horizontal overflow ${state.scroll} > ${state.viewport}`);
   await page.screenshot({path:'qa-screenshots/instant-checker-'+name+'.png',fullPage:true});
   console.log('UI_SMOKE '+JSON.stringify({viewport:name,passed:true,overflow:state.scroll-state.viewport,paidLinks:true}));
   await page.goto('http://127.0.0.1:4173/checkout?service=diy&instant_domain=www.biglakecandy.com',{waitUntil:'networkidle2'});
   await page.waitForSelector('input[type=email]');
   const checkoutText=await page.evaluate(()=>document.body.innerText);
   assert.ok(checkoutText.includes('Get Your AI Visibility Blueprint'),'Original checkout headline missing');
   assert.ok(checkoutText.includes('Order Summary'),'Original checkout order-summary layout missing');
   assert.ok(checkoutText.includes('Your details'),'Original checkout customer-details section missing');
   assert.ok(checkoutText.includes('Payment Information'),'Original checkout payment section missing');
   assert.ok(checkoutText.includes('AI Visibility Blueprint'),'Instant Blueprint service missing');
   assert.ok(checkoutText.includes('Prelaunch test mode'),'Public fulfillment HOLD missing');
   assert.ok(!checkoutText.includes('Select your completed free audit'),'Legacy audit requirement leaked');
   await page.type('input[type=email]','buyer@example.invalid');
   await page.click(name==='desktop'?'aside button[type=submit]':'form#instant-blueprint-checkout-form button[type=submit]');
   await page.waitForFunction(()=>document.body.innerText.includes('Stripe test checkout mocked during browser QA'));
   assert.deepEqual(checkoutPayload,{checkout_kind:'instant_blueprint_test',domain:'www.biglakecandy.com',email:'buyer@example.invalid'});
   console.log('INSTANT_CHECKOUT_UI '+JSON.stringify({viewport:name,pendingOnly:true,emailCaptured:true,legacyAuditRequired:false}));
   await page.goto('http://127.0.0.1:4173/checkout?service=diy',{waitUntil:'networkidle2'});
   const noScanText=await page.evaluate(()=>document.body.innerText);
   assert.ok(noScanText.includes('Connect your Instant Checker report'),'Unqualified DIY route must require saved Instant Checker');
   assert.ok(!noScanText.includes('Connect your free audit before paying'),'Unqualified DIY route fell into legacy audit checkout');
   await page.goto('http://127.0.0.1:4173/checkout?service=diy&audit_id=AUD-100073',{waitUntil:'networkidle2'});
   const legacyText=await page.evaluate(()=>document.body.innerText);
   assert.ok(legacyText.includes('Get Your AI Visibility Blueprint'),'Legacy audit page no longer available');
   assert.ok(!legacyText.includes('Connect your Instant Checker report'),'Legacy AUD-* path changed unexpectedly');
   console.log('CHECKOUT_ROUTE_QA '+JSON.stringify({viewport:name,instantDefault:true,legacyAuditPreserved:true}));

  }finally{await page.close();}
 }
}finally{if(browser)await browser.close();server.kill('SIGTERM');}
