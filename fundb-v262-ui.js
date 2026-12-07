/* FundB v2.6.2 interaction layer — existing app logic and IDs are preserved. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id), shell=$('appShell');
 if(!shell||shell.dataset.v262UiReady)return;
 shell.dataset.v262UiReady='1';
 const nav=shell.querySelector('.bottom-nav');
 if(nav){
  const labels={home:'Home',mining:'Mine',tasks:'Earn',media:'Hub',wallet:'Wallet'};
  nav.querySelectorAll('button[data-tab]').forEach(btn=>{
   const key=btn.dataset.tab;
   if(labels[key]){const span=btn.querySelector('span:last-child');if(span)span.textContent=labels[key];btn.setAttribute('aria-label',labels[key]);}
  });
 }
 // Add a clearly labelled network explainer without changing the mining state machine.
 const mine=shell.querySelector('#mining>.card');
 if(mine&&!$('fundbV262NetworkInfo')){
  const info=document.createElement('button');info.id='fundbV262NetworkInfo';info.type='button';
  info.className='secondary';info.textContent='ⓘ  Testnet vs Mainnet';
  info.style.cssText='width:100%;min-height:44px;margin:4px 0 8px';
  const heading=mine.querySelector('h2');if(heading)heading.insertAdjacentElement('afterend',info);else mine.prepend(info);
  info.addEventListener('click',()=>showModal('Testnet vs Mainnet',
   'FundB currently displays a BNB Smart Chain testnet development preview. Testnet tokens are for testing and do not represent transferable assets or cash value. Mainnet activation is a future milestone targeted for December 2028, subject to development, security review and launch readiness. The target is not a guarantee.'));
 }
 function showModal(title,body){
  const old=$('fundbV262Modal');if(old)old.remove();
  const wrap=document.createElement('div');wrap.id='fundbV262Modal';wrap.className='fundb-v262-modal-backdrop';
  wrap.innerHTML='<section class="fundb-v262-modal" role="dialog" aria-modal="true" aria-labelledby="fundbV262ModalTitle"><h2 id="fundbV262ModalTitle"></h2><p></p><button type="button">Close</button></section>';
  wrap.querySelector('h2').textContent=title;wrap.querySelector('p').textContent=body;
  const close=()=>wrap.remove();wrap.querySelector('button').addEventListener('click',close);
  wrap.addEventListener('click',e=>{if(e.target===wrap)close()});
  document.addEventListener('keydown',function esc(e){if(e.key==='Escape'){close();document.removeEventListener('keydown',esc)}});
  document.body.append(wrap);wrap.querySelector('button').focus();
 }
 function showRoadmap(action){
  const old=$('fundbV262Roadmap');if(old)old.remove();
  const wrap=document.createElement('div');wrap.id='fundbV262Roadmap';wrap.className='fundb-v262-sheet-backdrop';
  wrap.innerHTML='<section class="fundb-v262-sheet" role="dialog" aria-modal="true" aria-labelledby="fundbV262RoadmapTitle"><div class="eyebrow">FUTURE WALLET FEATURE · LOCKED</div><h2 id="fundbV262RoadmapTitle">Mainnet Launch Roadmap</h2><p></p><div class="fundb-roadmap-steps"><div class="fundb-roadmap-step"><b>01 · Testnet preview</b><span>Current development phase. Preview balances have no cash value.</span></div><div class="fundb-roadmap-step"><b>02 · Independent security review</b><span>Smart-contract, wallet and infrastructure security checks.</span></div><div class="fundb-roadmap-step"><b>03 · Mainnet readiness</b><span>Final token, network, custody and compliance safeguards.</span></div><div class="fundb-roadmap-step"><b>04 · Target TGE · December 2028</b><span>Planned target only; not a guaranteed launch, listing or distribution date.</span></div></div><button type="button">Close roadmap</button></section>';
  wrap.querySelector('p').textContent=action+' is locked in this preview. No transfer, swap, buyback, deposit or withdrawal is being executed.';
  const close=()=>wrap.remove();wrap.querySelector('button').addEventListener('click',close);
  wrap.addEventListener('click',e=>{if(e.target===wrap)close()});document.body.append(wrap);wrap.querySelector('button').focus();
 }
 // Wallet controls open the roadmap sheet only; no wallet transaction is connected.
 const walletButtons=shell.querySelectorAll('.fundb-wallet-actions button');
 walletButtons.forEach((btn,i)=>{
  btn.disabled=false;btn.removeAttribute('disabled');btn.setAttribute('aria-disabled','false');
  const labels=['Receive','Send','Swap / Buyback'];btn.textContent=labels[i]||'Locked feature';
  btn.addEventListener('click',()=>showRoadmap(labels[i]||btn.textContent));
 });
 const buyback=shell.querySelector('.fundb-swap-preview button');
 if(buyback){buyback.disabled=false;buyback.removeAttribute('disabled');buyback.textContent='View Mainnet Roadmap';buyback.addEventListener('click',()=>showRoadmap('Swap / Buyback'));}
 // Earn tabs are a presentation shortcut over the existing missions, Guardian and referral destinations.
 const tasks=$('tasks');
 if(tasks&&!$('fundbV262EarnTabs')){
  const tabs=document.createElement('div');tabs.id='fundbV262EarnTabs';tabs.className='fundb-v262-earn-tabs';
  tabs.innerHTML='<button type="button" data-earn="missions" aria-pressed="true">Missions</button><button type="button" data-earn="guardian" aria-pressed="false">Guardian AI</button><button type="button" data-earn="team" aria-pressed="false">My Team</button>';
  tasks.prepend(tabs);
  tabs.querySelectorAll('button').forEach(btn=>btn.addEventListener('click',()=>{
   const key=btn.dataset.earn;
   tabs.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
   if(key==='team'){window.showTab?.('referral');return;}
   if(key==='guardian'){
    const card=$('fundbOptionalGuardian');
    if(card){card.hidden=false;card.scrollIntoView({behavior:'smooth',block:'start'});}
    else showModal('Guardian AI Check','Guardian verification remains the existing three-task process. Open the Guardian verification page from your account flow when prompted; this shortcut does not bypass verification.');
    return;
   }
   const firstMission=tasks.querySelector('.item');firstMission?.scrollIntoView({behavior:'smooth',block:'start'});
  }));
 }
 // Add a Settings shortcut in the existing header; account and theme settings remain authoritative.
 const actions=shell.querySelector('.fundb-header-actions');
 if(actions&&!$('fundbV262SettingsBtn')){
  const b=document.createElement('button');b.id='fundbV262SettingsBtn';b.type='button';b.textContent='⚙';b.title='Settings';b.setAttribute('aria-label','Open account settings');
  b.addEventListener('click',()=>window.showTab?.('account'));actions.append(b);
 }
 // Existing legal documents remain available from Settings; this is a compact entry point, not a replacement.
 const accountSection=$('account');
 if(accountSection&&!$('fundbV262LegalLinks')){
  const card=document.createElement('div');card.id='fundbV262LegalLinks';card.className='card';
  card.innerHTML='<div class="eyebrow">LEGAL & WHITEPAPER</div><h2>Project information</h2><p class="muted">Read the official project disclosures and policies.</p><div class="fundb-v262-legal-links"><a href="./whitepaper.html">Public Whitepaper</a><a href="./privacy.html">Privacy Notice</a><a href="./terms.html">Terms of Use</a><button type="button">Trust Center</button></div>';
  card.querySelector('button').addEventListener('click',()=>window.showTab?.('trustCenter'));accountSection.append(card);
 }
 // Move the existing working quiz node into Hub; its original event handlers and progress state stay attached.
 const mediaInside=$('mediaInside'),tasksRoot=$('tasks');
 const quizCard=tasksRoot?.querySelector('.fundb-quiz-card');
 if(mediaInside&&quizCard&&quizCard.parentElement!==mediaInside)mediaInside.insertBefore(quizCard,mediaInside.firstChild);
 // Hub modules follow the quiz and precede the video platform; they are labelled as planned, not live.
 if(mediaInside&&!$('fundbV262HubModules')){
  const hub=document.createElement('section');hub.id='fundbV262HubModules';hub.className='card';
  hub.innerHTML='<div class="eyebrow">FUNDB ECOSYSTEM</div><h2>Explore what is coming</h2><p class="muted">These experiences are in development and are not available as live services yet.</p><div class="fundb-v262-hub-grid"><article><span>🎬</span><b>Media Creator Studio</b><small>Creator publishing and moderation tools</small><em>Coming Soon</em></article><article><span>🎡</span><b>Multiplayer Spin Wheel</b><small>Community play with transparent rules</small><em>Coming Soon</em></article><article><span>🏎️</span><b>FundB Racing</b><small>Skill-based multiplayer racing</small><em>Coming Soon</em></article><article><span>🎙️</span><b>Live Rooms</b><small>Community audio and video sessions</small><em>Coming Soon</em></article></div>';
  const style=document.createElement('style');style.textContent='#fundbV262HubModules{margin-top:14px}.fundb-v262-hub-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.fundb-v262-hub-grid article{min-width:0;display:flex;flex-direction:column;gap:7px;padding:13px;border:1px solid rgba(245,158,11,.2);border-radius:14px;background:rgba(255,255,255,.035)}.fundb-v262-hub-grid article>span{font-size:25px}.fundb-v262-hub-grid b{font-size:13px;color:#f5d58c}.fundb-v262-hub-grid small{font-size:11px;line-height:1.45;color:#aeb9c8}.fundb-v262-hub-grid em{width:max-content;padding:4px 8px;border-radius:99px;background:rgba(16,185,129,.12);color:#79e5b9;font-size:9px;font-style:normal;font-weight:900;letter-spacing:.06em}@media(max-width:340px){.fundb-v262-hub-grid{grid-template-columns:1fr}}:root[data-fundb-theme="purple"] .fundb-v262-hub-grid article{background:#faf7ff}:root[data-fundb-theme="green-ash"] .fundb-v262-hub-grid article{background:#f5f8f5}';
  document.head.append(style);
  if(quizCard)quizCard.insertAdjacentElement('afterend',hub);else mediaInside.prepend(hub);
 }
 // Reuse the existing profile button and image in the app header; its click handler and IDs remain unchanged.
 const header=shell.querySelector('.fundb-app-header'),avatarButton=$('openMyProfileBtn');
 if(header&&avatarButton&&!header.contains(avatarButton)){
  avatarButton.classList.add('fundb-v262-header-avatar');
  header.insertBefore(avatarButton,header.firstChild);
 }
 // Add a clear session preview caption; do not create a running countdown or imply accrual.
 const reactor=shell.querySelector('#mining .fundb-mining-preview-ring');
 if(reactor&&!$('fundbV262ReactorCaption')){
  const cap=document.createElement('p');cap.id='fundbV262ReactorCaption';cap.className='muted';cap.style.cssText='text-align:center;font-weight:850;margin:-8px 0 16px';
  cap.textContent='Session Preview · Proposed 3.00 FUNDB / 24h · Not active';
  reactor.insertAdjacentElement('afterend',cap);
 }
 // Do not let the intro obscure the app longer than the requested 1.5 seconds.
 const intro=$('fundbIntro');
 if(intro&&!intro.dataset.v262Duration){
  intro.dataset.v262Duration='1';
  const tagline=intro.querySelector('p.muted');if(tagline)tagline.textContent='Learn • Participate • Build Together';
  const count=$('fundbIntroCount');if(count)count.hidden=true;
  const bar=$('fundbIntroBar');if(bar){bar.style.transition='width 1.35s ease';requestAnimationFrame(()=>bar.style.width='100%');}
 }
})();
