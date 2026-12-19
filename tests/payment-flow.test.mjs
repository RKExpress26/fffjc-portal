import assert from 'node:assert/strict';
import { test } from 'node:test';
import Stripe from 'stripe';
import { createSandboxPayments } from '../supabase/functions/_shared/payment-sandbox.mjs';
import { makeSandboxCheckoutHandler, makeSandboxWebhookHandler } from '../supabase/functions/_shared/payment-http.mjs';

const dues='membership-dues',training='seminar-registration';
const accounts={
 [dues]:{id:'acct_simulatedDues',apiKey:'rk_test_simulatedDues',webhookSecret:'whsec_simulatedDues'},
 [training]:{id:'acct_simulatedTraining',apiKey:'rk_test_simulatedTraining',webhookSecret:'whsec_simulatedTraining'},
};
const makeId=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const now=new Date('2027-01-02T12:00:00Z');
const sdk=new Stripe('offline-fixture-only');
const origin='https://staff-fixture.example.invalid';
const project='syntheticprojectrefs';
function makeScenario(type,source,number,{bindingUnconfirmed=false,settlementUnconfirmed=false}={}){
 const invoiceId=makeId(number*10), checkoutId=makeId(number*10+1);
 const reservation={
  success:true,livemode:false,currency:'USD',amount:'173.21',invoice_id:invoiceId,checkout_id:checkoutId,
  invoice_type:type,stripe_source_account:source,stripe_account_id:accounts[source].id,
  stripe_checkout_session_id:null,session_status:'creating',idempotency_key:'fixture-checkout-'+number,
 };
 const calls=[],sessions=new Map(),payments=new Map(),eventIds=new Set(),nonPaid=[];
 const paymentsApi=createSandboxPayments({
  actualProjectRef:project,expectedProjectRef:project,accounts,now:()=>now.valueOf(),
  urls:{success:origin+'/success',cancel:origin+'/cancel'},
  makeStripe(key){
    const route=Object.keys(accounts).find(s=>accounts[s].apiKey===key);
    return {
     accounts:{retrieve:async()=>({id:accounts[route].id})},
     webhooks:sdk.webhooks,
     checkout:{sessions:{
      create:async(params,options)=>{
       calls.push({route,options});
       const sessionId='cs_test_fixture'+number;
       const key=route+':'+sessionId;
       if(sessions.has(key))return sessions.get(key); // Synthetic Stripe idempotent response.
       const session={
        object:'checkout.session',id:sessionId,livemode:false,mode:params.mode,status:'open',payment_status:'unpaid',
        expires_at:Math.floor(now.valueOf()/1000)+3600,url:'https://checkout.stripe.com/c/pay/'+sessionId,
        currency:params.line_items[0].price_data.currency,amount_total:params.line_items[0].price_data.unit_amount,
        client_reference_id:params.client_reference_id,metadata:params.metadata,payment_intent:null,
       };
       sessions.set(route+':'+sessionId,session);
       return session;
      },
      retrieve:async id=>sessions.get(route+':'+id),
     }},
    };
  },
 });
 const checkout=makeSandboxCheckoutHandler({
   browserOrigin:origin,resolveOfficer:async token=>token==='synthetic-staff'?{userId:makeId(1),role:'administrator',active:true}:null,
   reserve:async input=>{
    assert.equal(input.invoiceId,invoiceId);assert.equal(input.requestedBy,makeId(1));
    return {reservation:{...reservation},createdAt:now.toISOString()};
   },
   checkout:paymentsApi.checkout,
   storeBinding:async binding=>{
     assert.equal(binding.livemode,false);assert.equal(binding.source,source);assert.equal(binding.checkoutId,checkoutId);
     if(bindingUnconfirmed){bindingUnconfirmed=false;return 'unknown';}
     reservation.stripe_checkout_session_id=binding.sessionId;
     reservation.session_status='open';
     return 'stored';
   },
 });
 const webhook=makeSandboxWebhookHandler({
   source,observeWebhook:paymentsApi.observeWebhook,
   findReservation:async criteria=>{
    assert.equal(criteria.livemode,false);assert.equal(criteria.accountId,accounts[source].id);assert.equal(criteria.source,source);
    return criteria.sessionId===reservation.stripe_checkout_session_id?reservation:null;
   },
   // In-memory behavioral stand-in only; not a database concurrency or durability test.
   commitObservation:async observation=>{
    if(settlementUnconfirmed){settlementUnconfirmed=false;return 'unconfirmed';}
    if(observation.kind!=='paid_candidate'){nonPaid.push(observation.kind);return 'recorded';}
    const eventKey=[observation.accountId,observation.livemode,observation.eventId].join(':');
    const paymentKey=[observation.accountId,observation.livemode,observation.paymentIntentId].join(':');
    if(eventIds.has(eventKey)||payments.has(paymentKey)){eventIds.add(eventKey);return 'duplicate';}
    eventIds.add(eventKey);payments.set(paymentKey,{amount:observation.amountMinor,invoice:observation.invoiceId});
    return 'applied';
   },
 });
 return {checkout,webhook,reservation,calls,sessions,payments,eventIds,invoiceId,nonPaid};
}

for(const [type,source,number] of [['dues',dues,1],['event',training,2],['sponsor',training,3]]){
 test('offline checkout-to-webhook round trip for '+type,async()=>{
  const fixture=makeScenario(type,source,number);
  const response=await fixture.checkout(new Request(origin+'/checkout',{method:'POST',headers:{
   Origin:origin,Authorization:'Bearer synthetic-staff','Content-Type':'application/json',
  },body:JSON.stringify({invoiceId:fixture.invoiceId})}));
  assert.equal(response.status,200);
  const {checkoutUrl}=await response.json();
  assert.match(checkoutUrl,/^https:\/\/checkout\.stripe\.com\//);
  assert.deepEqual(fixture.calls,[{route:source,options:{idempotencyKey:'fixture-checkout-'+number}}]);
  assert.equal(fixture.payments.size,0);
  const sessionId=fixture.reservation.stripe_checkout_session_id;
  const session=fixture.sessions.get(source+':'+sessionId);
  session.status='complete';session.payment_status='paid';session.payment_intent='pi_fixture'+number;
  async function deliver(id,type){
   const payload=JSON.stringify({id,type,livemode:false,data:{object:{id:sessionId,object:'checkout.session',livemode:false}}});
   return fixture.webhook(new Request(origin+'/webhook',{method:'POST',headers:{
    'Content-Type':'application/json',
    'Stripe-Signature':sdk.webhooks.generateTestHeaderString({payload,secret:accounts[source].webhookSecret}),
   },body:payload}));
  }
  assert.equal((await deliver('evt_fixture_first','checkout.session.completed')).status,200);
  assert.equal((await deliver('evt_fixture_first','checkout.session.completed')).status,200);
  assert.equal((await deliver('evt_fixture_other','checkout.session.async_payment_succeeded')).status,200);
  assert.equal(fixture.eventIds.size,2);
  assert.deepEqual([...fixture.payments.values()],[{amount:17321,invoice:fixture.invoiceId}]);
 });
}

function requestCheckout(fixture){
 return fixture.checkout(new Request(origin+'/checkout',{method:'POST',headers:{
  Origin:origin,Authorization:'Bearer synthetic-staff','Content-Type':'application/json',
 },body:JSON.stringify({invoiceId:fixture.invoiceId})}));
}
function delivery(fixture,source,session,id,type){
 const payload=JSON.stringify({id,type,livemode:false,data:{object:{id:session.id,object:'checkout.session',livemode:false}}});
 return fixture.webhook(new Request(origin+'/webhook',{method:'POST',headers:{
  'Content-Type':'application/json',
  'Stripe-Signature':sdk.webhooks.generateTestHeaderString({payload,secret:accounts[source].webhookSecret}),
 },body:payload}));
}

test('unconfirmed binding withholds URL; early webhook and settlement both recover on retry',async()=>{
 const f=makeScenario('dues',dues,4,{bindingUnconfirmed:true,settlementUnconfirmed:true});
 const first=await requestCheckout(f);
 assert.equal(first.status,503);
 assert.deepEqual(await first.json(),{error:'checkout_not_confirmed'});
 assert.equal(f.reservation.stripe_checkout_session_id,null);
 const session=[...f.sessions.values()][0];
 const send=()=>delivery(f,dues,session,'evt_fixture_recovery','checkout.session.completed');
 assert.equal((await send()).status,503); // No durable reservation match yet.
 assert.equal(f.eventIds.size,0);
 assert.equal((await requestCheckout(f)).status,200);
 assert.equal(f.sessions.size,1);
 assert.deepEqual(f.calls.map(x=>x.options.idempotencyKey),['fixture-checkout-4','fixture-checkout-4']);
 assert.equal(f.reservation.stripe_checkout_session_id,session.id);
 session.status='complete';session.payment_status='paid';session.payment_intent='pi_fixtureRecovery';
 assert.equal((await send()).status,503); // Persistence still unconfirmed, not acknowledged.
 assert.equal(f.payments.size,0);
 assert.equal((await send()).status,200);
 assert.equal((await send()).status,200);
 assert.deepEqual([...f.payments.values()],[{amount:17321,invoice:f.invoiceId}]);
});

test('unpaid observations do not post; an out-of-order failure does not unwind payment',async()=>{
 const f=makeScenario('event',training,5);
 assert.equal((await requestCheckout(f)).status,200);
 const session=[...f.sessions.values()][0];
 const send=(id,type)=>delivery(f,training,session,id,type);
 session.status='complete';
 assert.equal((await send('evt_fixture_unpaid','checkout.session.completed')).status,200);
 assert.equal((await send('evt_fixture_failed','checkout.session.async_payment_failed')).status,200);
 assert.deepEqual(f.nonPaid,['unsettled','failed']);
 assert.equal(f.payments.size,0);
 session.payment_status='paid';session.payment_intent='pi_fixtureLate';
 assert.equal((await send('evt_fixture_paid','checkout.session.async_payment_succeeded')).status,200);
 assert.equal((await send('evt_fixture_failed','checkout.session.async_payment_failed')).status,200);
 assert.deepEqual(f.nonPaid,['unsettled','failed']);
 assert.equal(f.payments.size,1);
});

test('genuine expiration is recorded without posting any payment',async()=>{
 const f=makeScenario('sponsor',training,6);
 assert.equal((await requestCheckout(f)).status,200);
 const session=[...f.sessions.values()][0];
 session.status='expired';
 assert.equal((await delivery(f,training,session,'evt_fixture_expired','checkout.session.expired')).status,200);
 assert.deepEqual(f.nonPaid,['expired']);
 assert.equal(f.payments.size,0);
});
