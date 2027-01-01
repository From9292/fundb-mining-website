import { executeFundBWithdrawal, reconcileFundBWithdrawal, auditOriginalFundBWithdrawal, FundBWithdrawalReplayGuard } from "./fundb-withdrawal-worker-runtime.mjs";
export { FundBWithdrawalReplayGuard };
const ALLOWED_ORIGIN="https://fundb-secure-mining-staging.fundb-mining-website.pages.dev";const isAllowedOrigin=o=>o===ALLOWED_ORIGIN||o==="https://fundb-withdrawal-completion.fundb-mining-website.pages.dev";const APPWRITE_ENDPOINT="https://nyc.cloud.appwrite.io/v1",APPWRITE_PROJECT_ID="6aedc1580001af2161b0";let windowStart=0,requestCount=0;
function cors(o){return isAllowedOrigin(o)?{"Access-Control-Allow-Origin":o,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization","Vary":"Origin"}:{}}
function json(d,s=200,h={}){return new Response(JSON.stringify(d),{status:s,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, max-age=0","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",...h}})}
function b64u(b){let s="";for(const x of b)s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
function hb(h){if(!/^[0-9a-f]+$/i.test(h)||h.length%2)throw Error();return Uint8Array.from(h.match(/../g),x=>parseInt(x,16))}
function hx(b){return Array.from(b,x=>x.toString(16).padStart(2,"0")).join("")}
function di(b){let i=0;while(i<b.length-1&&b[i]===0)i++;let v=b.slice(i);if(v[0]&128){let t=new Uint8Array(v.length+1);t.set(v,1);v=t}let o=new Uint8Array(v.length+2);o[0]=2;o[1]=v.length;o.set(v,2);return o}
function der(b){if(b.length!==64)throw Error();let r=di(b.slice(0,32)),s=di(b.slice(32)),o=new Uint8Array(2+r.length+s.length);o[0]=48;o[1]=r.length+s.length;o.set(r,2);o.set(s,2+r.length);return o}
const P=0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn,A=P-3n,B=0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const mod=x=>((x%P)+P)%P;function pow(a,n){let r=1n;a=mod(a);while(n){if(n&1n)r=mod(r*a);a=mod(a*a);n>>=1n}return r}
function xyFromPub(h){if(!/^0[23][0-9a-f]{64}$/i.test(h))throw Error();let x=BigInt("0x"+h.slice(2)),y2=mod(x*x*x+A*x+B),y=pow(y2,(P+1n)/4n);if(mod(y*y)!==y2)throw Error();if(Number(y&1n)!==parseInt(h[1],16)%2)y=P-y;const pad=n=>n.toString(16).padStart(64,"0");return{x:pad(x),y:pad(y)}}
async function signer(env){let pub=String(env.TURNKEY_API_PUBLIC_KEY||"").trim().toLowerCase(),secret=String(env.TURNKEY_API_PRIVATE_KEY_SECURE||"").trim();if(!pub||!secret)throw Error();if(secret.includes("BEGIN PRIVATE KEY")){let raw=atob(secret.replace(/-----[^-]+-----/g,"").replace(/\s/g,""));return{key:await crypto.subtle.importKey("pkcs8",Uint8Array.from(raw,c=>c.charCodeAt(0)),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]),pub}}let d=secret.replace(/^0x/,"").replace(/\s/g,"");if(!/^[0-9a-f]{64}$/i.test(d))throw Error();let xy=xyFromPub(pub),key=await crypto.subtle.importKey("jwk",{kty:"EC",crv:"P-256",d:b64u(hb(d)),x:b64u(hb(xy.x)),y:b64u(hb(xy.y)),ext:true,key_ops:["sign"]},{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);return{key,pub}}
async function stamp(body,env){let {key,pub}=await signer(env),sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode(body));return b64u(new TextEncoder().encode(JSON.stringify({publicKey:pub,signature:hx(der(new Uint8Array(sig))),scheme:"SIGNATURE_SCHEME_TK_API_P256"})))}
async function turnkeyPost(path,body,env){
 const textBody=JSON.stringify(body),xstamp=await stamp(textBody,env);
 const response=await fetch("https://api.turnkey.com/public/v1/"+path,{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":xstamp},body:textBody,signal:AbortSignal.timeout(12000)});
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data)throw Error("TURNKEY_API_"+response.status);
 return data;
}
async function resolveTurnkeyIdentity(env){
 const proxyResponse=await fetch("https://authproxy.turnkey.com/v1/wallet_kit_config",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Auth-Proxy-Config-Id":"a53dc75c-9bce-46f7-bb39-116945366b0f","Origin":ALLOWED_ORIGIN},body:"{}",signal:AbortSignal.timeout(10000)});
 const proxy=await proxyResponse.json().catch(()=>null);
 const organizationId=String(proxy?.organizationId||proxy?.walletKitConfig?.organizationId||"").trim();
 if(!proxyResponse.ok||!organizationId)throw Error("TURNKEY_ORGANIZATION_UNAVAILABLE");
 const who=await turnkeyPost("query/whoami",{organizationId},env);
 const userId=String(who?.userId||"").trim();
 if(!userId||String(who?.organizationId||"")!==organizationId)throw Error("TURNKEY_API_IDENTITY_MISMATCH");
 return {organizationId,userId};
}
function unwrapTurnkeyActivity(payload){
 let current=payload?.activity||payload;
 for(let depth=0;depth<4;depth++){
  const nested=current?.result?.activity;
  if(!nested||typeof nested!=="object")break;
  current=nested;
 }
 return current;
}
async function waitTurnkeyActivity(organizationId,activity,env){
 let current=unwrapTurnkeyActivity(activity);
 // Turnkey query/submit responses can wrap the actual activity inside result.activity.
 for(let attempt=0;attempt<20;attempt++){
  const status=String(current?.status||"");
  if(status==="ACTIVITY_STATUS_COMPLETED"||status==="ACTIVITY_STATUS_FAILED"||status==="ACTIVITY_STATUS_REJECTED"||status==="ACTIVITY_STATUS_CONSENSUS_NEEDED"||status==="ACTIVITY_STATUS_AUTHENTICATORS_NEEDED")return current;
  if(!current?.id)return current;
  await new Promise(resolve=>setTimeout(resolve,500));
  const response=await turnkeyPost("query/get_activity",{organizationId,activityId:current.id},env);
  current=unwrapTurnkeyActivity(response)||current;
 }
 return current;
}
async function findAllocationWallet(organizationId,env){
 const expected="0xd4b30732782754f64e52def847586cffdfb7f115";
 const walletsResponse=await turnkeyPost("query/list_wallets",{organizationId},env);
 const wallets=Array.isArray(walletsResponse?.wallets)?walletsResponse.wallets:[];
 for(const wallet of wallets.slice(0,50)){
  if(!wallet?.walletId)continue;
  const accountsResponse=await turnkeyPost("query/list_wallet_accounts",{organizationId,walletId:wallet.walletId,paginationOptions:{limit:"100"}},env);
  const accounts=Array.isArray(accountsResponse?.accounts)?accountsResponse.accounts:[];
  const match=accounts.find(account=>String(account?.address||"").toLowerCase()===expected);
  if(match)return {walletId:wallet.walletId,walletAccountId:match.walletAccountId,address:expected};
 }
 return null;
}
async function verifyFundBAppwriteSession(request){
 const authorization=request.headers.get("Authorization")||"",jwt=authorization.startsWith("Bearer ")?authorization.slice(7).trim():"";
 if(jwt.length<20||jwt.length>4096)return false;
 try{const response=await fetch(APPWRITE_ENDPOINT+"/account",{method:"GET",headers:{"X-Appwrite-Project":APPWRITE_PROJECT_ID,"X-Appwrite-JWT":jwt,"Accept":"application/json"},signal:AbortSignal.timeout(8000)});return response.ok}catch{return false}
}
export default{async fetch(req,env){let origin=req.headers.get("Origin")||"",h=cors(origin),u=new URL(req.url);if(u.pathname==="/__bridge-key-check"){if(req.method!=="GET")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405,h);if(origin!==""&&!isAllowedOrigin(origin))return json({ok:false,error:"ORIGIN_NOT_ALLOWED"},403,h);const key=String(env.FUNDB_WITHDRAWAL_BRIDGE_SECRET||"");return json({ok:true,readOnly:true,configured:new TextEncoder().encode(key).length>=32,keyLength:new TextEncoder().encode(key).length,transferSubmitted:false},200,h)}if(u.pathname==="/withdrawal/bridge-preflight"){if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405,h);if(origin!==""&&!isAllowedOrigin(origin))return json({ok:false,error:"ORIGIN_NOT_ALLOWED"},403,h);try{const secret=String(env.FUNDB_WITHDRAWAL_BRIDGE_SECRET||"");if(new TextEncoder().encode(secret).length<32)return json({ok:false,error:"BRIDGE_SECRET_NOT_CONFIGURED"},503,h);const nonce=String(req.headers.get("X-FundB-Bridge-Nonce")||""),timestamp=String(req.headers.get("X-FundB-Bridge-Timestamp")||""),signature=String(req.headers.get("X-FundB-Bridge-Signature")||"");if(!/^[A-Za-z0-9_-]{32}$/.test(nonce)||!/^[0-9]{13}$/.test(timestamp)||Math.abs(Date.now()-Number(timestamp))>60000||!/^[0-9a-f]{64}$/i.test(signature))return json({ok:false,error:"BRIDGE_CHALLENGE_INVALID"},401,h);const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify","sign"]);const challenge="fundb-withdrawal-bridge-v1\\n"+nonce+"\\n"+timestamp;const valid=await crypto.subtle.verify("HMAC",key,hb(signature),new TextEncoder().encode(challenge));if(!valid)return json({ok:false,error:"BRIDGE_SIGNATURE_MISMATCH"},401,h);const responseText="fundb-withdrawal-bridge-response-v1\\n"+nonce+"\\n"+timestamp+"\\n97";const responseMac=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(responseText)));return json({ok:true,verified:true,chainId:97,nonce, timestamp, responseSignature:hx(responseMac),transferSubmitted:false},200,h)}catch(error){return json({ok:false,error:"BRIDGE_PREFLIGHT_INTERNAL_ERROR",diagnostic:String(error&&error.name||"UNKNOWN")},503,h)}}if(req.method==="OPTIONS")return new Response(null,{status:204,headers:h});if(u.pathname==="/health"&&req.method==="GET")return json({service:"FundB Turnkey staging",status:"available",credentialsConfigured:!!(env.TURNKEY_API_PRIVATE_KEY_SECURE&&env.TURNKEY_API_PUBLIC_KEY),mode:"read-only verification unless separately enabled",withdrawalExecutionEnabled:env.FUNDB_WITHDRAWAL_EXECUTION_ENABLED==="true"},200,h);if(u.pathname==="/withdrawal/activity-audit"){if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405,h);if(origin!==""&&!isAllowedOrigin(origin))return json({ok:false,error:"ORIGIN_NOT_ALLOWED"},403,h);if(!(await verifyFundBAppwriteSession(req)))return json({ok:false,error:"A valid FundB sign-in session is required"},401,h);try{const result=await auditOriginalFundBWithdrawal(env,{turnkeyPost,resolveTurnkeyIdentity});const headers=new Headers(result.headers);for(const [key,value] of Object.entries(h))headers.set(key,value);return new Response(result.body,{status:result.status,headers})}catch(error){return json({ok:false,error:String(error&&error.code||"TURNKEY_ACTIVITY_AUDIT_FAILED")},Number(error&&error.status)||502,h)}}if(u.pathname==="/withdrawal/reconcile"){if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405,h);if(origin!==""&&!isAllowedOrigin(origin))return json({ok:false,error:"ORIGIN_NOT_ALLOWED"},403,h);try{const result=await reconcileFundBWithdrawal(req,env,{turnkeyPost,resolveTurnkeyIdentity});const headers=new Headers(result.headers);for(const [key,value] of Object.entries(h))headers.set(key,value);return new Response(result.body,{status:result.status,headers})}catch(error){return json({ok:false,error:String(error&&error.code||"WITHDRAWAL_RECONCILIATION_FAILED")},Number(error&&error.status)||503,h)}}if(u.pathname==="/withdrawal/execute"){if(req.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405,h);if(origin!==""&&!isAllowedOrigin(origin))return json({ok:false,error:"ORIGIN_NOT_ALLOWED"},403,h);try{const result=await executeFundBWithdrawal(req,env,{turnkeyPost,resolveTurnkeyIdentity,findAllocationWallet});const headers=new Headers(result.headers);for(const [key,value] of Object.entries(h))headers.set(key,value);return new Response(result.body,{status:result.status,headers})}catch(error){return json({ok:false,error:String(error&&error.code||"WITHDRAWAL_EXECUTION_FAILED")},Number(error&&error.status)||503,h)}}const native=u.pathname==="/turnkey/verify-native",treasury=u.pathname==="/turnkey/treasury-verify",balance=u.pathname==="/turnkey/balance-verify";const allocation=u.pathname==="/__allocation-wallet-check",allocationImportInit=u.pathname==="/__allocation-import-init",allocationImportComplete=u.pathname==="/__allocation-import-complete";if((!native&&!treasury&&!balance&&!allocation&&!allocationImportInit&&!allocationImportComplete&&u.pathname!=="/turnkey/verify")||(req.method!=="POST"&&!allocation))return json({error:"Not found"},404,h);if(allocation?(origin!==""&&!isAllowedOrigin(origin)):((allocationImportInit||allocationImportComplete)?!isAllowedOrigin(origin):(native?(origin!==""&&!isAllowedOrigin(origin)):!isAllowedOrigin(origin))))return json({error:"Origin not allowed"},403,h);if(allocation){
 if(req.method!=="GET")return json({error:"Method not allowed"},405,h);
 const proxyResponse=await fetch("https://authproxy.turnkey.com/v1/wallet_kit_config",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Auth-Proxy-Config-Id":"a53dc75c-9bce-46f7-bb39-116945366b0f","Origin":ALLOWED_ORIGIN},body:"{}",signal:AbortSignal.timeout(10000)});
 const proxyConfig=await proxyResponse.json().catch(()=>null);
 const organizationId=String(proxyConfig?.organizationId||proxyConfig?.walletKitConfig?.organizationId||"").trim();
 if(!proxyResponse.ok||!organizationId)return json({ok:false,readOnly:true,turnkeyManaged:false,reason:"TURNKEY_AUTH_PROXY_ORGANIZATION_UNAVAILABLE",payoutsEnabled:false,authProxyStatus:proxyResponse.status},503,h);
 const candidates=["0xD4B30732782754F64E52deF847586cffDfB7F115"];
 try{
  const listBody=JSON.stringify({organizationId});
  const listStamp=await stamp(listBody,env);
  const listResponse=await fetch("https://api.turnkey.com/public/v1/query/list_wallets",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":listStamp},body:listBody,signal:AbortSignal.timeout(10000)});
  const listData=await listResponse.json().catch(()=>null);
  if(!listResponse.ok||!Array.isArray(listData?.wallets))return json({ok:false,readOnly:true,turnkeyManaged:false,reason:"TURNKEY_WALLET_LIST_UNAVAILABLE",payoutsEnabled:false},502,h);
  let foundAddresses=[];
  // Imported SafePal material may be stored as a standalone Turnkey Private Key,
  // not an HD Wallet account. Check that resource class too.
  const privateKeyBody=JSON.stringify({organizationId});
  const privateKeyStamp=await stamp(privateKeyBody,env);
  const privateKeyResponse=await fetch("https://api.turnkey.com/public/v1/query/list_private_keys",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":privateKeyStamp},body:privateKeyBody,signal:AbortSignal.timeout(10000)});
  const privateKeyData=await privateKeyResponse.json().catch(()=>null);
  if(privateKeyResponse.ok&&Array.isArray(privateKeyData?.privateKeys)){
   for(const key of privateKeyData.privateKeys){
    for(const item of (Array.isArray(key?.addresses)?key.addresses:[])){
     const addr=String(item?.address||"").toLowerCase();
     if(candidates.some(x=>x.toLowerCase()===addr))foundAddresses.push(candidates.find(x=>x.toLowerCase()===addr));
    }
   }
  }

  let foundOrganizations=[organizationId];
  // Search Turnkey sub-organizations by the exact SafePal public address as well as the parent org.
  // The allocation wallet may have been imported into an isolated sub-org.
  for(const candidate of candidates){
   const lookupBody=JSON.stringify({organizationId,filterType:"WALLET_ACCOUNT_ADDRESS",filterValue:candidate});
   const lookupStamp=await stamp(lookupBody,env);
   const lookupResponse=await fetch("https://api.turnkey.com/public/v1/query/list_suborgs",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":lookupStamp},body:lookupBody,signal:AbortSignal.timeout(10000)});
   const lookupData=await lookupResponse.json().catch(()=>null);
   if(lookupResponse.ok&&Array.isArray(lookupData?.organizationIds)){
    for(const id of lookupData.organizationIds){if(typeof id==="string"&&!foundOrganizations.includes(id))foundOrganizations.push(id);}
   }
  }

  // Also enumerate sub-organizations without a filter. This catches wallets
  // stored under a separate user sub-org when address filtering is unavailable.
  const allSuborgBody=JSON.stringify({organizationId,paginationOptions:{limit:"100"}});
  const allSuborgStamp=await stamp(allSuborgBody,env);
  const allSuborgResponse=await fetch("https://api.turnkey.com/public/v1/query/list_suborgs",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":allSuborgStamp},body:allSuborgBody,signal:AbortSignal.timeout(10000)});
  const allSuborgData=await allSuborgResponse.json().catch(()=>null);
  if(allSuborgResponse.ok&&Array.isArray(allSuborgData?.organizationIds)){
   for(const id of allSuborgData.organizationIds){if(typeof id==="string"&&!foundOrganizations.includes(id))foundOrganizations.push(id);}
  }
  for(const orgId of foundOrganizations.slice(1,101)){

   const subPrivateBody=JSON.stringify({organizationId:orgId});
   const subPrivateStamp=await stamp(subPrivateBody,env);
   const subPrivateResponse=await fetch("https://api.turnkey.com/public/v1/query/list_private_keys",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":subPrivateStamp},body:subPrivateBody,signal:AbortSignal.timeout(10000)});
   const subPrivateData=await subPrivateResponse.json().catch(()=>null);
   if(subPrivateResponse.ok&&Array.isArray(subPrivateData?.privateKeys)){
    for(const key of subPrivateData.privateKeys){
     for(const item of (Array.isArray(key?.addresses)?key.addresses:[])){
      const addr=String(item?.address||"").toLowerCase();
      if(candidates.some(x=>x.toLowerCase()===addr))foundAddresses.push(candidates.find(x=>x.toLowerCase()===addr));
     }
    }
   }
   const subListBody=JSON.stringify({organizationId:orgId});
   const subListStamp=await stamp(subListBody,env);
   const subListResponse=await fetch("https://api.turnkey.com/public/v1/query/list_wallets",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":subListStamp},body:subListBody,signal:AbortSignal.timeout(10000)});
   const subListData=await subListResponse.json().catch(()=>null);
   if(!subListResponse.ok||!Array.isArray(subListData?.wallets))continue;
   for(const wallet of subListData.wallets.slice(0,100)){
    if(!wallet?.walletId)continue;
    const accountBody=JSON.stringify({organizationId:orgId,walletId:wallet.walletId,paginationOptions:{limit:"100"}});
    const accountStamp=await stamp(accountBody,env);
    const accountResponse=await fetch("https://api.turnkey.com/public/v1/query/list_wallet_accounts",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":accountStamp},body:accountBody,signal:AbortSignal.timeout(10000)});
    const accountData=await accountResponse.json().catch(()=>null);
    if(!accountResponse.ok||!Array.isArray(accountData?.accounts))continue;
    for(const a of accountData.accounts){const addr=String(a?.address||"").toLowerCase();if(candidates.some(x=>x.toLowerCase()===addr))foundAddresses.push(candidates.find(x=>x.toLowerCase()===addr));}
   }
  }

  for(const wallet of listData.wallets.slice(0,50)){
   // Exact-address lookup avoids missing a SafePal account derived beyond the first 100 entries.
   for(const expected of candidates){
    const exactBody=JSON.stringify({organizationId,walletId:wallet.walletId,address:expected});
    const exactStamp=await stamp(exactBody,env);
    const exactResponse=await fetch("https://api.turnkey.com/public/v1/query/get_wallet_account",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":exactStamp},body:exactBody,signal:AbortSignal.timeout(10000)});
    const exactData=await exactResponse.json().catch(()=>null);
    const exactAddress=String(exactData?.account?.address||"").toLowerCase();
    if(exactResponse.ok&&exactAddress===expected.toLowerCase())foundAddresses.push(expected);
   }

   if(!wallet?.walletId)continue;
   const accountBody=JSON.stringify({organizationId,walletId:wallet.walletId,paginationOptions:{limit:"100"}});
   const accountStamp=await stamp(accountBody,env);
   const accountResponse=await fetch("https://api.turnkey.com/public/v1/query/list_wallet_accounts",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":accountStamp},body:accountBody,signal:AbortSignal.timeout(10000)});
   const accountData=await accountResponse.json().catch(()=>null);
   if(!accountResponse.ok||!Array.isArray(accountData?.accounts))continue;
   for(const a of accountData.accounts){const addr=String(a?.address||"").toLowerCase();if(candidates.some(x=>x.toLowerCase()===addr))foundAddresses.push(candidates.find(x=>x.toLowerCase()===addr));}
  }
  
  const rpcUrls=["https://bsc-testnet-dataseed.bnbchain.org","https://bsc-testnet.bnbchain.org","https://bsc-prebsc-dataseed.bnbchain.org"];
  let balances=null;
  for(const rpcUrl of rpcUrls){
   try{
    const call=async(method,params)=>{
     const response=await fetch(rpcUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(8000)});
     if(!response.ok)throw Error("RPC unavailable");
     const payload=await response.json();
     if(payload.error||typeof payload.result!=="string")throw Error("RPC response invalid");
     return payload.result;
    };
    const chain=Number(BigInt(await call("eth_chainId",[])));
    if(chain!==97)throw Error("Wrong chain");
    const format=hex=>{const n=BigInt(hex),whole=n/1000000000000000000n,frac=(n%1000000000000000000n).toString().padStart(18,"0").replace(/0+$/,"");return whole.toString()+(frac?"."+frac:"");};
    balances=[];
    for(const expected of candidates){
     const native=await call("eth_getBalance",[expected,"latest"]);
     const data="0x70a08231"+expected.toLowerCase().replace(/^0x/,"").padStart(64,"0");
     const token=await call("eth_call",[{to:"0x6903A593920F9aA15D0673048A4D4eb40c5eE827",data},"latest"]);
     balances.push({address:expected,turnkeyManaged:foundAddresses.some(x=>x.toLowerCase()===expected.toLowerCase()),tBNB:format(native),tFUNDB:format(token)});
    }
    break;
   }catch(_){}
  }
  // Read-only Turnkey authorization diagnostics. Never return credentials, secrets, private keys, or full activity payloads.
  let authorizationAudit={userQueryOk:false,apiKeyMatchesIdentity:false,rootQuorum:null,policiesQueryOk:false,importPolicyMatches:[],organizationQueryOk:false};
  try{
   const identity=await resolveTurnkeyIdentity(env);
   const userBody=JSON.stringify({organizationId,userId:identity.userId});
   const userStamp=await stamp(userBody,env);
   const userResponse=await fetch("https://api.turnkey.com/public/v1/query/get_user",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":userStamp},body:userBody,signal:AbortSignal.timeout(8000)});
   const userData=await userResponse.json().catch(()=>null);
   const user=userData?.user||{};
   const apiKeys=Array.isArray(user.apiKeys)?user.apiKeys:[];
   authorizationAudit.userQueryOk=userResponse.ok&&!!user.userId;
   authorizationAudit.apiKeyMatchesIdentity=apiKeys.some(k=>String(k?.credential?.publicKey||"").toLowerCase()===String(env.TURNKEY_API_PUBLIC_KEY||"").toLowerCase());
   authorizationAudit.user={apiKeyCount:apiKeys.length,matchingApiKeyCount:apiKeys.filter(k=>String(k?.credential?.publicKey||"").toLowerCase()===String(env.TURNKEY_API_PUBLIC_KEY||"").toLowerCase()).length,authenticatorCount:Array.isArray(user.authenticators)?user.authenticators.length:0,userTagCount:Array.isArray(user.userTags)?user.userTags.length:0,mfaPolicyCount:Array.isArray(user.mfaPolicies)?user.mfaPolicies.length:0,walletAuthenticatorCount:Array.isArray(user.walletAuthenticators)?user.walletAuthenticators.length:0};
  }catch(_){}
  try{
   const policyBody=JSON.stringify({organizationId});
   const policyStamp=await stamp(policyBody,env);
   const policyResponse=await fetch("https://api.turnkey.com/public/v1/query/list_policies",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":policyStamp},body:policyBody,signal:AbortSignal.timeout(8000)});
   const policyData=await policyResponse.json().catch(()=>null);
   const policies=Array.isArray(policyData?.policies)?policyData.policies:[];
   authorizationAudit.policiesQueryOk=policyResponse.ok&&Array.isArray(policyData?.policies);
   authorizationAudit.policyCount=policies.length;
   authorizationAudit.importPolicyMatches=policies.filter(p=>/IMPORT_WALLET/.test(String(p?.condition||""))).map(p=>({name:String(p?.policyName||"").slice(0,100),effect:String(p?.effect||""),condition:String(p?.condition||"").slice(0,500),consensus:String(p?.consensus||"").slice(0,300)})).slice(0,12);
  }catch(_){}
  try{
   const orgBody=JSON.stringify({organizationId});
   const orgStamp=await stamp(orgBody,env);
   const orgResponse=await fetch("https://api.turnkey.com/public/v1/query/get_organization_configs",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":orgStamp},body:orgBody,signal:AbortSignal.timeout(8000)});
   const orgData=await orgResponse.json().catch(()=>null);
   const configs=orgData?.configs||{};
   authorizationAudit.organizationQueryOk=orgResponse.ok&&!!orgData;
   const orgQueryBody=JSON.stringify({organizationId});
   const orgQueryStamp=await stamp(orgQueryBody,env);
   const orgQueryResponse=await fetch("https://api.turnkey.com/public/v1/query/get_organization",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":orgQueryStamp},body:orgQueryBody,signal:AbortSignal.timeout(8000)});
   const orgQueryData=await orgQueryResponse.json().catch(()=>null);
   const organization=orgQueryData?.organization||orgQueryData?.result?.organization||{};
   const quorum=configs.quorum||organization.rootQuorum||{};
   if(quorum&&typeof quorum==="object")authorizationAudit.rootQuorum={threshold:Number(quorum.threshold)||null,userCount:Array.isArray(quorum.userIds)?quorum.userIds.length:null,apiIdentityIsRoot:Array.isArray(quorum.userIds)?quorum.userIds.includes((await resolveTurnkeyIdentity(env)).userId):null};
   authorizationAudit.organizationKeys=Object.keys(configs).slice(0,40);
   authorizationAudit.configResponseKeys=Object.keys(orgData||{}).slice(0,20);
   authorizationAudit.configHttpStatus=orgResponse.status;
   authorizationAudit.configError=String(orgData?.message||orgData?.error||orgData?.code||"").slice(0,160);
   authorizationAudit.organizationResponseKeys=Object.keys(orgQueryData||{}).slice(0,20);
   authorizationAudit.organizationHttpStatus=orgQueryResponse.status;
   authorizationAudit.organizationError=String(orgQueryData?.message||orgQueryData?.error||orgQueryData?.code||"").slice(0,160);
  }catch(_){}
  // Read-only activity audit: expose only import status and public derived addresses,
  // never encrypted bundles, request payloads, or private material.
  let recentImportActivities=[];
  try{
   const activityBody=JSON.stringify({organizationId,paginationOptions:{limit:"20"}});
   const activityStamp=await stamp(activityBody,env);
   const activityResponse=await fetch("https://api.turnkey.com/public/v1/query/list_activities",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":activityStamp},body:activityBody,signal:AbortSignal.timeout(10000)});
   const activityData=await activityResponse.json().catch(()=>null);
   const activities=Array.isArray(activityData?.activities)?activityData.activities:[];
   recentImportActivities=await Promise.all(activities.filter(a=>String(a?.type||"").includes("IMPORT_WALLET")).slice(0,8).map(async a=>{
    let detail=a;
    if(a?.id){try{const detailBody=JSON.stringify({organizationId,activityId:a.id});const detailStamp=await stamp(detailBody,env);const detailResponse=await fetch("https://api.turnkey.com/public/v1/query/get_activity",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":detailStamp},body:detailBody,signal:AbortSignal.timeout(8000)});const detailData=await detailResponse.json().catch(()=>null);detail=unwrapTurnkeyActivity(detailData)||a}catch(_){}}
    const failure=detail?.failure||detail?.error||{};
    const intent=detail?.intent?.initImportWalletIntent||detail?.intent||{};
    const votes=Array.isArray(detail?.votes)?detail.votes:[];
    return {
     id:String(detail?.id||a?.id||""),
     status:String(detail?.status||a?.status||"UNKNOWN"),
     type:String(detail?.type||a?.type||""),
     targetUserIdPresent:!!intent?.userId,
     targetUserIdMatchesApiIdentity:!!intent?.userId&&String(intent.userId)===String((await resolveTurnkeyIdentity(env)).userId),
     voteSummary:votes.slice(0,8).map(v=>({fieldNames:Object.keys(v||{}).slice(0,20),status:String(v?.status||v?.voteStatus||""),type:String(v?.type||v?.voteType||""),decision:String(v?.selection||v?.decision||v?.vote||""),rejectionReason:String(v?.message||v?.rejectionReason||v?.reason||"").slice(0,160),hasUserId:!!(v?.userId||v?.voterUserId),activityId:String(v?.activityId||"")})),
     failureCode:String(failure?.code||failure?.failureCode||"").slice(0,100),
     failureMessage:String(failure?.message||failure?.description||detail?.statusDetails||"").slice(0,240),
     statusDetails:JSON.stringify(detail?.statusDetails||null).slice(0,300),
     activityKeys:Object.keys(detail||{}).slice(0,30),
     activityResultKeys:Object.keys(detail?.result||{}).slice(0,12),
     failureObject:JSON.stringify(failure||null).slice(0,300),
     policyEvaluation:(await (async()=>{try{const pbody=JSON.stringify({organizationId,activityId:String(detail?.id||a?.id||"")});const pstamp=await stamp(pbody,env);const pr=await fetch("https://api.turnkey.com/public/v1/query/get_policy_evaluations",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":pstamp},body:pbody,signal:AbortSignal.timeout(8000)});const pd=await pr.json().catch(()=>null);return {ok:pr.ok,keys:Object.keys(pd||{}),response:JSON.stringify(pd||{}).slice(0,900)}}catch(_){return {ok:false}}})()),
     addresses:Array.isArray(detail?.result?.importWalletResult?.addresses)?detail.result.importWalletResult.addresses.map(v=>String(v?.address||v||"")).filter(v=>/^0x[0-9a-fA-F]{40}$/.test(v)).slice(0,5):[],
     walletId:String(detail?.result?.importWalletResult?.walletId||"")
    };
   }));
  }catch(_){}
  return json({ok:true,readOnly:true,turnkeyManaged:foundAddresses.length>0,matchedAddresses:foundAddresses,turnkeyOrganizationScopesChecked:foundOrganizations.length,turnkeyWalletCount:Array.isArray(listData?.wallets)?listData.wallets.length:0,turnkeyPrivateKeyCount:Array.isArray(privateKeyData?.privateKeys)?privateKeyData.privateKeys.length:0,turnkeySuborgCount:Array.isArray(allSuborgData?.organizationIds)?allSuborgData.organizationIds.length:0,recentImportActivities,authorizationAudit,checkedAddresses:candidates,network:"BSC testnet (chain 97)",tokenContract:"0x6903A593920F9aA15D0673048A4D4eb40c5eE827",balances,payoutsEnabled:false,signingEnabled:false,reason:"ADDRESS_AND_BALANCE_CHECK_ONLY_NO_PAYOUT"},200,h);
 }catch(_){return json({ok:false,readOnly:true,turnkeyManaged:false,payoutsEnabled:false,reason:"ALLOCATION_WALLET_CHECK_FAILED"},502,h)}
}
let now=Date.now();if(now-windowStart>60000){windowStart=now;requestCount=0}if(++requestCount>8)return json({error:"Rate limit exceeded"},429,h);let input;try{input=await req.json()}catch{return json({error:"Invalid request"},400,h)}if(allocationImportInit||allocationImportComplete){ if(!input||input.check!=="fundb-staging-turnkey-allocation-import")return json({ok:false,error:"Invalid allocation import request"},400,h); if(!(await verifyFundBAppwriteSession(req)))return json({ok:false,error:"A valid FundB sign-in session is required"},401,h); try{  const identity=await resolveTurnkeyIdentity(env);  const existing=await findAllocationWallet(identity.organizationId,env);  if(existing)return json({ok:true,registered:true,alreadyRegistered:true,readOnly:true,role:"SAFEPAL_ALLOCATION_PAYOUT",address:existing.address,payoutsEnabled:false,signingEnabled:false},200,h);  if(allocationImportInit){   const body={type:"ACTIVITY_TYPE_INIT_IMPORT_WALLET",timestampMs:String(Date.now()),organizationId:identity.organizationId,parameters:{userId:identity.userId}};   const submitted=await turnkeyPost("submit/init_import_wallet",body,env);   const activity=await waitTurnkeyActivity(identity.organizationId,submitted?.activity,env);   const importBundle=activity?.result?.initImportWalletResult?.importBundle;   if(activity?.status!=="ACTIVITY_STATUS_COMPLETED"||typeof importBundle!=="string"||!importBundle)return json({ok:false,pending:activity?.status==="ACTIVITY_STATUS_CONSENSUS_NEEDED"||activity?.status==="ACTIVITY_STATUS_PENDING",error:"Turnkey did not complete secure import preparation",status:String(activity?.status||"UNKNOWN")},409,h);   return json({ok:true,readOnly:true,role:"SAFEPAL_ALLOCATION_PAYOUT",organizationId:identity.organizationId,userId:identity.userId,importBundle,expectedAddress:"0xD4B30732782754F64E52deF847586cffDfB7F115",network:"BSC testnet (chain 97)",payoutsEnabled:false,signingEnabled:false},200,h);  }  const encryptedBundle=typeof input.encryptedBundle==="string"?input.encryptedBundle:"";  if(encryptedBundle.length<100||encryptedBundle.length>20000)return json({ok:false,error:"Encrypted import bundle is missing or invalid"},400,h);  const derivationPath="m/44'/60'/0'/0/0";  const body={type:"ACTIVITY_TYPE_IMPORT_WALLET",timestampMs:String(Date.now()),organizationId:identity.organizationId,parameters:{userId:identity.userId,walletName:"FundB SafePal Allocation Payout",encryptedBundle,accounts:[{addressFormat:"ADDRESS_FORMAT_ETHEREUM",curve:"CURVE_SECP256K1",path:derivationPath,pathFormat:"PATH_FORMAT_BIP32"}]}};  const submitted=await turnkeyPost("submit/import_wallet",body,env);  const activity=await waitTurnkeyActivity(identity.organizationId,submitted?.activity,env);  if(activity?.status!=="ACTIVITY_STATUS_COMPLETED")return json({ok:false,pending:activity?.status==="ACTIVITY_STATUS_CONSENSUS_NEEDED"||activity?.status==="ACTIVITY_STATUS_PENDING"||activity?.status==="ACTIVITY_STATUS_AUTHENTICATORS_NEEDED",error:"Turnkey has not completed the allocation wallet import",status:String(activity?.status||"UNKNOWN")},409,h);  // Independently query the resulting Turnkey wallet; do not assume a particular shape for the activity result's addresses field.
  let confirmed=null;
  for(let attempt=0;attempt<8&&!confirmed;attempt++){
   confirmed=await findAllocationWallet(identity.organizationId,env);
   if(!confirmed&&attempt<7)await new Promise(resolve=>setTimeout(resolve,500));
  }
  if(!confirmed)return json({ok:false,registered:false,readOnly:true,error:"Turnkey import completed, but the exact SafePal allocation address is not yet visible in the wallet account listing. Retry confirmation; no second import or payout was initiated.",payoutsEnabled:false,signingEnabled:false},409,h);  return json({ok:true,registered:true,readOnly:true,role:"SAFEPAL_ALLOCATION_PAYOUT",address:confirmed.address,walletId:confirmed.walletId,walletAccountId:confirmed.walletAccountId,network:"BSC testnet (chain 97)",payoutsEnabled:false,signingEnabled:false},200,h); }catch(_){return json({ok:false,readOnly:true,error:"Secure SafePal allocation import failed; no payout was enabled",payoutsEnabled:false,signingEnabled:false},502,h)}}if(!input||input.check!=="fundb-staging-turnkey-readonly")return json({error:"Invalid verification request"},400,h);if(native||treasury||balance){const authorization=req.headers.get("Authorization")||"",jwt=authorization.startsWith("Bearer ")?authorization.slice(7).trim():"";if(jwt.length<20||jwt.length>4096)return json({ok:false,authenticated:false,error:"A valid FundB sign-in session is required"},401,h);let session;try{session=await fetch(APPWRITE_ENDPOINT+"/account",{method:"GET",headers:{"X-Appwrite-Project":APPWRITE_PROJECT_ID,"X-Appwrite-JWT":jwt,"Accept":"application/json"},signal:AbortSignal.timeout(8000)})}catch{return json({ok:false,authenticated:false,error:"FundB session verification is temporarily unavailable"},503,h)}if(!session.ok)return json({ok:false,authenticated:false,error:"FundB sign-in session is invalid or expired"},401,h)}if(balance){const rpcUrls=["https://bsc-testnet-dataseed.bnbchain.org","https://bsc-testnet.bnbchain.org","https://bsc-prebsc-dataseed.bnbchain.org"],allocationAddress="0xD4B30732782754F64E52deF847586cffDfB7F115",tokenAddress="0x6903A593920F9aA15D0673048A4D4eb40c5eE827";let rpc=null,lastError=null;for(const url of rpcUrls){try{const call=async(method,params)=>{const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error("RPC unavailable");const data=await response.json();if(data.error||typeof data.result!=="string")throw Error("RPC returned an invalid response");return data.result};const chainId=await call("eth_chainId",[]);if(chainId.toLowerCase()!=="0x61")throw Error("RPC chain ID mismatch");const nativeHex=await call("eth_getBalance",[allocationAddress,"latest"]);const selector="0x70a08231"+allocationAddress.toLowerCase().replace(/^0x/,"").padStart(64,"0");const tokenHex=await call("eth_call",[{to:tokenAddress,data:selector},"latest"]);if(!/^0x[0-9a-f]+$/i.test(nativeHex)||!/^0x[0-9a-f]+$/i.test(tokenHex))throw Error("RPC balance response invalid");const format=hex=>{const n=BigInt(hex),whole=n/1000000000000000000n,frac=(n%1000000000000000000n).toString().padStart(18,"0").replace(/0+$/,"");return whole.toString()+(frac?"."+frac:"")};rpc={chainId:97,allocationWalletAddress:allocationAddress,walletRole:"SAFEPAL_ALLOCATION_PAYOUT",walletLabel:"SafePal allocation payout wallet",walletName:"SafePal allocation payout wallet",tokenContract:tokenAddress,tBNB:format(nativeHex),FUNDB:format(tokenHex),checkedAt:new Date().toISOString(),source:"BSC Testnet JSON-RPC"};break}catch(e){lastError=e}}if(!rpc)return json({ok:false,authenticated:true,readOnly:true,payoutsEnabled:false,error:"BSC Testnet balance RPC is temporarily unavailable; no balances or records were changed"},503,h);return json({ok:true,authenticated:true,readOnly:true,payoutsEnabled:false,network:"BSC testnet (chain 97)",walletRole:"SAFEPAL_ALLOCATION_PAYOUT",walletLabel:"SafePal allocation payout wallet",walletName:"SafePal allocation payout wallet",balances:rpc},200,h)}let organizationId=String(env.TURNKEY_ORGANIZATION_ID||"").trim();if(!organizationId)return json({ok:false,error:"Turnkey configuration incomplete"},503,h);try{if(treasury){const expected="0x240D07198881c09Ec938680fDE83eC74B8853B2c".toLowerCase();let body=JSON.stringify({organizationId}),xstamp=await stamp(body,env),walletResponse=await fetch("https://api.turnkey.com/public/v1/query/list_wallets",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":xstamp},body,signal:AbortSignal.timeout(10000)}),walletData=await walletResponse.json().catch(()=>null);if(!walletResponse.ok||!Array.isArray(walletData?.wallets))return json({ok:false,readOnly:true,payoutsEnabled:false,error:"Turnkey wallet listing was not authorized or returned an invalid response"},502,h);let checked=0;for(const wallet of walletData.wallets.slice(0,50)){if(!wallet?.walletId)continue;let accountBody=JSON.stringify({organizationId,walletId:wallet.walletId,paginationOptions:{limit:"100"}}),accountStamp=await stamp(accountBody,env),accountResponse=await fetch("https://api.turnkey.com/public/v1/query/list_wallet_accounts",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":accountStamp},body:accountBody,signal:AbortSignal.timeout(10000)}),accountData=await accountResponse.json().catch(()=>null);if(!accountResponse.ok||!Array.isArray(accountData?.accounts))continue;for(const account of accountData.accounts){checked++;if(String(account?.address||"").toLowerCase()===expected)return json({ok:true,authenticated:true,readOnly:true,payoutsEnabled:false,treasuryVerified:true,network:"BSC testnet (chain 97)",wallet:{walletId:wallet.walletId,walletName:wallet.walletName||"",walletAccountId:account.walletAccountId,address:expected},accountsChecked:checked},200,h)}}return json({ok:true,authenticated:true,readOnly:true,payoutsEnabled:false,treasuryVerified:false,expectedAddress:expected,accountsChecked:checked,reason:"Configured Turnkey organization was queried, but the exact treasury address was not found in the first 50 wallets"},200,h)}let body=JSON.stringify({organizationId}),xstamp=await stamp(body,env),up=await fetch("https://api.turnkey.com/public/v1/query/whoami",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json","X-Stamp":xstamp},body,signal:AbortSignal.timeout(10000)}),data=await up.json().catch(()=>null);if(!up.ok)return json({ok:false,authenticated:false,status:up.status,error:"Turnkey rejected the read-only authentication check"},502,h);return json({ok:true,authenticated:true,readOnly:true,organizationVerified:!!data,service:"Turnkey"},200,h)}catch{return json({ok:false,authenticated:false,error:"Read-only verification failed; check staging configuration"},502,h)}}};