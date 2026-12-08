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
    controls.innerHTML = '<span class="fundb-network-pill">● BSC Preview</span><select id="fundbHeaderLanguage" aria-label="Choose language"></select><button id="fundbNotificationsButton" type="button" aria-label="Open notifications" title="Notifications">🔔</button>';
    const toggle = $('fundbMoreToggle');
    const brand=header.querySelector('.brand'); const sub=header.querySelector('.sub'); if(brand) brand.textContent='FundB'; if(sub) sub.textContent='MINING · MEDIA';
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
    document.querySelectorAll('#appShell .fbm-charge-card, #fundbMediaPlatform .fbm-grid').forEach(node => node.remove());
    const removeHeadings = [
      'Phone charging participation','Community spin wheel','Live streaming',
      'Audio & video calls','Car racing','Community chat lounge','Local community chat','FundB Games'
    ];
    document.querySelectorAll('#appShell .card, #appShell .item, #appShell .fbm-tile').forEach(node => {
      const text = (node.querySelector('h2,h3,strong')?.textContent || '').trim().toLowerCase();
      if (removeHeadings.some(heading => text.includes(heading.toLowerCase()))) node.remove();
    });
    const mediaHero = document.querySelector('#fundbMediaPlatform .fbm-hero');
    if (mediaHero) { const heading=mediaHero.querySelector('h2'); const copy=mediaHero.querySelector('p'); if(heading) heading.textContent='FundB Learn & Creator Studio'; if(copy) copy.textContent='Explore plain-language blockchain learning, prepare a creator channel and save private drafts on this device. Public video publishing, feeds and creator payouts are not enabled in this preview.'; }
    const oldMediaLanguage = $('mediaLanguage');
    if (oldMediaLanguage) { oldMediaLanguage.closest('.card')?.remove(); const mediaInside=$('mediaInside'); if(mediaInside) mediaInside.hidden=false; }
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
        const card = node.closest('.fbm-charge-card,.card,.item,.fbm-tile');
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


  function buildEarnWorkspace() {
    const tasks = $('tasks');
    if (!tasks || $('fundbEarnWorkspace')) return;
    const missionCard = tasks.querySelector(':scope > .card');
    if (missionCard) missionCard.id = 'fundbEarnMissions';
    const launcher = $('guardianInlineCompletion')?.closest('.card') || $('guardianOpenBtn')?.parentElement;
    const guardianGate = $('guardianGate');
    $('guardianSignOutBtn')?.remove();
    guardianGate?.querySelectorAll('button').forEach(button => { if (button.textContent.trim() === 'Back to Mining') button.textContent = 'Close Guardian tasks'; });
    const workspace = document.createElement('div');
    workspace.id = 'fundbEarnWorkspace';
    workspace.innerHTML = '<div class="card"><div class="eyebrow">Earn · verified participation</div><h2>FundB Earn</h2><div class="fundb-earn-tabs" role="tablist" aria-label="Earn activities"><button type="button" role="tab" aria-selected="true" data-earn-tab="guardian">1. Guardian AI</button><button type="button" role="tab" aria-selected="false" data-earn-tab="quiz">2. Safety Quiz</button><button type="button" role="tab" aria-selected="false" data-earn-tab="missions">3. Community Missions</button></div><p class="muted">Guardian and quiz activities are learning and participation checks. They do not issue FUNDB or guarantee rewards.</p></div><div id="fundbEarnGuardian" class="fundb-earn-panel"></div><div id="fundbEarnQuiz" class="fundb-earn-panel" hidden></div><div id="fundbEarnMissionPanel" class="fundb-earn-panel" hidden></div>';
    tasks.prepend(workspace);
    const guardianPanel = $('fundbEarnGuardian');
    if (launcher) guardianPanel.append(launcher);
    if (guardianGate) guardianPanel.append(guardianGate);
    const missionPanel = $('fundbEarnMissionPanel');
    if (missionCard) missionPanel.append(missionCard);
    const quizQuestions = [
      ['A message says you must pay a fee to unlock mining rewards. What should you do?', ['Pay quickly','Ignore and report the message through official support','Send your password'], 1],
      ['Who should know your wallet seed phrase?', ['Only you','FundB support','Your online friends'], 0],
      ['What does a BNB Smart Chain testnet token represent?', ['Guaranteed money','A live mainnet asset','A development/testing asset with no cash value'], 2],
      ['A stranger asks for your one-time login code. What is safest?', ['Share it','Do not share it','Post it in a group'], 1],
      ['How can you check a FundB announcement?', ['Trust forwarded screenshots','Use official FundB channels and verify the domain','Click any shortened link'], 1],
      ['Does viewing an ordinary website advertisement earn FUNDB?', ['Yes, always','No; ordinary ads are separate','Only if you click it'], 1],
      ['What should you do before entering your password?', ['Check the website address and HTTPS','Disable phone security','Use a public shared device'], 0],
      ['A person promises guaranteed token profits. What is the right response?', ['Treat it as a warning sign','Send a deposit','Share your recovery phrase'], 0],
      ['What does a mission submission mean?', ['A guaranteed payment','A submission awaiting review','An on-chain transfer'], 1],
      ['If you suspect an account has been compromised, what should you do?', ['Share your password with a helper','Ignore it','Secure your email/password and contact official support'], 2]
    ];
    const quiz = $('fundbEarnQuiz');
    const form = document.createElement('div');
    form.className = 'card';
    form.innerHTML = '<div class="eyebrow">Digital safety · 10 questions</div><h2>FundB Safety Quiz</h2><p class="muted">Choose one answer for each question. This is a learning exercise saved in this browser only; it does not unlock tokens or rewards.</p>';
    quizQuestions.forEach((item, index) => {
      const field = document.createElement('fieldset');
      field.className = 'fundb-quiz-question';
      const legend = document.createElement('legend');
      legend.textContent = (index + 1) + '. ' + item[0];
      field.append(legend);
      item[1].forEach((answer, answerIndex) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = 'fundbQuiz' + index; input.value = String(answerIndex);
        label.append(input, document.createTextNode(' ' + answer));
        field.append(label);
      });
      form.append(field);
    });
    const submit = document.createElement('button');
    submit.type = 'button'; submit.className = 'primary'; submit.textContent = 'Check my answers';
    const result = document.createElement('p');
    result.className = 'muted'; result.setAttribute('role','status'); result.setAttribute('aria-live','polite');
    submit.addEventListener('click', () => {
      let score = 0, answered = 0;
      quizQuestions.forEach((item, index) => {
        const selected = form.querySelector('input[name="fundbQuiz' + index + '"]:checked');
        if (selected) { answered++; if (Number(selected.value) === item[2]) score++; }
      });
      if (answered !== quizQuestions.length) { result.textContent = 'Please answer all 10 questions before checking your result. You have answered ' + answered + ' of 10.'; return; }
      result.textContent = 'Your result: ' + score + ' / 10 correct. Review the explanations and try again if needed. This result is educational only; no reward is issued.';
      try { localStorage.setItem('fundb_safety_quiz_last_score', String(score)); } catch (_) {}
    });
    form.append(submit, result);
    quiz.append(form);
    workspace.querySelectorAll('[data-earn-tab]').forEach(button => {
      button.addEventListener('click', () => {
        const selected = button.dataset.earnTab;
        workspace.querySelectorAll('[data-earn-tab]').forEach(tab => tab.setAttribute('aria-selected', String(tab === button)));
        $('fundbEarnGuardian').hidden = selected !== 'guardian';
        $('fundbEarnQuiz').hidden = selected !== 'quiz';
        $('fundbEarnMissionPanel').hidden = selected !== 'missions';
      });
    });
    if (launcher && !launcher.querySelector('#guardianOpenBtn')) {
      const open = $('guardianOpenBtn');
      if (open) guardianPanel.append(open);
    }
  }


  function enhanceReferralWalletMining() {
    const referral = $('referral');
    const inviteInput = $('existingReferralCode');
    const applyInvite = $('applyReferralBtn');
    if (referral && inviteInput && applyInvite && !$('fundbInviterLinkPanel')) {
      const panel = document.createElement('div');
      panel.id = 'fundbInviterLinkPanel';
      panel.className = 'card';
      panel.innerHTML = '<h3>Link an inviter code</h3><p class="muted">Optional. Existing accounts can link an inviter only if no inviter is already recorded.</p>';
      const label = document.createElement('label'); label.htmlFor='existingReferralCode'; label.textContent='Inviter code';
      panel.append(label, inviteInput, applyInvite);
      referral.append(panel);
      const share = document.createElement('div');
      share.className='card'; share.innerHTML='<h3>Share FundB with your community</h3><div class="fundb-share-actions"><a id="fundbShareWhatsApp" target="_blank" rel="noopener">WhatsApp</a><a id="fundbShareTelegram" target="_blank" rel="noopener">Telegram</a><a id="fundbShareX" target="_blank" rel="noopener">X</a></div>';
      referral.append(share);
      const inviteUrl = () => {
        const code = ($('refCode')?.textContent || '').trim();
        return /^FB[A-Z0-9]{8}$/.test(code)
          ? location.origin + location.pathname + '?ref=' + encodeURIComponent(code)
          : '';
      };
      const message = 'Join FundB for free: learn, participate and follow the community roadmap.';
      const shareBuilders = {
        fundbShareWhatsApp: link => 'https://wa.me/?text=' + encodeURIComponent(message + ' ' + link),
        fundbShareTelegram: link => 'https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + encodeURIComponent(message),
        fundbShareX: link => 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(message) + '&url=' + encodeURIComponent(link)
      };
      Object.entries(shareBuilders).forEach(([id, build]) => {
        const anchor = $(id);
        anchor.addEventListener('click', event => {
          const link = inviteUrl();
          if (!link) {
            event.preventDefault();
            const status = $('cloudReferralStatus');
            if (status) status.textContent = 'Your invite link will be ready after your referral code loads.';
            return;
          }
          anchor.href = build(link);
        });
      });
    }
    const wallet=$('wallet');
    if(wallet && !$('fundbWalletReadiness')) {
      const readiness=document.createElement('div');
      readiness.id='fundbWalletReadiness'; readiness.className='card';
      readiness.innerHTML='<div class="eyebrow">BEP-20 readiness</div><h3>BNB Smart Chain · Chain ID 56</h3><p class="muted">Mainnet readiness only. No live FUNDB contract or active custody wallet is confirmed in this preview.</p><div class="fundb-wallet-status"><strong>Network target: BNB Smart Chain Mainnet</strong><span>Chain ID 56 · In development</span></div><div class="fundb-wallet-status"><strong>Seed phrase safety</strong><span>FundB will never ask you to enter or share a seed phrase or private key.</span></div><button id="fundbWalletSecurityLink" type="button" class="secondary">Open connection security checker</button>';
      wallet.prepend(readiness);
      $('fundbWalletSecurityLink').addEventListener('click',()=>window.navigateTo('wifiSecurity'));
    }
    const mining=$('mining');
    if(mining && !$('fundbMiningBreakdown')) {
      const breakdown=document.createElement('div');
      breakdown.id='fundbMiningBreakdown'; breakdown.className='card';
      breakdown.innerHTML='<div class="eyebrow">24-hour mining session</div><h3>Session breakdown</h3><div class="fundb-mining-row"><span>Base participation rate</span><strong>Not activated</strong></div><div class="fundb-mining-row"><span>Guardian boost</span><strong>0 · Not activated</strong></div><div class="fundb-mining-row"><span>Squad boost</span><strong>0 · Not activated</strong></div><div class="fundb-mining-row"><span>Rewarded-ad eligibility</span><strong>0 / 10 · Provider verification unavailable</strong></div><p class="muted">No rates or boosts are currently earning FUNDB. This breakdown is a readiness display, not a reward calculation.</p>';
      mining.prepend(breakdown);
    }
    const drawer=$('fundbPrimaryMenu');
    if(drawer) {
      const referralButton=drawer.querySelector('[data-tab="referral"]');
      if(referralButton) referralButton.textContent='Squad & Referrals';
      const roadmapButton=drawer.querySelector('[data-tab="roadmap"]');
      if(roadmapButton) roadmapButton.textContent='Global Roadmap';
      const supportButton=drawer.querySelector('[data-tab="support"]');
      if(supportButton) supportButton.textContent='Support & Legal';
    }
  }


  function createSettingsView() {
    const main=document.querySelector('#appShell main');
    const accountView=$('account');
    const settingsCard=$('memberSettingsCard');
    if(!main||!accountView||!settingsCard||$('settings')) return;
    const section=document.createElement('section');
    section.id='settings'; section.hidden=true;
    section.innerHTML='<div class="card"><div class="eyebrow">Your account · preferences</div><h2>Settings</h2><p class="muted">Manage your FundB appearance, profile, language and account security here.</p></div>';
    section.append(settingsCard);
    settingsCard.hidden=false;
    const oldLauncher=accountView.querySelector('.profile-settings-launch-wrap');
    if(oldLauncher) {
      const open=document.createElement('button');
      open.type='button'; open.className='primary'; open.textContent='Open Settings';
      open.addEventListener('click',()=>window.navigateTo('settings'));
      oldLauncher.replaceWith(open);
    }
    const privacy=$('privacy');
    main.insertBefore(section,privacy||null);
    const drawer=$('fundbPrimaryMenu');
    if(drawer&&!drawer.querySelector('[data-tab="settings"]')) {
      const button=document.createElement('button');
      button.type='button'; button.dataset.tab='settings'; button.textContent='Settings';
      drawer.append(button);
    }
  }


  function polishProjectViews() {
    const referral=$('referral');
    const counts=$('cloudReferrals')?.closest('.grid');
    if(referral&&counts&&!referral.querySelector('.fundb-referral-counts')) {
      counts.classList.add('fundb-referral-counts');
      referral.insertBefore(counts, referral.querySelector('#fundbInviterLinkPanel')||null);
    }
    const whitepaper=$('whitepaper');
    const paperCard=whitepaper?.querySelector('.card');
    if(paperCard&&!paperCard.querySelector('details.fundb-paper-chapter')) {
      const children=[...paperCard.children];
      let firstChapter=true;
      for(let i=0;i<children.length;i++) {
        const heading=children[i];
        if(heading.tagName!=='H3') continue;
        const details=document.createElement('details');
        details.className='fundb-paper-chapter';
        details.open=firstChapter;
        firstChapter=false;
        const summary=document.createElement('summary');
        summary.textContent=heading.textContent;
        details.append(summary);
        const moved=[];
        let next=heading.nextElementSibling;
        while(next&&next.tagName!=='H3') { const after=next.nextElementSibling; moved.push(next); details.append(next); next=after; }
        heading.replaceWith(details);
        i+=moved.length;
      }
    }
    const trust=$('trustCenter');
    const statusCard=[...(trust?.querySelectorAll('.card')||[])].find(card=>card.querySelector('h2')?.textContent.includes('Live capability status'));
    if(statusCard&&!statusCard.querySelector('.fundb-capability-table')) {
      const items=[...statusCard.querySelectorAll(':scope > .item')];
      const table=document.createElement('table');
      table.className='fundb-capability-table';
      table.innerHTML='<caption>Current capability status · preview</caption><thead><tr><th scope="col">Capability</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead><tbody></tbody>';
      const body=table.querySelector('tbody');
      items.forEach(item=>{
        const row=document.createElement('tr');
        const name=item.querySelector('h3')?.textContent.trim()||'Capability';
        const status=item.querySelector('.pill')?.textContent.trim()||'Status not reported';
        const description=item.querySelector('p')?.textContent.trim()||'';
        [name,status,description].forEach(value=>{const cell=document.createElement('td');cell.textContent=value;row.append(cell);});
        body.append(row); item.remove();
      });
      statusCard.append(table);
    }
    const home=$('home');
    if(home&&!$('fundbEcosystemAnnouncement')) {
      const announcement=document.createElement('div');
      announcement.id='fundbEcosystemAnnouncement'; announcement.className='card';
      announcement.innerHTML='<div class="eyebrow">FundB ecosystem update</div><h2>Building toward December 2028</h2><p class="muted">Follow the official roadmap as FundB develops its learning, community and BNB Smart Chain ecosystem. December 2028 is a target, not a guaranteed launch date.</p><button type="button" class="secondary" id="fundbRoadmapShortcut">Explore the global roadmap</button>';
      home.append(announcement);
      $('fundbRoadmapShortcut').addEventListener('click',()=>window.navigateTo('roadmap'));
    }
  }

  function init() {
    buildHeaderControls();
    repairLanguageSelector();
    setStatusBanner();
    removePlaceholderFeatures();
    addMediaLearningAndCreator();
    buildEarnWorkspace();
    enhanceReferralWalletMining();
    createSettingsView();
    polishProjectViews();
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