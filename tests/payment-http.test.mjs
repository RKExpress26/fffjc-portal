import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeSandboxCheckoutHandler, makeSandboxWebhookHandler } from '../supabase/functions/_shared/payment-http.mjs';
const url='https://isolated.example.invalid/checkout';
const origin='https://staff-sandbox.example.invalid';
const invoiceId='00000000-0000-4000-8000-000000000801';
const checkoutId='00000000-0000-4000-8000-000000000802';
const userId='00000000-0000-4000-8000-000000000803';
const stripeUrl='https://checkout.stripe.com/c/pay/cs_test_fictional';
const source='membership-dues';
const expiresAt=1810000000;
const resetHeaders={'Content-Type':'application/json',Authorization:'Bearer fixture-token',Origin:origin};
function request(body={invoiceId},headers=resetHeaders,options={}){
 return new Request(url,{method:'POST',headers,body:JSON.stringify(body),...options});
}
function checkoutFixture(overrides={}){
 const calls=[];
 const args={browserOrigin:origin,
  resolveOfficer:async token=>{calls.push(['auth',token]);return {active:true,role:'treasurer',userId};},
  reserve:async input=>{calls.push(['reserve',input]);return {reservation:{success:true,invoice_id:invoiceId,checkout_id:checkoutId},createdAt:'2027-01-02T11:59:00Z'};},
  checkout:async (reservation,createdAt)=>{calls.push(['checkout',reservation,createdAt]);return {sessionId:'cs_test_fictional',source,expiresAt,url:stripeUrl};},
  storeBinding:async input=>{calls.push(['store',input]);return 'stored';},
  ...overrides,
 };
 return {calls,handler:makeSandboxCheckoutHandler(args)};
}
function webhookFixture(overrides={}){
 const calls=[];
 const observation={kind:'paid_candidate',source,livemode:false,eventId:'evt_fixture',paymentIntentId:'pi_fixture'};
 const args={source,
  findReservation:async()=>{throw Error('used by observer only');},
  observeWebhook:async input=>{calls.push(['observe',input]);return observation;},
  commitObservation:async input=>{calls.push(['commit',input]);return 'applied';},
  ...overrides,
 };
 return {calls,handler:makeSandboxWebhookHandler(args)};
}
function webhookRequest(raw='{"fixture":"unchanged"}', query=''){
 return new Request('https://isolated.example.invalid/webhook'+query,{method:'POST',
  headers:{'Content-Type':'application/json','Stripe-Signature':'verified-by-adapter-fixture-only'},body:raw});
}
test('authorized checkout reserves with the authenticated user and replies after durable session binding',async()=>{
 const {calls,handler}=checkoutFixture();
 const response=await handler(request());
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{checkoutUrl:stripeUrl,expiresAt});
 assert.deepEqual(calls.map(x=>x[0]),['auth','reserve','checkout','store']);
 assert.deepEqual(calls[1][1],{invoiceId,requestedBy:userId});
 assert.deepEqual(calls[3][1],{invoiceId,checkoutId,sessionId:'cs_test_fictional',source,expiresAt,livemode:false});
});
test('checkout is limited to the sandbox origin, POST, JSON and invoice ID',async()=>{
 const {calls,handler}=checkoutFixture();
 assert.equal((await handler(request({invoiceId,amount:5}))).status,400);
 assert.equal((await handler(request({invoiceId,account:'other'}))).status,400);
 assert.equal((await handler(request({invoiceId}, {...resetHeaders,Origin:'https://other.invalid'}))).status,403);
 assert.equal((await handler(request({invoiceId},{...resetHeaders,'Content-Type':'text/plain'}))).status,415);
 assert.equal((await handler(new Request(url))).status,405);
 assert.equal((await handler(request({invoiceId},{'Content-Type':'application/json'}))).status,401);
 assert.equal(calls.length,0);
 const preflight=await handler(new Request(url,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST'}}));
 assert.equal(preflight.status,204);
 assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
});
test('inactive and event staff users never reach reservation',async()=>{
 for(const officer of [null,{userId,role:'event_staff',active:true},{userId,role:'administrator',active:false}]){
  const {calls,handler}=checkoutFixture({resolveOfficer:async()=>officer});
  assert.equal((await handler(request())).status,officer?403:401);
  assert.deepEqual(calls,[]);
 }
});
test('checkout with failed or unconfirmed binding never exposes a Stripe URL',async()=>{
 for(const storeBinding of [async()=>null,async()=>{throw Error('fixture upstream detail');}]){
  const {handler}=checkoutFixture({storeBinding});
  const response=await handler(request());
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{error:'checkout_not_confirmed'});
 }
 const retry=checkoutFixture({storeBinding:async()=>'already_bound'});
 assert.equal((await retry.handler(request())).status,200);
});
test('webhook uses fixed account and unchanged UTF-8 body; success requires durable acknowledgment',async()=>{
 const raw=' { "fixture": "café" }\r\n';
 const {calls,handler}=webhookFixture();
 const answer=await handler(webhookRequest(raw,'?source=seminar-registration'));
 assert.equal(answer.status,200);
 assert.deepEqual(calls.map(c=>c[0]),['observe','commit']);
 assert.equal(calls[0][1].source,source);
 assert.equal(calls[0][1].rawBody,raw);
});
test('checkout and webhook bound streamed request bytes before invoking financial adapters',async()=>{
 const checkout=checkoutFixture();
 assert.equal((await checkout.handler(request({invoiceId:'é'.repeat(2200)}))).status,413);
 const tooLarge=new ReadableStream({start(controller){
  controller.enqueue(new Uint8Array(520000));
  controller.enqueue(new Uint8Array(520000));
  controller.enqueue(new Uint8Array(10000));
  controller.close();
 }});
 const webhook=webhookFixture();
 const response=await webhook.handler(new Request(url,{method:'POST',duplex:'half',body:tooLarge,
  headers:{'Content-Type':'application/json','Stripe-Signature':'fixture'}}));
 assert.equal(response.status,413);
 assert.deepEqual(checkout.calls,[]);
 assert.deepEqual(webhook.calls,[]);
});
test('verified payment retries receive success only if already posted or atomically applied',async()=>{
 for(const [result,code] of [['recorded',503],['retry',503],['applied',200],['duplicate',200]]){
  const d=webhookFixture({commitObservation:async()=>result});
  assert.equal((await d.handler(webhookRequest())).status,code);
 }
});
test('unsettled observations can be recorded, but unverified or unbound events do not commit',async()=>{
 for(const [error,status] of [['INVALID_WEBHOOK_SIGNATURE',400],['RESERVATION_NOT_FOUND',503]]){
  const {handler,calls}=webhookFixture({observeWebhook:async()=>{throw Object.assign(new Error('fixture detail'),{code:error});}});
  const response=await handler(webhookRequest());
  assert.equal(response.status,status);
  assert.doesNotMatch(await response.text(),/fixture detail/);
  assert.deepEqual(calls,[]);
 }
 const unpaid=webhookFixture({observeWebhook:async()=>({kind:'unsettled',source,livemode:false}),commitObservation:async()=>'recorded'});
 assert.equal((await unpaid.handler(webhookRequest())).status,200);
});
