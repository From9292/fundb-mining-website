/* FundB AI Guardian — accessible voice-guided onboarding foundation.
 * This is a local, scripted guide, not an AI identity verifier.
 * No passwords, OTPs, recovery phrases, precise location, or biometrics are collected.
 */
(() => {
  'use strict';
  const countries = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
  const display = new Intl.DisplayNames([navigator.language || 'en'], {type:'region'});
  const styles = `
  #fundb-guardian{position:fixed;inset:0;z-index:99999;background:#08090eeF;display:none;align-items:center;justify-content:center;padding:18px;font:15px system-ui;color:#fff}
  #fundb-guardian .fg-panel{width:min(100%,480px);max-height:90vh;overflow:auto;background:linear-gradient(145deg,#211b10,#101217);border:1px solid #8d6c2b;border-radius:22px;padding:22px;box-shadow:0 20px 70px #000b}
  #fundb-guardian .fg-avatar{width:76px;height:76px;margin:0 auto 12px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#ffe9a8,#bd8420 55%,#34220a);color:#1b1408;font-size:34px;font-weight:900;box-shadow:0 0 0 6px #e8b83e20}
  #fundb-guardian h2{text-align:center;color:#ffe39a;margin:6px 0}
  #fundb-guardian p{color:#d0c9b9;line-height:1.55;font-size:13px}
  #fundb-guardian label{display:block;margin:14px 0 6px;color:#ffe39a}
  #fundb-guardian select{width:100%;padding:13px;border-radius:10px;background:#090a0e;color:#fff;border:1px solid #6b5423}
  #fundb-guardian .fg-actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:16px}
  #fundb-guardian button{flex:1;min-width:110px;border:0;border-radius:10px;padding:12px;font-weight:800;background:#e8b83e;color:#171107}
  #fundb-guardian button.fg-secondary{background:#29251e;color:#ffe39a;border:1px solid #6b5423}
  #fundb-guardian .fg-note{font-size:11px;color:#aaa}
  `;
  function mount(){
    if(document.getElementById('fundb-guardian')) return;
    const style=document.createElement('style');style.textContent=styles;document.head.appendChild(style);
    const root=document.createElement('div');root.id='fundb-guardian';root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-labelledby','fg-title');
    root.innerHTML='<div class="fg-panel"><div class="fg-avatar" aria-hidden="true">F</div><h2 id="fg-title">FundB AI Guardian</h2><p id="fg-message">Welcome to FundB. I can guide you through the app using spoken instructions. Choose your current country to personalize the welcome.</p><label for="fg-country">Your current country</label><select id="fg-country"><option value="">Choose your country</option></select><p class="fg-note">Country is self-selected. Network location can be inaccurate, especially with VPNs or while travelling. This choice does not verify identity.</p><div class="fg-actions"><button id="fg-speak" type="button" class="fg-secondary">Speak instructions</button><button id="fg-continue" type="button">Continue to FundB</button></div><p class="fg-note" id="fg-status" aria-live="polite">Voice availability depends on your browser and device settings. Text instructions are always available.</p></div>';
    document.body.appendChild(root);
    const select=root.querySelector('#fg-country');
    countries.forEach(code=>{const option=document.createElement('option');option.value=code;option.textContent=display.of(code)||code;select.appendChild(option);});
    const saved=localStorage.getItem('fundb_guardian_country');
    if(saved && countries.includes(saved)) select.value=saved;
    const message=root.querySelector('#fg-message');
    function speak(){
      if(!('speechSynthesis' in window)){root.querySelector('#fg-status').textContent='Spoken guidance is not supported here. Please use the written instructions.';return;}
      window.speechSynthesis.cancel();
      const country=select.selectedOptions[0]?.textContent;
      const utterance=new SpeechSynthesisUtterance(country && select.value ? 'Welcome to FundB. Your selected country is '+country+'. I am your FundB guide. Please continue to your dashboard.' : 'Welcome to FundB. Please choose your current country, then continue.');
      utterance.lang=navigator.language||'en-US';
      window.speechSynthesis.speak(utterance);
      root.querySelector('#fg-status').textContent='Speaking FundB onboarding guidance.';
    }
    root.querySelector('#fg-speak').addEventListener('click',speak);
    select.addEventListener('change',()=>{if(select.value){localStorage.setItem('fundb_guardian_country',select.value);message.textContent='Thank you. Your selected country is '+select.selectedOptions[0].textContent+'. I will use this preference to personalize future guidance.';}});
    root.querySelector('#fg-continue').addEventListener('click',()=>{if(!select.value){root.querySelector('#fg-status').textContent='Please select your current country or choose later by selecting a country now.';select.focus();return;}root.style.display='none';if('speechSynthesis'in window)window.speechSynthesis.cancel();});
    root.style.display='flex';
  }
  function onSignedIn(){mount();const root=document.getElementById('fundb-guardian');if(root)root.style.display='flex';}
  window.addEventListener('fundb:signed-in',onSignedIn);
  if(window.__fundbSignedIn) onSignedIn();
})();
