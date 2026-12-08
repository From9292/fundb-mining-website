(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const support = 'support@fundb.network';
  const languageOptions = [
    ['en','English'],['ha','Hausa'],['yo','Yoruba'],['ig','Igbo'],
    ['fr','French'],['es','Spanish'],['ar','Arabic'],['pt','Portuguese'],
    ['sw','Swahili'],['hi','Hindi'],['zh-CN','Chinese'],['de','German']
  ];
  const savedLanguageKey = 'fundb_language_preference_v2';

  function setLanguageOptions(select) {
    if (!select) return;
    const previous = select.value || localStorage.getItem(savedLanguageKey) || 'en';
    select.replaceChildren();
    languageOptions.forEach(([value,label]) => {
      const option = document.createElement('option');
      option.value = value; option.textContent = label; select.append(option);
    });
    select.value = languageOptions.some(([value]) => value === previous) ? previous : 'en';
  }

  function setStatusBanner() {
    const home = $('home');
    if (!home || $('fundbPreviewBanner')) return;
    const banner = document.createElement('div');
    banner.id = 'fundbPreviewBanner';
    banner.className = 'fundb-preview-banner';
    banner.setAttribute('role','status');
    banner.innerHTML = '<span>Preview Mode · BNB Smart Chain Testnet · Dec 2028 Target · No Cash Value</span><button type="button" aria-label="Dismiss preview notice">×</button>';
    banner.querySelector('button').addEventListener('click', () => {
      banner.hidden = true;
      try { sessionStorage.setItem('fundb_preview_banner_dismissed','1'); } catch (_) {}
    });
    try { banner.hidden = sessionStorage.getItem('fundb_preview_banner_dismissed') === '1'; } catch (_) {}
    home.prepend(banner);
  }

  function buildHeaderControls() {
    const header = document.querySelector('#appShell > header');
    if (!header || $('fundbHeaderControls')) return;
    const controls = document.createElement('div');
    controls.id = 'fundbHeaderControls';
    controls.className = 'fundb-header-controls';
    controls.innerHTML = '<span class="fundb-network-pill">● BSC Preview</span><select id="fundbHeaderLanguage" aria-label="Choose language"></select><button id="fundbNotificationsButton" type="button" aria-label="Open notifications" title="Notifications">♧</button>';
    const toggle = $('fundbMoreToggle');
    header.insertBefore(controls, toggle || null);
    $('fundbNotificationsButton').addEventListener('click', () => window.navigateTo('inbox'));
    setLanguageOptions($('fundbHeaderLanguage'));
    $('fundbHeaderLanguage').addEventListener('change', (event) => syncLanguage(event.target.value, 'header'));
  }

  function syncLanguage(value, source) {
    if (!languageOptions.some(([code]) => code === value)) return;
    try { localStorage.setItem(savedLanguageKey, value); } catch (_) {}
    const settings = $('fundbLanguageSelect');
    const header = $('fundbHeaderLanguage');
    if (settings && source !== 'settings') settings.value = value;
    if (header && source !== 'header') header.value = value;
    const status = $('fundbLanguageStatus');
    if (status) status.textContent = value === 'en'
      ? 'English selected. Original FundB interface language.'
      : languageOptions.find(([code]) => code === value)[1] + ' selected. Translation availability may vary; verify important legal and safety information.';
    if (settings && source !== 'settings') settings.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function repairLanguageSelector() {
    const settings = $('fundbLanguageSelect');
    if (!settings) return;
    setLanguageOptions(settings);
    const stored = (() => { try { return localStorage.getItem(savedLanguageKey) || 'en'; } catch (_) { return 'en'; } })();
    settings.value = languageOptions.some(([code]) => code === stored) ? stored : 'en';
    const header = $('fundbHeaderLanguage');
    if (header) header.value = settings.value;
    settings.addEventListener('change', (event) => syncLanguage(event.target.value, 'settings'));
  }

  function removePlaceholderFeatures() {
    const removeHeadings = [
      'Phone charging participation','Community spin wheel','Live streaming',
      'Audio & video calls','Car racing','Community chat lounge','Local community chat'
    ];
    document.querySelectorAll('#appShell .card, #appShell .item, #appShell .fbm-tile').forEach(node => {
      const text = (node.querySelector('h2,h3,strong')?.textContent || '').trim().toLowerCase();
      if (removeHeadings.some(heading => text.includes(heading.toLowerCase()))) node.remove();
    });
    const mediaTabs = document.querySelectorAll('#fundbMediaPlatform [data-fbm-panel]');
    mediaTabs.forEach(tab => {
      if (['explore','shorts','subscriptions','library','revenue'].includes(tab.dataset.fbmPanel)) tab.remove();
    });
    ['fbmPanelExplore','fbmPanelShorts','fbmPanelSubscriptions','fbmPanelLibrary','fbmPanelRevenue'].forEach(id => $(id)?.remove());
    document.querySelectorAll('#fundbMediaPlatform .fbm-panel').forEach(panel => {
      if (!['fbmPanelHome','fbmPanelUpload','fbmPanelChannel','fbmPanelStudio'].includes(panel.id)) panel.remove();
    });
    document.querySelectorAll('#appShell *').forEach(node => {
      if (node.children.length === 0 && /phone charging|spin wheel|car racing|live streaming|audio & video calls/i.test(node.textContent || '')) {
        const card = node.closest('.card,.item');
        if (card) card.remove();
      }
    });
  }

  function addMediaLearningAndCreator() {
    const media = $('media');
    if (!media || $('fundbMediaLearnHub')) return;
    const card = document.createElement('div');
    card.id = 'fundbMediaLearnHub';
    card.className = 'card fundb-learn-hub';
    card.innerHTML = '<div class="eyebrow">FundB Learn · Media</div><h2>Learn blockchain in plain language</h2><div class="fundb-learn-grid"><article><h3>What is a blockchain?</h3><p>A shared digital record that many computers help maintain. Transactions are grouped into blocks and linked together.</p></article><article><h3>Testnet vs. mainnet</h3><p>A testnet is for practice and development. Testnet tokens are not live assets and have no cash value.</p></article><article><h3>Protect your wallet</h3><p>Never share your seed phrase, private key, password or one-time code. FundB support will never ask for them.</p></article></div><div class="fundb-creator-prereg"><h3>Creator Channel Pre-Registration</h3><p>Register your interest locally. This saves a draft on this device only; it does not create a public channel.</p><label for="fundbCreatorName">Preferred channel name</label><input id="fundbCreatorName" maxlength="48" placeholder="Your channel name"><button id="fundbCreatorSave" type="button" class="secondary">Save pre-registration draft</button><p id="fundbCreatorStatus" class="muted" role="status"></p></div>';
    media.prepend(card);
    $('fundbCreatorSave').addEventListener('click', () => {
      const name = $('fundbCreatorName').value.trim();
      if (!name) { $('fundbCreatorStatus').textContent = 'Enter a preferred channel name first.'; return; }
      try { localStorage.setItem('fundb_creator_prereg_draft', JSON.stringify({name, savedAt:new Date().toISOString()})); $('fundbCreatorStatus').textContent = 'Draft saved on this device. Creator registration is not yet open.'; }
      catch (_) { $('fundbCreatorStatus').textContent = 'This browser could not save the draft.'; }
    });
  }

  function moveSignOutIntoSettings() {
    const signOut = $('logoutBtn');
    const settings = $('memberSettingsCard');
    if (!signOut || !settings || $('fundbSettingsSignOut')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'fundb-settings-signout';
    wrapper.innerHTML = '<h3>Sign out</h3><p class="muted">End your current FundB session on this device.</p>';
    signOut.id = 'fundbSettingsSignOut';
    signOut.textContent = 'Sign out of FundB';
    signOut.classList.add('fundb-signout-button');
    wrapper.append(signOut);
    settings.append(wrapper);
  }

  function makeTermsView() {
    const main = document.querySelector('#appShell main');
    if (!main || $('terms')) return;
    const section = document.createElement('section');
    section.id = 'terms'; section.hidden = true;
    section.innerHTML = '<div class="card"><div class="eyebrow">FundB legal information</div><h2>Terms of Use</h2><p class="muted">The full terms are provided in the official FundB Terms of Use document.</p><iframe title="FundB Terms of Use" src="./terms.html" loading="lazy" class="fundb-legal-frame"></iframe><p class="muted">If the document does not load, <a href="./terms.html" target="_blank" rel="noopener">open the Terms of Use separately</a>.</p></div>';
    const privacy = $('privacy');
    main.insertBefore(section, privacy || null);
    const drawer = $('fundbPrimaryMenu');
    if (drawer && !drawer.querySelector('[data-tab="terms"]')) {
      const button = document.createElement('button');
      button.type='button'; button.dataset.tab='terms'; button.textContent='Terms of Use';
      drawer.append(button);
    }
  }

  function installRouter() {
    const original = window.showTab;
    if (typeof original !== 'function') return;
    window.navigateTo = function(pageId) {
      const shell = $('appShell');
      if (!shell || shell.hidden || !$('authGate')?.hidden) return false;
      const target = $(pageId);
      if (!target || !target.matches('section')) return false;
      original(pageId);
      shell.querySelectorAll('main > section[id]').forEach(section => {
        section.hidden = section !== target;
        section.setAttribute('aria-hidden', String(section !== target));
      });
      document.querySelectorAll('#appShell [data-tab]').forEach(button => {
        const active = button.dataset.tab === pageId;
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current');
      });
      const footer = document.querySelector('#appShell .footer');
      if (footer) footer.hidden = true;
      document.body.dataset.fundbCurrentView = pageId;
      return true;
    };
    window.showTab = window.navigateTo;
    document.addEventListener('click', event => {
      const button = event.target.closest('#appShell [data-tab]');
      if (!button) return;
      const page = button.dataset.tab;
      if ($(page)) { event.preventDefault(); window.navigateTo(page); }
    }, true);
  }

  function fixGuardianCounter() {
    document.querySelectorAll('#guardianTaskNumber,[id*="guardianTask"]').forEach(node => {
      node.textContent = (node.textContent || '').replace(/Task\s*1\s*of\s*300/i,'Task 1 of 3').replace(/of\s*300\b/i,'of 3');
    });
    document.querySelectorAll('#guardianGate *').forEach(node => {
      if (node.children.length === 0) node.textContent = (node.textContent || '').replace(/Task\s*1\s*of\s*300/i,'Task 1 of 3');
    });
  }

  function fixSupportAddresses() {
    document.querySelectorAll('a[href^="mailto:"]').forEach(link => {
      const subject = link.href.includes('?') ? link.href.slice(link.href.indexOf('?')) : '';
      link.href = 'mailto:' + support + subject;
      if (/luckyutu9@gmail\.com/i.test(link.textContent)) link.textContent = support;
    });
    document.querySelectorAll('#appShell *').forEach(node => {
      if (node.children.length === 0 && /luckyutu9@gmail\.com/i.test(node.textContent || '')) node.textContent = node.textContent.replace(/luckyutu9@gmail\.com/gi, support);
    });
  }

  function init() {
    buildHeaderControls();
    repairLanguageSelector();
    setStatusBanner();
    removePlaceholderFeatures();
    addMediaLearningAndCreator();
    moveSignOutIntoSettings();
    makeTermsView();
    installRouter();
    fixGuardianCounter();
    fixSupportAddresses();
    document.querySelectorAll('#appShell main > section[id]').forEach(section => {
      if (section.id !== 'home') { section.hidden = true; section.setAttribute('aria-hidden','true'); }
    });
    const footer = document.querySelector('#appShell .footer');
    if (footer) footer.hidden = true;
    const originalShowSignedIn = window.showSignedIn;
    document.addEventListener('fundb-auth-ready', () => {
      if (!$('appShell')?.hidden) window.navigateTo('home');
    });
    document.addEventListener('click', event => {
      const link = event.target.closest('#appShell a[href^="mailto:"]');
      if (link && /luckyutu9@gmail\.com/i.test(link.href)) link.href = link.href.replace(/luckyutu9@gmail\.com/ig, support);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
  else init();
})();