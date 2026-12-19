// Server-only primitives. This file does not register an endpoint or write the ledger.
const DUES = 'membership-dues';
const TRAINING = 'seminar-registration';
const accountFor = new Map([['dues',DUES],['event',TRAINING],['sponsor',TRAINING]]);
const successEvents = new Set(['checkout.session.completed','checkout.session.async_payment_succeeded']);
const statusEvents = new Set(['checkout.session.async_payment_failed','checkout.session.expired']);
const validId = (value, prefix) => typeof value === 'string' && value.length <= 128 &&
  value.startsWith(prefix) && /^[a-zA-Z0-9_]+$/.test(value) && value.length > prefix.length;
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const secret = (value, prefix) => typeof value === 'string' && value.startsWith(prefix) &&
  value.length > prefix.length && !/\s/.test(value);

export class SandboxPaymentError extends Error {
  constructor(code) { super(code); this.name='SandboxPaymentError'; this.code=code; }
}
const fail = code => { throw new SandboxPaymentError(code); };

export function usdToMinor(value) {
  if (typeof value !== 'number' && typeof value !== 'string') fail('INVALID_AMOUNT');
  const match = /^(\d{1,8})(?:\.(\d{1,10}))?$/.exec(String(value));
  if (!match || /[1-9]/.test((match[2] ?? '').slice(2))) fail('INVALID_AMOUNT');
  const fractional = (match[2] ?? '').slice(0,2).padEnd(2,'0');
  const minor = Number(match[1]) * 100 + Number(fractional);
  if (minor < 50 || minor > 99_999_999) fail('CHECKOUT_AMOUNT_OUT_OF_RANGE');
  return minor;
}

function verifiedUrls(urls) {
  const parse = value => {
    let url;
    try { url = new URL(value); } catch { fail('INVALID_SANDBOX_RETURN_URL'); }
    const host = url.hostname;
    const live = 'federalfirefightersjointcouncil.org';
    if (url.protocol !== 'https:' || url.username || url.password ||
        url.port || host === live || host.endsWith('.'+live) ||
        host === 'github.io' || host.endsWith('.github.io')) fail('INVALID_SANDBOX_RETURN_URL');
    return url;
  };
  const success = parse(urls?.success), cancel = parse(urls?.cancel);
  if (success.origin !== cancel.origin || success.href === cancel.href) fail('INVALID_SANDBOX_RETURN_URL');
  return { success:success.href, cancel:cancel.href };
}

// Read trusted platform-supplied runtime bindings in a hosted Supabase Edge Function.
// No HTTP request headers, bodies, or query parameters are used as configuration.
export function sandboxPaymentSettings(get) {
  if (get('FFJC_PAYMENT_MODE')!=='sandbox') fail('SANDBOX_MODE_REQUIRED');
  const expectedProjectRef=get('FFJC_SANDBOX_PROJECT_REF');
  const deploymentId=get('DENO_DEPLOYMENT_ID');
  const match=typeof deploymentId==='string' && /^([a-z0-9]{20})_.+$/.exec(deploymentId);
  if (!match || match[1]!==expectedProjectRef) fail('SANDBOX_TARGET_MISMATCH');
  let target;
  try { target=new URL(get('SUPABASE_URL')); } catch { fail('SANDBOX_TARGET_MISMATCH'); }
  if (target.origin!=='https://'+expectedProjectRef+'.supabase.co'||
      target.username||target.password||target.pathname!=='/'||target.search||target.hash) fail('SANDBOX_TARGET_MISMATCH');
  return {
    expectedProjectRef,actualProjectRef:match[1],
    urls:{success:get('FFJC_SANDBOX_SUCCESS_URL'),cancel:get('FFJC_SANDBOX_CANCEL_URL')},
    accounts:{
      [DUES]:{id:get('FFJC_DUES_STRIPE_ACCOUNT_ID'),apiKey:get('FFJC_DUES_STRIPE_KEY'),webhookSecret:get('FFJC_DUES_WEBHOOK_SECRET')},
      [TRAINING]:{id:get('FFJC_TRAINING_STRIPE_ACCOUNT_ID'),apiKey:get('FFJC_TRAINING_STRIPE_KEY'),webhookSecret:get('FFJC_TRAINING_WEBHOOK_SECRET')},
    },
  };
}

// Callers provide trusted server configuration and a Stripe SDK client factory.
// actualProjectRef must come from the verified runtime, never a request field.
export function createSandboxPayments({ expectedProjectRef, actualProjectRef, accounts, urls, makeStripe, now=Date.now }) {
  if (typeof expectedProjectRef !== 'string' || !/^[a-z0-9]{20}$/.test(expectedProjectRef) ||
      actualProjectRef !== expectedProjectRef) fail('SANDBOX_TARGET_MISMATCH');
  const routes = [DUES,TRAINING];
  const configs = routes.map(key => accounts?.[key]);
  if (configs.some(a => !a || !validId(a.id,'acct_') ||
      !secret(a.apiKey,'rk_test_') ||
      !secret(a.webhookSecret,'whsec_'))) fail('INVALID_SANDBOX_STRIPE_CONFIG');
  if (['id','apiKey','webhookSecret'].some(key => configs[0][key]===configs[1][key])) fail('STRIPE_ACCOUNTS_NOT_SEPARATE');
  const returnUrls = verifiedUrls(urls);
  if (typeof makeStripe !== 'function') fail('STRIPE_SDK_REQUIRED');
  let byRoute;
  try {
    byRoute = new Map(routes.map((key,i) => [key,{
      id:configs[i].id, signingSecret:configs[i].webhookSecret, client:makeStripe(configs[i].apiKey)
    }]));
  } catch { fail('STRIPE_SDK_INITIALIZATION_FAILED'); }
  const verified = new Map();
  function getAccount(source) {
    const account = byRoute.get(source);
    if (!account) fail('UNKNOWN_STRIPE_SOURCE');
    return account;
  }
  async function attest(source) {
    const account = getAccount(source);
    if (!verified.has(source)) {
      const promise = (async () => {
        let remote;
        try { remote = await account.client.accounts.retrieve(); } catch { fail('STRIPE_ACCOUNT_UNVERIFIED'); }
        if (remote?.id !== account.id) fail('STRIPE_ACCOUNT_MISMATCH');
      })();
      verified.set(source,promise);
    }
    try { await verified.get(source); } catch (error) { verified.delete(source); throw error; }
    return account;
  }
  function normalize(r) {
    if (r?.success !== true || r.livemode !== false || !uuid(r.checkout_id) ||
        !uuid(r.invoice_id) || r.currency?.toLowerCase?.() !== 'usd') fail('INVALID_SANDBOX_RESERVATION');
    const source = accountFor.get(r.invoice_type);
    if (!source || source !== r.stripe_source_account || getAccount(source).id !== r.stripe_account_id) fail('RESERVATION_ROUTE_MISMATCH');
    if (r.stripe_checkout_session_id != null && !validId(r.stripe_checkout_session_id,'cs_test_')) fail('INVALID_TEST_SESSION');
    return {source, id:r.checkout_id, invoice:r.invoice_id, amount:usdToMinor(r.amount), sessionId:r.stripe_checkout_session_id};
  }
  function validateSession(session,r,expectedSessionId) {
    if (session?.object!=='checkout.session' || session.livemode!==false || session.mode!=='payment' ||
        !validId(session.id,'cs_test_') || expectedSessionId && session.id!==expectedSessionId ||
        session.client_reference_id!==r.id || session.metadata?.ffjc_checkout_id!==r.id ||
        session.metadata?.ffjc_invoice_id!==r.invoice || session.currency!=='usd' ||
        session.amount_total!==r.amount) fail('STRIPE_SESSION_MISMATCH');
  }
  function openCheckoutUrl(value) {
    let url;
    try { url = new URL(value); } catch { fail('STRIPE_CHECKOUT_URL_UNAVAILABLE'); }
    if (url.origin!=='https://checkout.stripe.com' || url.username || url.password) fail('STRIPE_CHECKOUT_URL_UNAVAILABLE');
    return url.href;
  }
  async function getSession(account, id) {
    try { return await account.client.checkout.sessions.retrieve(id); }
    catch { fail('STRIPE_SESSION_UNAVAILABLE'); }
  }
  async function checkout(r, reservationCreatedAt) {
    const n=normalize(r);
    const hasSession=n.sessionId!=null;
    if (!['creating','open','processing'].includes(r.session_status) ||
        (!hasSession && r.session_status!=='creating')) fail('CHECKOUT_NOT_OPENABLE');
    if (!hasSession) {
      const created = typeof reservationCreatedAt==='string'?Date.parse(reservationCreatedAt):NaN;
      const elapsed=now()-created;
      // Stripe API v1 may prune idempotency keys after 24 hours. Do not recreate an ambiguous old attempt.
      if (!Number.isFinite(elapsed) || elapsed < -60_000 || elapsed >= 23*60*60*1000) fail('STALE_RESERVATION_RECONCILE');
      if (typeof r.idempotency_key!=='string' || !/^[a-zA-Z0-9_:-]{1,255}$/.test(r.idempotency_key)) fail('INVALID_IDEMPOTENCY_KEY');
    }
    const account=await attest(n.source);
    let session;
    if (hasSession) session=await getSession(account,n.sessionId);
    else {
      const metadata={ffjc_checkout_id:n.id,ffjc_invoice_id:n.invoice};
      try {
        session=await account.client.checkout.sessions.create({
          mode:'payment',
          // Keep the first sandbox rehearsal on a known USD card path, independent of account defaults.
          allowed_payment_method_types:['card'],adaptive_pricing:{enabled:false},
          line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:n.amount,product_data:{name:'FFJC sandbox invoice payment'}}}],
          success_url:returnUrls.success,cancel_url:returnUrls.cancel,client_reference_id:n.id,
          metadata, payment_intent_data:{metadata},
        },{idempotencyKey:r.idempotency_key});
      } catch { fail('STRIPE_CREATE_UNCONFIRMED'); }
    }
    validateSession(session,n,n.sessionId);
    if (session.status!=='open'||session.payment_status!=='unpaid') fail('CHECKOUT_NOT_OPENABLE');
    if (!Number.isSafeInteger(session.expires_at)||session.expires_at<=Math.floor(now()/1000)) fail('CHECKOUT_NOT_OPENABLE');
    // Persist this binding transactionally, then return its URL to the authorized caller.
    return {sessionId:session.id,url:openCheckoutUrl(session.url),expiresAt:session.expires_at,source:n.source};
  }
  async function observeWebhook({source, rawBody, signature, findReservation}) {
    const account=getAccount(source);
    if (typeof rawBody!=='string'||typeof signature!=='string'|| !signature ||
        new TextEncoder().encode(rawBody).length>1_048_576) fail('INVALID_WEBHOOK_REQUEST');
    let event;
    try { event=await account.client.webhooks.constructEventAsync(rawBody,signature,account.signingSecret); }
    catch { fail('INVALID_WEBHOOK_SIGNATURE'); }
    if (event?.livemode!==false||!validId(event.id,'evt_')||(event.account!=null&&event.account!==account.id)) fail('WEBHOOK_ACCOUNT_OR_MODE_MISMATCH');
    if (!successEvents.has(event.type)&&!statusEvents.has(event.type)) return {kind:'ignored'};
    const id=event.data?.object?.id;
    if (event.data?.object?.object!=='checkout.session'||event.data.object.livemode!==false||!validId(id,'cs_test_')) fail('INVALID_TEST_SESSION');
    let row;
    try { row=await findReservation({source,accountId:account.id,sessionId:id,livemode:false}); }
    catch { fail('RESERVATION_LOOKUP_FAILED'); }
    if (!row) fail('RESERVATION_NOT_FOUND');
    const n=normalize({...row,success:true});
    if (n.source!==source||n.sessionId!==id) fail('RESERVATION_ROUTE_MISMATCH');
    await attest(source);
    const session=await getSession(account,id);
    validateSession(session,n,id);
    const common={eventId:event.id,source,accountId:account.id,livemode:false,sessionId:id,checkoutId:n.id,invoiceId:n.invoice};
    if (session.status==='complete'&&session.payment_status==='paid') {
      if (!successEvents.has(event.type)) return {kind:'ignored_stale'};
      if (!validId(session.payment_intent,'pi_')) fail('STRIPE_PAYMENT_INTENT_MISSING');
      return {...common,kind:'paid_candidate',paymentIntentId:session.payment_intent,amountMinor:n.amount,currency:'usd'};
    }
    if (session.payment_status==='unpaid'&&session.status==='expired') return {...common,kind:'expired'};
    if (session.payment_status==='unpaid'&&session.status==='complete'&&event.type==='checkout.session.async_payment_failed') return {...common,kind:'failed'};
    return {...common,kind:'unsettled'};
  }
  return Object.freeze({checkout,observeWebhook,verifyAccounts:()=>Promise.all(routes.map(attest)).then(()=>undefined)});
}
