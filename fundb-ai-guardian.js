/* FundB AI Guardian — accessible, voice-guided onboarding foundation.
 * This is a scripted local guide, not a conversational AI or identity verifier.
 * It does not collect passwords, OTPs, recovery phrases, private keys, biometrics,
 * or precise location. Country is an optional, self-selected preference.
 */
(() => {
  'use strict';

  const countries = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");

  const safeStorage = {
    get(key) {
      try { return window.localStorage ? window.localStorage.getItem(key) : null; }
      catch (_) { return null; }
    },
    set(key, value) {
      try { if (window.localStorage) window.localStorage.setItem(key, value); }
      catch (_) { /* Private browsing or storage restrictions: continue without persistence. */ }
    },
    remove(key) {
      try { if (window.localStorage) window.localStorage.removeItem(key); }
      catch (_) { /* Storage may be unavailable; continue without persistence. */ }
    }
  };

  function countryName(code) {
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
        return new Intl.DisplayNames([navigator.language || 'en'], {type:'region'}).of(code) || code;
      }
    } catch (_) { /* Fall back to the ISO code on older WebViews. */ }
    return code;
  }

  const styles = `
  #fundb-guardian{position:fixed;inset:0;z-index:99999;background:#08090eef;display:none;align-items:center;justify-content:center;padding:18px;font:15px system-ui;color:#fff}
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
  @media(prefers-reduced-motion:no-preference){#fundb-guardian .fg-avatar{animation:fg-glow 2.8s ease-in-out infinite alternate}@keyframes fg-glow{from{box-shadow:0 0 0 5px #e8b83e16}to{box-shadow:0 0 0 9px #e8b83e30}}}
  `;

  function mount() {
    if (document.getElementById('fundb-guardian')) return;

    const style = document.createElement('style');
    style.textContent = styles;
    document.head.appendChild(style);

    const root = document.createElement('div');
    root.id = 'fundb-guardian';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'fg-title');
    root.setAttribute('aria-describedby', 'fg-message');
    root.innerHTML = '<div class="fg-panel"><div class="fg-avatar" aria-hidden="true">F</div><h2 id="fg-title">FundB AI Guardian</h2><p id="fg-message">Welcome to FundB. I can guide you through the app using spoken instructions. You may select your current country to personalize the welcome, or continue without selecting one.</p><label for="fg-country">Your current country (optional)</label><select id="fg-country"><option value="">Continue without selecting a country</option></select><p class="fg-note">Country is self-selected. Network location can be inaccurate, especially with VPNs or while travelling. This choice does not verify identity.</p><div class="fg-actions"><button id="fg-speak" type="button" class="fg-secondary">Speak instructions</button><button id="fg-continue" type="button">Continue to FundB</button></div><p class="fg-note" id="fg-status" aria-live="polite">Voice availability depends on your browser and device settings. Written instructions are always available.</p></div>';

    document.body.appendChild(root);
    const select = root.querySelector('#fg-country');
    countries.forEach(code => {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = countryName(code);
      select.appendChild(option);
    });

    const saved = safeStorage.get('fundb_guardian_country');
    if (saved && countries.includes(saved)) select.value = saved;

    const message = root.querySelector('#fg-message');
    const status = root.querySelector('#fg-status');
    const speakButton = root.querySelector('#fg-speak');
    const continueButton = root.querySelector('#fg-continue');

    function speak() {
      if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') {
        status.textContent = 'Spoken guidance is not supported on this device. Please use the written instructions.';
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const country = select.value ? select.selectedOptions[0].textContent : '';
        const words = country
          ? 'Welcome to FundB. Your selected country is ' + country + '. I am your FundB guide. Please continue to your dashboard.'
          : 'Welcome to FundB. You can continue to your dashboard now.';
        const utterance = new window.SpeechSynthesisUtterance(words);
        utterance.lang = navigator.language || 'en-US';
        utterance.onend = () => { status.textContent = 'Spoken guidance finished.'; };
        utterance.onerror = () => { status.textContent = 'Voice playback is unavailable. Please use the written instructions.'; };
        window.speechSynthesis.speak(utterance);
        status.textContent = 'Speaking FundB onboarding guidance.';
      } catch (_) {
        status.textContent = 'Voice playback is unavailable. Please use the written instructions.';
      }
    }

    speakButton.addEventListener('click', speak);
    select.addEventListener('change', () => {
      if (select.value) {
        safeStorage.set('fundb_guardian_country', select.value);
        message.textContent = 'Thank you. Your selected country is ' + select.selectedOptions[0].textContent + '. I will use this selection in your FundB welcome message.';
      } else {
        safeStorage.remove('fundb_guardian_country');
        message.textContent = 'Welcome to FundB. You can continue without selecting a country.';
      }
    });

    continueButton.addEventListener('click', () => {
      root.style.display = 'none';
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) { /* Ignore unsupported speech engines. */ }
      }
    });

    root.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const controls = Array.from(root.querySelectorAll('select, button, [href], input, textarea, [tabindex]:not([tabindex="-1"])'))
        .filter(element => !element.disabled && element.getAttribute('aria-hidden') !== 'true');
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    root.style.display = 'flex';
    select.focus();
  }

  function onSignedIn() {
    mount();
    const root = document.getElementById('fundb-guardian');
    if (root) {
      root.style.display = 'flex';
      const select = root.querySelector('#fg-country');
      if (select) select.focus();
    }
  }

  function onSignedOut() {
    const root = document.getElementById('fundb-guardian');
    if (root) root.style.display = 'none';
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) { /* Ignore unavailable speech engines. */ }
    }
  }

  window.addEventListener('fundb:signed-in', onSignedIn);
  window.addEventListener('fundb:signed-out', onSignedOut);
  if (window.__fundbSignedIn) onSignedIn();
})();
