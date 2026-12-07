/* FundB v2.6.2 Settings presentation layer. Existing IDs and handlers are moved, never recreated. */
(() => {
'use strict';
const $=id=>document.getElementById(id);
const boot=()=>{
 const panel=$('memberSettingsCard');if(!panel||panel.dataset.settingsV262Ready)return;panel.dataset.settingsV262Ready='1';
 const make=(tag,cls,html)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(html!==undefined)n.innerHTML=html;return n;};
 const icons={
 palette:'<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.4-3.4 1.8 1.8 0 0 1 1.3-3.1H18a3 3 0 0 0 3-3c0-4.7-4-8.5-9-8.5Z"/><path d="M7.5 11h.01M10 7.5h.01M14 7.5h.01M17 10h.01"/></svg>',
 language:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>',
 lock:'<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/></svg>',
 users:'<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6m3-3h-6"/></svg>',
 shield:'<svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></svg>',
 wifi:'<svg viewBox="0 0 24 24"><path d="M5 9a11 11 0 0 1 14 0M8 12a7 7 0 0 1 8 0m-5 4h.01M2 6a16 16 0 0 1 20 0"/></svg>',
 book:'<svg viewBox="0 0 24 24"><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v18H6.5A2.5 2.5 0 0 0 4 22V4.5ZM4 18a2.5 2.5 0 0 1 2.5-2.5H20M8 6h8m-8 4h8"/></svg>',
 file:'<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8m-8 4h8"/></svg>',
 help:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.6 9a2.5 2.5 0 1 1 4.3 1.7c-1.1 1-1.9 1.4-1.9 3M12 17.5h.01"/></svg>',
 camera:'<svg viewBox="0 0 24 24"><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/></svg>'
 };
 const row=(key,title,sub,ico,tone)=>'<button type="button" class="set-row" data-open="'+key+'"><span class="set-icon '+(tone||'')+'">'+icons[ico]+'</span><span class="set-row-copy"><strong>'+title+'</strong><small>'+sub+'</small></span><span class="set-chevron">›</span></button>';
 const root=make('div','');root.id='fundbSettingsApp';
 root.innerHTML=
 '<div class="set-topbar"><button type="button" class="set-back" id="fundbSettingsBack" aria-label="Back to dashboard">‹</button><div class="set-title">Settings</div><span class="set-version">v2.6.2</span></div>'+
 '<section class="set-hero"><div class="set-identity"><div class="set-avatar-wrap" id="fundbSettingsAvatarSlot"></div><div class="set-identity-copy"><div class="set-display-name" id="fundbSettingsDisplayName">FundB Member</div><span class="set-username" id="fundbSettingsUsername">@username</span><br><button type="button" class="set-remove" id="fundbSettingsEditProfile">Edit profile details</button></div></div><div class="set-ref-chip"><div><small>YOUR INVITATION CODE</small><strong id="fundbSettingsReferralText">Loading…</strong></div><div id="fundbSettingsCopySlot"></div></div><div class="set-statuses"><span class="set-status"><i class="set-dot"></i><span id="fundbSettingsAppwriteStatus">Checking account connection</span></span><span class="set-status"><span style="color:#b59af5">✦</span> Guardian · 3-task practice</span></div></section>'+
 '<section class="set-group"><h3 class="set-group-title">01 · APPEARANCE & LANGUAGE</h3><div class="set-list"><div class="set-row" style="display:block"><div style="display:flex;align-items:center;gap:12px"><span class="set-icon gold">'+icons.palette+'</span><span class="set-row-copy"><strong>App Colour Theme</strong><small>Choose your FundB look</small></span></div><div class="set-theme-swatches" id="fundbSettingsThemeChoices"></div><div id="fundbSettingsThemeSource"></div></div>'+row('language','Language','Choose from Google Translate languages','language')+'</div></section>'+
 '<section class="set-group"><h3 class="set-group-title">02 · ACCOUNT, SECURITY & TEAM</h3><div class="set-list">'+row('profile','Edit Profile','Name, username and profile photo','users','purple')+row('security','Account & Password Recovery','Signed-in email and secure recovery','lock','green')+row('referral','Invitation & Referral Link','Share your code or link an inviter once','users','purple')+row('guardian','Guardian AI 3-Task Verification','Open or review the optional Guardian practice','shield','green')+row('connection','Connection & Wi-Fi Safety','HTTPS and browser connection check','wifi')+'</div></section>'+
 '<section class="set-group"><h3 class="set-group-title">03 · TRANSPARENCY & DOCUMENTATION</h3><div class="set-list">'+row('trust','FundB Trust Center','Live capability status and safety checklist','shield','gold')+row('whitepaper','Whitepaper & Roadmap','Whitepaper v1.3 · December 2028 target','book','gold')+row('privacy','Privacy Notice & Terms of Use','Data use, rights and deletion requests','file')+'</div></section>'+
 '<section class="set-group"><h3 class="set-group-title">04 · SUPPORT & SESSION</h3><div class="set-list">'+row('support','Help & Community Support','Official email and Telegram support','help')+'</div><div class="set-signout"><span class="set-icon red">'+icons.lock+'</span><strong>Sign Out</strong><span id="fundbSettingsLogoutSlot"></span></div></section>'+
 '<div class="set-footer">FundB Mining &amp; Media • Version 2.6.2 • BNB Smart Chain Testnet Preview</div>';
 panel.append(root);
 const drawers={};
 const drawer=(key,title)=>{const back=make('div','set-drawer-backdrop');back.dataset.drawer=key;back.hidden=true;const box=make('section','set-drawer');box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label',title);box.innerHTML='<div class="set-drawer-handle"></div><div class="set-drawer-head"><h2>'+title+'</h2><button type="button" class="set-drawer-close" aria-label="Close">×</button></div><div class="set-drawer-content" id="fundbSettingsDrawerContent_'+key+'"></div>';back.append(box);root.append(back);back.querySelector('.set-drawer-close').addEventListener('click',()=>close(key));back.addEventListener('click',e=>{if(e.target===back)close(key)});drawers[key]=back;return $('fundbSettingsDrawerContent_'+key);};
 const open=key=>{Object.values(drawers).forEach(d=>d.hidden=true);if(drawers[key]){drawers[key].hidden=false;document.body.style.overflow='hidden';drawers[key].querySelector('.set-drawer-close').focus();}};
 const close=key=>{if(drawers[key])drawers[key].hidden=true;if(!Object.values(drawers).some(d=>!d.hidden))document.body.style.overflow='';};
 const move=(node,target)=>{if(node&&target)target.append(node);};
 const profileDrawer=drawer('profile','Edit Profile'),securityDrawer=drawer('security','Account & Password Recovery'),referralDrawer=drawer('referral','Invitation & Referral Link'),connectionDrawer=drawer('connection','Connection & Wi-Fi Safety'),trustDrawer=drawer('trust','FundB Trust Center'),whitepaperDrawer=drawer('whitepaper','Whitepaper & Roadmap'),privacyDrawer=drawer('privacy','Privacy Notice & Terms'),supportDrawer=drawer('support','Help & Community Support'),languageDrawer=drawer('language','Choose Your Language');
 // Preserve the original profile/photo nodes and their listeners.
 const profile=$('memberProfileCard'),avatar=$('memberAvatarPreview'),photoLabel=profile?.querySelector('label[for="memberAvatarFile"]'),photoInput=$('memberAvatarFile'),removePhoto=$('removeMemberAvatarBtn'),fields=profile?.querySelector('.profile-fields');
 const avatarSlot=$('fundbSettingsAvatarSlot');
 if(avatarSlot&&avatar){const wrap=make('div','');wrap.style.position='relative';wrap.append(avatar);if(photoLabel){photoLabel.className='set-camera';photoLabel.setAttribute('aria-label','Change profile photo');photoLabel.innerHTML=icons.camera;wrap.append(photoLabel);}if(photoInput)wrap.append(photoInput);avatarSlot.append(wrap);if(removePhoto){removePhoto.className='set-remove';removePhoto.textContent='Remove';avatarSlot.append(removePhoto);}}
 if(fields)profileDrawer.append(fields);profile?.remove();
 // Native theme select remains the authority; visual cards trigger its existing change event.
 const themeCard=$('fundbThemeCard'),themeSelect=$('fundbThemeSelect'),themeSource=$('fundbSettingsThemeSource'),choices=$('fundbSettingsThemeChoices');
 if(themeCard&&themeSource){themeCard.classList.add('set-theme-source');themeCard.querySelector('label')?.setAttribute('hidden','');if(themeSelect){themeSelect.classList.add('set-native-control');themeSelect.setAttribute('aria-hidden','true');themeSelect.tabIndex=-1;}themeSource.append(themeCard);}
 [['original','FundB Original','Obsidian · Gold'],['purple','Purple','Lavender'],['green-ash','Green & Ash','Natural']].forEach(t=>{const b=make('button','set-theme-choice');b.type='button';b.dataset.theme=t[0];b.innerHTML='<span class="set-swatch '+t[0]+'"><i></i><i></i><i></i></span><b>'+t[1]+'</b><small>'+t[2]+'</small>';b.addEventListener('click',()=>{if(themeSelect){themeSelect.value=t[0];themeSelect.dispatchEvent(new Event('change',{bubbles:true}));refreshTheme();}});choices.append(b);});
 const refreshTheme=()=>{const current=themeSelect?.value||'original';root.querySelectorAll('.set-theme-choice').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===current)));};refreshTheme();themeSelect?.addEventListener('change',refreshTheme);
 // The existing full language list and Google Translate handler are retained.
 const languageBlock=$('fundbLanguageSettings'),languageSelect=$('fundbLanguageSelect');
 if(languageBlock)languageDrawer.append(languageBlock);
 if(languageSelect){languageSelect.classList.add('set-native-control');languageSelect.setAttribute('aria-hidden','true');languageSelect.tabIndex=-1;const search=make('input','set-search');search.type='search';search.placeholder='Search languages…';search.setAttribute('aria-label','Search languages');const list=make('div','set-language-list');list.setAttribute('role','list');const opts=Array.from(languageSelect.options).filter(o=>o.value);const render=q=>{list.replaceChildren();opts.filter(o=>(o.textContent+' '+o.value).toLowerCase().includes(q.toLowerCase().trim())).forEach(o=>{const b=make('button','set-language-option');b.type='button';b.textContent=o.textContent.replace(/^🌐\\s*/,'');b.disabled=o.disabled;b.setAttribute('aria-current',String(o.value===languageSelect.value));b.addEventListener('click',()=>{languageSelect.value=o.value;languageSelect.dispatchEvent(new Event('change',{bubbles:true}));render(search.value);});list.append(b);});};search.addEventListener('input',()=>render(search.value));languageDrawer.prepend(search);languageDrawer.append(list);render('');}
 // Move existing signed-in account controls; their IDs and registered Appwrite handlers stay intact.
 const signed=$('signedInPanel'),accountDetails=$('accountDetails'),refCode=$('refCode'),copyBtn=$('copyBtn'),existing=$('existingReferralCode'),apply=$('applyReferralBtn'),cloudRefStatus=$('cloudReferralStatus'),logout=$('logoutBtn');
 const recoveryEmail=$('settingsRecoveryEmail'),recoveryBtn=$('settingsSendRecoveryBtn');
 if(accountDetails){accountDetails.hidden=false;securityDrawer.prepend(accountDetails);}
 const recoveryBlock=recoveryEmail?.closest('.item');if(recoveryBlock)securityDrawer.append(recoveryBlock);
 if(refCode){const updateCode=()=>{$('fundbSettingsReferralText').textContent=refCode.textContent;};updateCode();new MutationObserver(updateCode).observe(refCode,{childList:true,subtree:true,characterData:true});}
 if(copyBtn){move(copyBtn,$('fundbSettingsCopySlot'));copyBtn.textContent='Copy';}
 if(existing||apply||cloudRefStatus){const block=make('div','set-referral-block');block.innerHTML='<div class="eyebrow">Link an inviter once</div><p class="muted">Only use this if your account has no inviter linked. Existing inviter links cannot be changed.</p>';if(cloudRefStatus)block.append(cloudRefStatus);if(existing)block.append(existing);if(apply)block.append(apply);referralDrawer.append(block);}
 if(logout)move(logout,$('fundbSettingsLogoutSlot'));
 // Relocate original full disclosures and forms into slide-up drawers; no long-form text is discarded.
 const moveSection=(id,target)=>{const sec=$(id);if(sec)Array.from(sec.children).forEach(n=>target.append(n));};
 moveSection('wifiSecurity',connectionDrawer);moveSection('trustCenter',trustDrawer);moveSection('whitepaper',whitepaperDrawer);moveSection('roadmap',whitepaperDrawer);moveSection('privacy',privacyDrawer);moveSection('support',supportDrawer);
 const terms=make('div','item');terms.innerHTML='<h3>Terms of Use</h3><p class="muted">Read the complete current Terms of Use.</p><a class="btn secondary" href="./terms.html" target="_blank" rel="noopener">Open Terms of Use</a>';privacyDrawer.append(terms);
 // Keep the remaining legacy explanatory rows present but out of the redesigned Settings view.
 Array.from(panel.children).forEach(n=>{if(n!==root)n.hidden=true;});
 // Refresh identity, referral and account state from existing live fields.
 const updateIdentity=()=>{const name=$('memberRealName')?.value||accountDetails?.textContent?.replace(/^Signed in as\\s*/,'').split(' · ')[0]||'FundB Member';const username=$('memberUsername')?.value?.replace(/^@/,'')||'';$('fundbSettingsDisplayName').textContent=name.trim()||'FundB Member';$('fundbSettingsUsername').textContent=username?'@'+username:'@username not set';if(refCode)$('fundbSettingsReferralText').textContent=refCode.textContent;};
 const refreshStatus=()=>{const t=($('cloudProfileStatus')?.textContent||'')+' '+($('authStatus')?.textContent||'');$('fundbSettingsAppwriteStatus').textContent=/loaded|connected/i.test(t)?'Appwrite Connected':(/could not|unavailable|failed/i.test(t)?'Connection needs attention':'Appwrite session status');updateIdentity();};
 updateIdentity();refreshStatus();$('memberRealName')?.addEventListener('input',updateIdentity);$('memberUsername')?.addEventListener('input',updateIdentity);$('saveMemberProfileBtn')?.addEventListener('click',()=>setTimeout(updateIdentity,500));
 const statusNode=$('cloudProfileStatus');if(statusNode)new MutationObserver(refreshStatus).observe(statusNode,{childList:true,subtree:true,characterData:true});
 const langRow=root.querySelector('[data-open="language"] .set-row-copy small');const updateLang=()=>{const o=languageSelect?.selectedOptions?.[0];if(langRow)langRow.textContent=o?o.textContent.replace(/^🌐\\s*/,''):'Choose a Google Translate language';};languageSelect?.addEventListener('change',updateLang);updateLang();
 $('fundbSettingsEditProfile').addEventListener('click',()=>open('profile'));
 root.querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',()=>{const k=b.dataset.open;if(k==='guardian'){const gate=$('guardianGate');if(gate){gate.hidden=false;gate.scrollTop=0;}else window.showTab?.('tasks');return;}open(k);}));
 $('fundbSettingsBack').addEventListener('click',()=>{panel.hidden=true;const toggle=$('toggleMemberSettingsBtn');if(toggle){toggle.setAttribute('aria-expanded','false');toggle.querySelector('.profile-settings-chevron').textContent='›';}window.showTab?.('home');});
 const toggle=$('toggleMemberSettingsBtn');if(toggle&&!toggle.dataset.settingsV262){toggle.dataset.settingsV262='1';toggle.addEventListener('click',()=>{if(!panel.hidden)refreshStatus();});}
 document.addEventListener('keydown',e=>{if(e.key==='Escape')Object.keys(drawers).forEach(close);});
 if(recoveryBtn)recoveryBtn.setAttribute('aria-label','Send password recovery email');
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();