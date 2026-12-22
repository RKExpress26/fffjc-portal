import assert from 'node:assert/strict';
import { test } from 'node:test';
import Stripe from 'stripe';
import { createSandboxPayments, sandboxPaymentSettings, usdToMinor } from '../supabase/functions/_shared/payment-sandbox.mjs';

const dues='membership-dues',training='seminar-registration';
const project='syntheticprojectrefs';
const validAt=Date.parse('2027-01-02T12:00:00Z');
const fresh='2027-01-02T11:59:00Z';
const checkoutId='00000000-0000-4000-8000-000000000701';
const invoiceId='00000000-0000-4000-8000-000000000702';
const fakeSessionId='cs_test_syntheticfixture';
const accounts={
  [dues]:{id:'acct_fixtureDues',apiKey:'rk_test_fixtureDues',webhookSecret:'whsec_fixtureDues'},
  [training]:{id:'acct_fixtureTraining',apiKey:'rk_test_fixtureTraining',webhookSecret:'whsec_fixtureTraining'},
};
const sdk=new Stripe('fixture-only-no-remote-requests');
const output={
  object:'checkout.session',id:fakeSessionId,livemode:false,mode:'payment',status:'open',payment_status:'unpaid',
  amount_total:3210,currency:'usd',client_reference_id:checkoutId,expires_at:Math.floor(validAt/1000)+3600,
  metadata:{ffjc_checkout_id:checkoutId,ffjc_invoice_id:invoiceId},
  url:'https://checkout.stripe.com/c/pay/cs_test_fixture',
};
function reserve(type='dues',edits={}){
 const source=type==='dues'?dues:training;
 return {success:true,checkout_id:checkoutId,invoice_id:invoiceId,invoice_type:type,stripe_source_account:source,
  stripe_account_id:accounts[source].id,livemode:false,amount:'32.10',currency:'USD',session_status:'creating',
  idempotency_key:'fixture-reservation-001',stripe_checkout_session_id:null,...edits};
}
function fixture(overrides={},options={}){
 const calls=[];
 const config={expectedProjectRef:project,actualProjectRef:project,accounts,
  urls:{success:'https://pay-sandbox.example.invalid/success',cancel:'https://pay-sandbox.example.invalid/cancel'},
  now:()=>validAt,
  makeStripe(key){
   const source=Object.keys(accounts).find(s=>accounts[s].apiKey===key);
   return {
    accounts:{retrieve:async()=>{calls.push(['account',source]);return {id:options.attested??accounts[source].id};}},
    checkout:{sessions:{
     create:async(params,opts)=>{calls.push(['create',source,params,opts]);return {...output,...options.session};},
     retrieve:async id=>{calls.push(['retrieve',source,id]);return {...output,...options.session};},
    }},
    webhooks:sdk.webhooks,
   };
  },
  ...overrides};
 return {config,calls};
}
const expectCode=(code)=>error=>error?.code===code;
function signed(type='checkout.session.completed', edits={}, source=dues){
 const rawBody=JSON.stringify({id:'evt_fixture',type,livemode:false,
  data:{object:{id:fakeSessionId,object:'checkout.session',livemode:false}},...edits});
 return {source,rawBody,signature:sdk.webhooks.generateTestHeaderString({payload:rawBody,secret:accounts[source].webhookSecret})};
}
const recorded=()=>reserve('dues',{session_status:'open',stripe_checkout_session_id:fakeSessionId});
test('USD amounts convert from a decimal without rounding fractional cents',()=>{
 for(const [value,minor] of [['0.50',50],[32.10,3210],['32.1000',3210],['999999.99',99999999]])assert.equal(usdToMinor(value),minor);
 for(const x of [null,{},'32.101','Infinity','1e5','-1'])assert.throws(()=>usdToMinor(x),expectCode('INVALID_AMOUNT'));
 for(const x of [0,'0.49','1000000.00'])assert.throws(()=>usdToMinor(x),expectCode('CHECKOUT_AMOUNT_OUT_OF_RANGE'));
});
test('the factory fails closed for non-sandbox configs and shared accounts',()=>{
 const {config}=fixture();
 assert.throws(()=>createSandboxPayments({...config,actualProjectRef:'other-project'}),expectCode('SANDBOX_TARGET_MISMATCH'));
 assert.throws(()=>createSandboxPayments({...config,accounts:{[dues]:accounts[dues],[training]:accounts[dues]}}),expectCode('STRIPE_ACCOUNTS_NOT_SEPARATE'));
 assert.throws(()=>createSandboxPayments({...config,accounts:{...accounts,[dues]:{...accounts[dues],apiKey:'rk_live_fixture'}}}),expectCode('INVALID_SANDBOX_STRIPE_CONFIG'));
 assert.throws(()=>createSandboxPayments({...config,urls:{...config.urls,success:'https://federalfirefightersjointcouncil.org/'}}),expectCode('INVALID_SANDBOX_RETURN_URL'));
});
test('routes all three invoice kinds using verified account and fixed server reservation',async()=>{
 for(const [type,source] of [['dues',dues],['event',training],['sponsor',training]]){
  const {config,calls}=fixture();const boundary=createSandboxPayments(config);
  const session=await boundary.checkout(reserve(type),fresh);
  assert.equal(session.source,source);
  const [method,used,params,opts]=calls[1];
  assert.equal(method,'create');assert.equal(used,source);assert.equal(calls[0][0],'account');
  assert.equal(params.line_items[0].price_data.unit_amount,3210);
  assert.equal(params.line_items[0].price_data.currency,'usd');
  assert.deepEqual(params.allowed_payment_method_types,['card']);
  assert.deepEqual(params.adaptive_pricing,{enabled:false});
  assert.deepEqual(params.metadata,{ffjc_checkout_id:checkoutId,ffjc_invoice_id:invoiceId});
  assert.equal(opts.idempotencyKey,'fixture-reservation-001');
 }
});
test('does not create for unverified accounts or invalid/stale reservations',async()=>{
 const {config,calls}=fixture({}, {attested:accounts[training].id});
 const boundary=createSandboxPayments(config);
 await assert.rejects(boundary.checkout(reserve(),fresh),expectCode('STRIPE_ACCOUNT_MISMATCH'));
 await assert.rejects(boundary.checkout(reserve('dues',{stripe_source_account:training}),fresh),expectCode('RESERVATION_ROUTE_MISMATCH'));
 await assert.rejects(boundary.checkout(reserve('dues',{livemode:true}),fresh),expectCode('INVALID_SANDBOX_RESERVATION'));
 await assert.rejects(boundary.checkout(reserve(),'2027-01-01T08:00:00Z'),expectCode('STALE_RESERVATION_RECONCILE'));
 await assert.rejects(boundary.checkout(reserve('dues',{session_status:'processing'}),fresh),expectCode('CHECKOUT_NOT_OPENABLE'));
 assert.deepEqual(calls,[['account',dues]]);
});
test('retry reuses the reservation idempotency key; recorded sessions are read, never created again',async()=>{
 const {config,calls}=fixture();const boundary=createSandboxPayments(config);
 await boundary.checkout(reserve(),fresh);
 await boundary.checkout(reserve(),fresh);
 await boundary.checkout(recorded());
 assert.deepEqual(calls.map(c=>c[0]),['account','create','create','retrieve']);
 assert.equal(calls[1][3].idempotencyKey,calls[2][3].idempotencyKey);
 assert.deepEqual(calls[1][2],calls[2][2]);
});
test('wrong session amount or non-Stripe URL cannot be returned to a caller',async()=>{
 const amount=fixture({}, {session:{amount_total:999}});
 await assert.rejects(createSandboxPayments(amount.config).checkout(reserve(),fresh),expectCode('STRIPE_SESSION_MISMATCH'));
 const url=fixture({}, {session:{url:'https://example.invalid/checkout'}});
 await assert.rejects(createSandboxPayments(url.config).checkout(reserve(),fresh),expectCode('STRIPE_CHECKOUT_URL_UNAVAILABLE'));
});
test('uses official Stripe SDK signature verification without network',async()=>{
 const paid=fixture({}, {session:{status:'complete',payment_status:'paid',payment_intent:'pi_fixture'}});
 const boundary=createSandboxPayments(paid.config);
 let lookups=0;
 const findReservation=async q=>{
  lookups++;
  assert.deepEqual(q,{source:dues,accountId:accounts[dues].id,sessionId:fakeSessionId,livemode:false});
  return recorded();
 };
 const event=signed();
 const valid=await boundary.observeWebhook({...event,findReservation});
 assert.equal(valid.kind,'paid_candidate');
 assert.equal(valid.amountMinor,3210);
 assert.equal(valid.paymentIntentId,'pi_fixture');
 await assert.rejects(boundary.observeWebhook({...event,source:training,findReservation}),expectCode('INVALID_WEBHOOK_SIGNATURE'));
 await assert.rejects(boundary.observeWebhook({...event,rawBody:event.rawBody+'\n',findReservation}),expectCode('INVALID_WEBHOOK_SIGNATURE'));
 await assert.rejects(boundary.observeWebhook({...signed(undefined,{livemode:true}),findReservation}),expectCode('WEBHOOK_ACCOUNT_OR_MODE_MISMATCH'));
 assert.equal(lookups,1);
});
test('canceled redirect, unpaid, failed and expired states never establish paid settlement',async()=>{
 for(const [event,session,kind] of [
  ['checkout.session.completed',{status:'open'},'unsettled'],
  ['checkout.session.completed',{status:'complete'},'unsettled'],
  ['checkout.session.async_payment_failed',{status:'complete'},'failed'],
  ['checkout.session.expired',{status:'expired'},'expired'],
  ['checkout.session.expired',{status:'complete',payment_status:'paid',payment_intent:'pi_fixture'},'ignored_stale'],
 ]){
  const {config}=fixture({}, {session});const api=createSandboxPayments(config);
  assert.equal((await api.observeWebhook({...signed(event),findReservation:async()=>recorded()})).kind,kind);
 }
});
test('verified relevant events without an existing local reservation are not payment candidates',async()=>{
 const {config,calls}=fixture();const api=createSandboxPayments(config);
 await assert.rejects(api.observeWebhook({...signed(),findReservation:async()=>null}),expectCode('RESERVATION_NOT_FOUND'));
 assert.deepEqual(await api.observeWebhook({...signed('other.event'),findReservation:()=>assert.fail()}),{kind:'ignored'});
 assert.deepEqual(calls,[]);
});

test('hosted settings require the allowlisted Supabase deployment and URL',()=>{
 const env={FFJC_PAYMENT_MODE:'sandbox',FFJC_SANDBOX_PROJECT_REF:project,DENO_DEPLOYMENT_ID:project+'_fixture_1',SUPABASE_URL:'https://'+project+'.supabase.co'};
 const get=key=>env[key];
 assert.equal(sandboxPaymentSettings(get).actualProjectRef,project);
 env.SUPABASE_URL='https://another.invalid';
 assert.throws(()=>sandboxPaymentSettings(get),expectCode('SANDBOX_TARGET_MISMATCH'));
 env.SUPABASE_URL='https://'+project+'.supabase.co';
 env.DENO_DEPLOYMENT_ID='differentprojectrefs_fixture_1';
 assert.throws(()=>sandboxPaymentSettings(get),expectCode('SANDBOX_TARGET_MISMATCH'));
 env.FFJC_PAYMENT_MODE='live';
 assert.throws(()=>sandboxPaymentSettings(get),expectCode('SANDBOX_MODE_REQUIRED'));
});
test('overlapping fixture requests use one account attestation and the same Stripe idempotency key',async()=>{
 const {config,calls}=fixture();const api=createSandboxPayments(config);
 await Promise.all([api.checkout(reserve(),fresh),api.checkout(reserve(),fresh)]);
 assert.deepEqual(calls.map(c=>c[0]),['account','create','create']);
 assert.deepEqual(calls[1][3],calls[2][3]);
});
