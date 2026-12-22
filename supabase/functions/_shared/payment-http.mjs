// Server-only handlers. No routes or persistence are registered by this module.
const webhookRoutes=new Set(['membership-dues','seminar-registration']);
const officerRoles=new Set(['administrator','treasurer']);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const jsonType=request=>request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json';
const validMethods='POST, OPTIONS';

class BodyError extends Error {
  constructor(status){super('Request body rejected');this.status=status;}
}
async function boundedRawBody(request, limit){
  const length=request.headers.get('content-length');
  if(length!==null && (!/^\d+$/.test(length)||Number(length)>limit)) throw new BodyError(413);
  if(!request.body) throw new BodyError(400);
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  let size=0,text='';
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit){void reader.cancel().catch(()=>{});throw new BodyError(413);}
      text+=decoder.decode(value,{stream:true});
    }
    return text+decoder.decode();
  }catch(error){
    if(error instanceof BodyError)throw error;
    void reader.cancel().catch(()=>{});
    throw new BodyError(400);
  }finally{reader.releaseLock();}
}
function reply(status,data={},extra={}){
  return new Response(status===204?null:JSON.stringify(data),{
    status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra},
  });
}
function configuredOrigin(value){
  let url;
  try{url=new URL(value);}catch{throw new TypeError('A sandbox browser origin is required');}
  const live='federalfirefightersjointcouncil.org';
  if(value!==url.origin||url.protocol!=='https:'||url.port||url.hostname===live||
     url.hostname.endsWith('.'+live)||url.hostname==='github.io'||url.hostname.endsWith('.github.io')){
    throw new TypeError('A sandbox browser origin is required');
  }
  return url.origin;
}
function requireFunctions(...adapters){
  if(adapters.some(adapter=>typeof adapter!=='function'))throw new TypeError('Explicit server adapters are required');
}

export function makeSandboxCheckoutHandler({browserOrigin,resolveOfficer,reserve,checkout,storeBinding}){
  const allowed=configuredOrigin(browserOrigin);
  requireFunctions(resolveOfficer,reserve,checkout,storeBinding);
  return async request=>{
    const origin=request.headers.get('origin');
    const cors=origin===allowed?{'Access-Control-Allow-Origin':allowed,Vary:'Origin'}:{Vary:'Origin'};
    const result=(status,body,headers={})=>reply(status,body,{...cors,...headers});
    if(origin!==null&&origin!==allowed)return result(403,{error:'origin_not_allowed'});
    if(request.method==='OPTIONS'){
      if(origin!==allowed||request.headers.get('access-control-request-method')!=='POST'){
        return result(400,{error:'preflight_invalid'});
      }
      return result(204,{},{
        'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type',
      });
    }
    if(request.method!=='POST')return result(405,{error:'method_not_allowed'},{Allow:validMethods});
    if(!jsonType(request))return result(415,{error:'json_required'});
    const rawAuth=request.headers.get('authorization')??'';
    const token=rawAuth.length<=8192?/^Bearer ([^\s,]+)$/i.exec(rawAuth)?.[1]:null;
    if(!token)return result(401,{error:'sign_in_required'});
    let body;
    try{body=JSON.parse(await boundedRawBody(request,4096));}
    catch(error){return result(error instanceof BodyError?error.status:400,{error:'invalid_request'});}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||
       !Object.hasOwn(body,'invoiceId')||!uuid(body.invoiceId)){
      return result(400,{error:'invalid_request'});
    }
    const invoiceId=body.invoiceId.toLowerCase();
    try{
      // Always resolve verified auth identity and active role from the server. Never decode client claims as authority.
      const officer=await resolveOfficer(token);
      if(!officer)return result(401,{error:'sign_in_required'});
      if(officer.active!==true||!uuid(officer.userId)||!officerRoles.has(officer.role)){
        return result(403,{error:'officer_access_required'});
      }
      const reserved=await reserve({invoiceId,requestedBy:officer.userId});
      if(reserved?.reservation?.success!==true)return result(409,{error:'invoice_not_available_for_checkout'});
      const row=reserved.reservation;
      if(row.invoice_id!==invoiceId||!uuid(row.checkout_id))return result(503,{error:'checkout_not_confirmed'});
      const session=await checkout(row,reserved.createdAt);
      const binding=await storeBinding({
        invoiceId, checkoutId:row.checkout_id, sessionId:session.sessionId, expiresAt:session.expiresAt,
        source:session.source, livemode:false,
      });
      // "already_bound" means the existing durable binding matches this same account/test session, not any session.
      if(binding!=='stored'&&binding!=='already_bound')return result(503,{error:'checkout_not_confirmed'});
      return result(200,{checkoutUrl:session.url,expiresAt:session.expiresAt});
    }catch{
      return result(503,{error:'checkout_not_confirmed'});
    }
  };
}

export function makeSandboxWebhookHandler({source,observeWebhook,findReservation,commitObservation}){
  if(!webhookRoutes.has(source))throw new TypeError('A fixed sandbox Stripe source is required');
  requireFunctions(observeWebhook,findReservation,commitObservation);
  return async request=>{
    if(request.method!=='POST')return reply(405,{error:'method_not_allowed'},{Allow:'POST'});
    if(!jsonType(request))return reply(415,{error:'json_required'});
    const signature=request.headers.get('stripe-signature');
    if(!signature||signature.length>8192)return reply(400,{error:'event_not_verified'});
    let rawBody;
    try{rawBody=await boundedRawBody(request,1_048_576);}
    catch(error){return reply(error instanceof BodyError?error.status:400,{error:'invalid_request'});}
    try{
      const observation=await observeWebhook({source,rawBody,signature,findReservation});
      if(observation?.kind==='ignored'||observation?.kind==='ignored_stale')return reply(200,{received:true});
      if(!observation||observation.source!==source||observation.livemode!==false||
         !['paid_candidate','failed','expired','unsettled'].includes(observation.kind)){
        return reply(503,{error:'event_not_committed'});
      }
      const outcome=await commitObservation(observation);
      const confirmed=observation.kind==='paid_candidate'?
        outcome==='applied'||outcome==='duplicate':
        outcome==='recorded'||outcome==='duplicate';
      return confirmed?reply(200,{received:true}):reply(503,{error:'event_not_committed'});
    }catch(error){
      if(['INVALID_WEBHOOK_REQUEST','INVALID_WEBHOOK_SIGNATURE','WEBHOOK_ACCOUNT_OR_MODE_MISMATCH'].includes(error?.code)){
        return reply(400,{error:'event_not_verified'});
      }
      // Stripe can retry relevant events whose local binding or durable ledger result is not yet available.
      return reply(503,{error:'event_not_committed'});
    }
  };
}
