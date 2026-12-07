/* FundB v2.6.2 — safe presentation refactor. Keeps all original IDs and app handlers. */
(()=>{'use strict';
 const $=id=>document.getElementById(id);
 function init(){
  const shell=$('appShell');if(!shell||shell.dataset.sovereignShellReady)return;shell.dataset.sovereignShellReady='1';
  // Consolidate the original How FundB Works content into the single About & Whitepaper page.
  const how=$('how'),paper=$('whitepaper');
  if(how&&paper&&!$('fundbAboutContent')){
   const wrap=document.createElement('div');wrap.id='fundbAboutContent';wrap.className='fundb-about-content';
   const title=document.createElement('h2');title.textContent='About FundB & How It Works';wrap.append(title);
   while(how.firstChild)wrap.append(how.firstChild);
   paper.prepend(wrap);how.hidden=true;how.style.display='none';how.setAttribute('aria-hidden','true');
  }
  // Preserve compatibility with older links that still request the former guide route.
  const originalShowTab=window.showTab;
  if(typeof originalShowTab==='function'&&!window.fundbSovereignShowTabWrapped){
   window.fundbSovereignShowTabWrapped=true;
   window.showTab=function(id){return originalShowTab(id==='how'?'whitepaper':id);};
  }
  // Keep one Buyback & Swap preview. Hide the duplicate reserve card without deleting its ID.
  const buybacks=[...shell.querySelectorAll('#wallet .fundb-buyback-card')];
  buybacks.slice(1).forEach(node=>{node.hidden=true;node.setAttribute('aria-hidden','true');});
  const duplicateReserve=$('fundbBuybackReserve');
  if(duplicateReserve){duplicateReserve.hidden=true;duplicateReserve.setAttribute('aria-hidden','true');}
  // Move detailed Mining and Wallet explanations into About & Whitepaper to keep action pages concise.
  const about=$('fundbAboutContent');
  if(about){
   const addInfoCard=(heading)=>{const card=document.createElement('div');card.className='card fundb-about-extra';const h=document.createElement('h3');h.textContent=heading;card.append(h);about.append(card);return card;};
   const mineDetails=$('mining')?.querySelector('details');
   if(mineDetails){const c=addInfoCard('Mining preview details');c.append(mineDetails);}
   const wallet=$('wallet'),walletInfo=addInfoCard('Wallet, custody and liquidity planning');
   const primaryBuyback=wallet?.querySelector('.fundb-buyback-card');
   if(primaryBuyback){
    const steps=primaryBuyback.querySelector('.fundb-buyback-steps');
    const stepTitle=steps?.previousElementSibling;
    if(stepTitle&&stepTitle.tagName==='H4')walletInfo.append(stepTitle);
    if(steps)walletInfo.append(steps);
   }
   if(wallet){
    [...wallet.querySelectorAll('.item')].forEach(item=>{
     const heading=item.querySelector('h3')?.textContent?.trim()||'';
     if(/custody and key protection|receive address|withdrawal address|transfer to another user/i.test(heading))walletInfo.append(item);
    });
    [...wallet.querySelectorAll(':scope > p.muted')].forEach(p=>{
     if(/before wallet activation/i.test(p.textContent||''))walletInfo.append(p);
    });
   }
   if(walletInfo.children.length===1)walletInfo.remove();
  }
  // Concise Creator & Platform Revenue card; update text only and retain all existing DOM nodes/listeners.
  const revenue=$('fbmPanelRevenue');
  if(revenue){
   const heading=revenue.querySelector('h3');
   const intro=revenue.querySelector('.item>p');
   const tiles=revenue.querySelector('.fbm-grid');
   const status=revenue.querySelector('.fbm-status');
   if(heading)heading.textContent='Creator & Platform Revenue';
   if(intro)intro.textContent='Creator payouts and FundB platform revenue are not active in this preview. Any future revenue model will be published transparently after provider approval, safety checks and payout safeguards.';
   if(tiles)tiles.hidden=true;
   if(status){status.hidden=true;}
  }
  // Hide unconfigured upload, creator-channel and studio forms; retain their IDs and handlers.
  ['fbmPanelUpload','fbmPanelChannel','fbmPanelStudio'].forEach(id=>{
   const p=$(id);if(p){p.hidden=true;p.setAttribute('aria-hidden','true');}
  });
  document.querySelectorAll('[data-fbm-panel="upload"],[data-fbm-panel="channel"],[data-fbm-panel="studio"]').forEach(b=>{b.hidden=true;b.setAttribute('aria-hidden','true');});
  const mediaInside=$('mediaInside');
  if(mediaInside&&!$('fundbComingSoonShowcase')){
   const card=document.createElement('section');card.id='fundbComingSoonShowcase';card.className='card';
   card.innerHTML='<div class="eyebrow">CREATOR EXPERIENCES</div><h2>More ways to create and connect</h2><div class="two"><article class="fundb-coming-tile"><b>Video Upload & Creator Studio</b><span>Publishing, creator profiles and moderation tools are being prepared.</span><em>Coming Soon</em></article><article class="fundb-coming-tile"><b>Live Streaming & Calls</b><span>Live rooms and audio/video calls require secure providers and safety controls.</span><em>Coming Soon</em></article></div>';
   const quiz=mediaInside.querySelector('.fundb-quiz-card');if(quiz)quiz.insertAdjacentElement('afterend',card);else mediaInside.append(card);
  }
  // Intercept only unconfigured media destinations. The existing 10-question quiz stays available.
  const mediaPanel=window.showFundBMediaPanel;
  if(typeof mediaPanel==='function'&&!window.fundbSovereignMediaWrapped){
   window.fundbSovereignMediaWrapped=true;
   window.showFundBMediaPanel=function(name){
    if(['upload','channel','studio'].includes(name)){
     mediaPanel('home');$('fundbComingSoonShowcase')?.scrollIntoView({behavior:'smooth',block:'start'});return;
    }
    return mediaPanel(name);
   };
  }
  // Keep the original five navigation controls, with the requested Missions label.
  const missions=shell.querySelector('.bottom-nav [data-tab="tasks"]');
  if(missions){const label=missions.querySelector('span:last-child');if(label)label.textContent='Missions';missions.setAttribute('aria-label','Missions');}
  // The hidden legacy guide stays addressable but is not a second visible page.
  how?.setAttribute('aria-hidden','true');
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();