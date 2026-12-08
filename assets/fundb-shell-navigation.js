/* FundB Orbit shell navigation — additive layer.
   Builds the persistent five-tab bottom navigation (Home, Mining, Earn, Media,
   More) plus a "More" drawer listing every existing page. Reuses the page's
   global showTab(); it never redefines or wraps application logic, never
   mutates IDs, handlers or data-tab keys. */
(() => {
  if (window.__fundbShellNavReady) return;
  window.__fundbShellNavReady = true;

  const TAB_META = {
    home: ['⌂', 'Home', 'FundB dashboard: balance, mining status and daily overview'],
    stats: ['▥', 'Stats', 'View your mining activity and account statistics'],
    rankings: ['♛', 'Rankings', 'See community leaderboard positions'],
    passport: ['▣', 'Passport', 'View your FundB member passport'],
    media: ['▶', 'Media', 'Explore FundB videos and community media'],
    mining: ['⛏', 'Mining', 'Read mining status, eligibility and participation details'],
    wallet: ['◈', 'Wallet', 'View wallet information; custody functions are not yet activated'],
    wifiSecurity: ['⌁', 'Wi-Fi', 'Check connection and device security information'],
    tasks: ['✓', 'Earn', 'Explore available missions and submit eligible tasks'],
    inbox: ['✉', 'Inbox', 'View messages and account notifications'],
    support: ['?', 'Support', 'Get help or contact FundB support'],
    referral: ['↗', 'Invite', 'View your referral code and invitation information'],
    how: ['ⓘ', 'Guide', 'Learn how FundB works and how to get started'],
    whitepaper: ['▤', 'Whitepaper', 'Read the FundB project overview and documentation'],
    account: ['♙', 'Account', 'Manage your profile and account settings'],
    gettingStarted: ['➜', 'Get Started', 'Follow the new-member setup and introduction'],
    privacy: ['▣', 'Privacy', 'Read privacy information and available controls'],
    trustCenter: ['✓', 'Trust Center', 'Review FundB safety and trust information'],
    roadmap: ['⌖', 'Roadmap', 'Explore planned FundB development milestones']
  };

  /* ---- 1. Persistent five-tab bottom navigation ----------------------- */
  const TABS = [
    { key: 'home', label: 'Home', icon: '⌂', title: 'Go to the FundB dashboard' },
    { key: 'mining', label: 'Mining', icon: '⛏', title: 'Open the mining programme page' },
    { key: 'tasks', label: 'Earn', icon: '✦', title: 'Explore missions and earn by participating' },
    { key: 'media', label: 'Media', icon: '◎', title: 'Open FundB Media' },
    { key: 'more', label: 'More', icon: '☰', title: 'All FundB pages and settings' }
  ];

  const ensureNav = () => {
    let nav = document.querySelector('nav.bottom-nav.fundb-shell-nav');
    if (nav) return nav;
    nav = document.createElement('nav');
    nav.className = 'bottom-nav fundb-shell-nav';
    nav.setAttribute('aria-label', 'FundB quick navigation');
    TABS.forEach(t => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.tab = t.key;
      b.dataset.fundbShell = t.key;
      b.setAttribute('aria-label', t.title);
      b.title = t.title;
      const icon = document.createElement('span');
      icon.className = 'nav-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = t.icon;
      const label = document.createElement('span');
      label.textContent = t.label;
      b.append(icon, label);
      nav.append(b);
    });
    document.body.append(nav);
    return nav;
  };

  /* ---- 2. More drawer -------------------------------------------------- */
  const ensureDrawer = () => {
    if (document.getElementById('fundbMoreDrawer')) return;
    const overlay = document.createElement('div');
    overlay.id = 'fundbMoreOverlay';
    overlay.hidden = true;
    const drawer = document.createElement('div');
    drawer.id = 'fundbMoreDrawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-label', 'All FundB pages');
    drawer.hidden = true;

    const head = document.createElement('div');
    head.className = 'fundb-more-head';
    const title = document.createElement('span');
    title.className = 'fundb-more-title';
    title.textContent = 'All FundB pages';
    const close = document.createElement('button');
    close.type = 'button';
    close.id = 'fundbMoreClose';
    close.className = 'fundb-more-close';
    close.setAttribute('aria-label', 'Close menu');
    close.textContent = '✕';
    head.append(title, close);

    const grid = document.createElement('div');
    grid.className = 'fundb-more-grid';
    grid.id = 'fundbMoreGrid';

    drawer.append(head, grid);
    document.body.append(overlay, drawer);

    overlay.addEventListener('click', closeDrawer);
    close.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeDrawer();
    });
  };

  const buildDrawerItems = () => {
    const grid = document.getElementById('fundbMoreGrid');
    if (!grid || grid.children.length) return;
    Object.entries(TAB_META).forEach(([key, [icon, label, desc]]) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'fundb-more-item';
      item.dataset.tab = key;
      item.setAttribute('aria-label', label + '. ' + desc);
      const chip = document.createElement('span');
      chip.className = 'fundb-more-icon';
      chip.setAttribute('aria-hidden', 'true');
      chip.textContent = icon;
      const text = document.createElement('span');
      text.textContent = label;
      item.append(chip, text);
      grid.append(item);
    });
  };

  /* ---- 3. Drawer open/close + active-state sync ------------------------ */
  const openDrawer = () => {
    const drawer = document.getElementById('fundbMoreDrawer');
    const overlay = document.getElementById('fundbMoreOverlay');
    if (!drawer || !overlay) return;
    buildDrawerItems();
    drawer.hidden = false;
    overlay.hidden = false;
    requestAnimationFrame(() => {
      drawer.classList.add('open');
      overlay.classList.add('open');
    });
    document.getElementById('fundbMoreClose')?.focus();
  };
  const closeDrawer = () => {
    const drawer = document.getElementById('fundbMoreDrawer');
    const overlay = document.getElementById('fundbMoreOverlay');
    if (!drawer || !overlay) return;
    drawer.classList.remove('open');
    overlay.classList.remove('open');
    setTimeout(() => { drawer.hidden = true; overlay.hidden = true; }, 260);
  };

  /* ---- 4. Wire navigation behaviour ------------------------------------ */
  const wire = () => {
    const nav = ensureNav();
    const show = window.showTab;
    if (typeof show !== 'function') return false;
    nav.addEventListener('click', e => {
      const btn = e.target.closest('button[data-fundb-shell]');
      if (!btn) return;
      const key = btn.dataset.fundbShell;
      if (key === 'more') { openDrawer(); return; }
      closeDrawer();
      show(key);
    });
    document.addEventListener('click', e => {
      const item = e.target.closest('#fundbMoreDrawer .fundb-more-item');
      if (!item) return;
      closeDrawer();
      show(item.dataset.tab);
    });
    document.addEventListener('fundb-tab-changed', e => {
      const id = e.detail?.tab;
      document.querySelectorAll('.bottom-nav button[data-fundb-shell]').forEach(b => {
        b.classList.toggle('active', b.dataset.fundbShell === id);
      });
      document.querySelectorAll('.fundb-more-item[data-tab]').forEach(i => {
        i.classList.toggle('active', i.dataset.tab === id);
      });
      if (id !== 'more') closeDrawer();
    });
    return true;
  };

  const boot = () => {
    ensureDrawer();
    if (wire()) return;
    /* showTab is defined on window by the page's inline script; if this module
       runs before it, wait for the auth-ready signal or retry briefly. */
    let tries = 0;
    const wait = setInterval(() => {
      tries++;
      if (wire()) { clearInterval(wait); return; }
      if (tries > 40) clearInterval(wait);
    }, 100);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
