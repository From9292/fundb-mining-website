# MASTER PROMPT: FUNDB — WORLD-CLASS GLOBAL WEB3 MINING, AIRDROP & COMMUNITY ECOSYSTEM

**Purpose:** Redesign the EXISTING FundB Mining application imported from this repository. This is not a new app or a starter-template replacement.

**Primary experience reference:** Pi Network Mining app — use its clarity-first mining dashboard, simple persistent navigation, organised More/side menu, and easy-to-find profile experience as interaction inspiration. Do not copy Pi branding, logos, artwork, or exact proprietary assets. **Secondary visual reference:** https://fundb-orbit-base.base44.app

**Repository:** From9292/fundb-mining-website

## EXECUTION RULES — READ FIRST

1. Inspect the complete repository, project structure, entry points, HTML/CSS/JS, routes, assets, navigation, Appwrite integrations, and existing feature implementations before editing anything.
2. Produce an audit and staged implementation plan first. Identify working, incomplete, preview-only, and disconnected features separately.
3. Never claim to have inspected the Base44 reference if it cannot be accessed. If unavailable, report that and follow this specification.
4. Work ONLY on branch `fundb-bolt-orbit-redesign-staging`. Do not switch branches without explicit owner approval.
5. Never modify `fundb-production-hardening`, publish, deploy to production, merge a pull request, or change production settings.
6. Make small, reviewable commits and report the exact files changed.
7. If a requested visual change risks breaking existing functionality, preserve the functionality and report the limitation instead of replacing it.

## NON-NEGOTIABLE PRESERVATION

Preserve all existing working application features, pages, routes, DOM IDs, data attributes, event handlers, navigation keys, forms, database hooks, and user journeys.

In particular preserve:
- Appwrite authentication, configured email/Google sign-in, session restoration, profile synchronisation, profile photo upload/removal, password recovery, and sign-out.
- Existing Appwrite endpoint, project, database, tables/collections, attributes, permissions, user records, and backend functions. Do not change Appwrite configuration.
- Referral codes, inviter linking, referral counts, and referral logic.
- Mining state, timer, FUNDB balance display, and existing database hooks.
- Mission submissions, learning quiz, Guardian three-task verification, challenge handling, country selection, typed answers, and available speech behaviour.
- Existing translations and language-selection handlers.
- Wallet preview, WiFi Security, Media, Community, Settings, Whitepaper, Roadmap, Trust Center, Privacy Notice, Terms, Support, and every other existing page.
- Android WebView compatibility, PWA behaviour, and responsive mobile interactions.
- Android package IDs, signing configuration, release credentials, and all secrets.

Do not replace original working controls with fake visual buttons. If moving a control, reuse the original element and preserve its handler. Do not delete a page because it is secondary; place it in the More drawer if needed. Do not introduce a new backend, authentication provider, database, or paid service. Never expose API keys, private keys, passwords, tokens, or secrets in frontend code.

## VISUAL IDENTITY

Create a premium, globally credible Web3 fintech experience:
- Deep Obsidian black and matte charcoal surfaces.
- Sovereign Gold accents, approximately #F7D47A to #D49B35.
- Pure Emerald accents, approximately #10B981.
- High-contrast white/silver typography.
- Restrained gold/emerald gradients, subtle glow, refined borders, excellent spacing and hierarchy.
- Dark cards, modals, inputs, dropdowns, and menus.
- Consistent, meaningful icons and clear labels.
- Smooth restrained animation; respect prefers-reduced-motion and avoid performance-heavy effects.

Maintain existing theme functionality and theme-selection handlers, including Original, Purple, and Green & Ash where present. Do not remove a theme or break its behaviour.

## GLOBAL NAVIGATION AND APP SHELL

Create a clean mobile-first five-tab primary navigation:
1. Home
2. Mining
3. Missions
4. Media
5. Wallet

Use a premium fixed bottom navigation on mobile and a responsive arrangement on larger screens. Add a polished slide-out More drawer for all secondary pages. Keep every existing page reachable.

Use a consistent branded header with FundB identity, page title/back navigation where appropriate, existing language and notification controls, and More/menu control. Show the profile photo only on logged-in pages. The sign-in/register screen must remain a clean authentication screen without logged-in dashboard navigation.

## HOME AND CENTRAL MINING EXPERIENCE

Make the Mining dashboard the visual centre of the app. Create a prominent central Mining card/action with clear FundB identity, a large easy-to-tap Mining button, visible countdown/status, balance, strong contrast, and readable labels.

Arrange feature shortcuts around the perimeter/orbit of the central Mining experience. Use bold, recognisable round icon buttons or compact premium cards with clear names and meanings. They must navigate to their real existing destinations.

Orbiting shortcuts must:
- Never cover the Mining button, balance, or timer.
- Never overlap one another.
- Remain readable and easy to tap on narrow Android screens.
- Adapt to small phones, tablets, and desktop.
- Use restrained motion only; disable/reduce motion when requested by the device.

## HONEST BALANCE AND PRE-LAUNCH STATUS

Preserve this balance presentation:
**FUNDB $0.00**

Show:
**FUNDB · BNB Smart Chain testnet · no market price or cash value**

Keep the preview mining countdown at **24:00:00** where that is the existing preview state. Display existing metrics without inventing activity:
- Today: 0.00
- Daily check-ins: 0
- Ad progress: 0/10

Advertising progress must remain separate from FUNDB balance. Do not invent token prices, exchange listings, withdrawals, cash value, guaranteed rewards, mining payouts, or active blockchain transactions. Preserve the December 2028 token launch target in the existing Whitepaper; it is a target, not a guarantee. Do not change the Whitepaper target.

## ALL EXISTING PAGES

Give every existing page a consistent premium visual design while preserving its original purpose and interactions. This includes Home/Mining, Missions/Guardian AI, Learning/Quizzes, FundB Media, Community/Referrals, Profile/Settings, Wallet/Custody, WiFi Security, Whitepaper/About, Roadmap, Trust Center, Privacy Notice, Terms, Support, and all other existing sections.

Do not create duplicate pages, duplicate cards, or duplicate navigation destinations.

## WALLET AND CUSTODY PREVIEW

Create a professional FundB Wallet & Custody preview. Be explicit that FundB does not currently hold member funds, private keys, or recovery phrases unless the existing verified implementation proves otherwise. Do not activate deposits, withdrawals, transfers, or cash-out. Keep unavailable capabilities disabled or marked Coming Soon. Preserve existing read-only wallet information and controls.

## WIFI SECURITY

Create a polished WiFi Security page explaining the proposed partner-powered WiFi concept. Keep WiFi entitlements separate from FUNDB balance, mining, referrals, and wallet records. Do not claim internet access is active or that ads currently provide connectivity. Do not generate fake passes or entitlements. Provider-dependent features remain Coming Soon until a real provider and server-side verification exist.

## GUARDIAN AND MISSIONS

Keep Guardian within the signed-in Missions/Tasks experience, not as a second account system or blocking sign-in gate. Preserve the existing three-task verification flow, challenge handling, country selection, typed answers, and supported speech behaviour.

Do not invent successful AI verification. If a provider, quota, or voice service is unavailable, show a clear non-blocking message and retain supported fallback behaviour. Put prominent, readable, bold instructions on the Guardian verification page only, never on sign-in.

## MEDIA, LEARNING, AND COMMUNITY

Use a professional content-first layout for existing learning resources, guides, quizzes, and community features. Preserve working learning and quiz flows. Do not claim video hosting, streaming, creator monetisation, live calls, or user uploads are active unless the real provider integration exists and has been tested. Label disconnected capabilities Coming Soon.

## PROFILE AND SETTINGS

Create refined mobile-first Profile and Settings experiences. Preserve real name, username, photo upload/removal, referral code/counts, privacy/account settings, password recovery, language selection and translation support, existing themes, support, and sign-out.

Settings should be accessible from the account/profile area. Do not duplicate controls or break original handlers.

## MOBILE-FIRST QUALITY

Optimise Android phones first:
- No horizontal overflow, clipped labels, overlapping cards, or hidden controls.
- Adequate touch targets and mobile safe-area spacing.
- Readable typography and high contrast.
- Responsive narrow-phone, tablet, and desktop layouts.
- Fast loading, lightweight animations, and no unnecessary dependencies.
- No blocking popups or fake loading screens.
- Central Mining action remains visible and unobstructed.

## STAGED IMPLEMENTATION AND VALIDATION

After the audit and plan, implement in small stages:
1. Global design tokens, typography, surfaces, and reusable components.
2. App shell, header, five-tab navigation, More drawer, and responsive behaviour.
3. Home and central Mining dashboard with orbiting shortcuts.
4. Existing pages, Wallet/Custody, WiFi Security, Media, and Missions.
5. Profile and Settings.
6. Final responsive and integrity review.

After each stage:
- Run available JavaScript syntax, build, and lint checks.
- Check HTML/CSS integrity.
- Verify every navigation target exists.
- Compare original DOM IDs, data attributes, and handler references; explain any unavoidable differences before making them.
- Verify no existing page or feature was accidentally removed.
- Check narrow Android layouts and desktop.
- Report exact files changed, checks run, results, and outstanding issues.

A rendered page is not proof that Appwrite authentication, referrals, Guardian, missions, mining, wallet, or other backend features work. Do not claim those integrations are verified unless actually tested with appropriate test accounts and services. Never use or expose real user credentials.

## GITHUB AND RELEASE SAFETY

- Work only on `fundb-bolt-orbit-redesign-staging`.
- Never commit to `fundb-production-hardening`.
- Do not merge any PR or deploy/publish to production.
- Do not overwrite or blindly combine other staging branches or draft PRs.
- Do not alter Appwrite settings, user data, secrets, contracts, Android signing, or production deployment settings.
- Keep changes reviewable and report branch name, commit IDs, and files changed.

## REQUIRED FINAL REPORT

Provide:
1. Repository audit and implementation plan.
2. Pages and features preserved.
3. Visual changes completed.
4. Features still preview-only or disconnected.
5. Build, syntax, navigation, and integrity-check results.
6. Exact staging branch and commit details.
7. Remaining real-device Android tests.

**FINAL RULE: Make FundB exceptional without sacrificing even one existing working feature. Preserve functionality first and redesign the experience around it. Never publish, merge, or modify production without the owner's explicit approval.**


## PI-INSPIRED UNIFICATION CLARIFICATION (OWNER'S LATEST DIRECTION)

The owner wants FundB to feel like a professional, globally usable mining app with the simple, familiar interaction model of Pi Network Mining. Treat this as a full application-shell and information-architecture redesign, not a CSS-only recolour.

- Keep one sign-in/register experience only. After sign-in, show the unified FundB home/mining dashboard immediately.
- Keep five persistent primary destinations at the bottom on every signed-in page: Home, Mining, Earn, Media, Wallet.
- Move all other unique destinations into one well-organised More drawer/side menu. Do not show a second full row of 19 competing primary tabs.
- Keep the member profile photo in the signed-in app header. Profile and account settings are reached from that profile area.
- Make the central mining balance/status/timer the visual focus. Use an unmistakable circular mining emblem/action, with clear testnet and no-cash-value disclosure. Never imply mining or token rewards are active when they are disabled.
- Remove genuinely duplicated pages, duplicate navigation controls, duplicate cards and duplicate entry points only after proving they are duplicates. Do not delete unique feature pages or working functionality just to reduce the menu; relocate secondary pages into More.
- Keep Guardian as an optional in-app experience within Mining/Earn, never as a second sign-in or full-screen blocking gate.
- Preserve every existing Appwrite, referral, mining, mission, Media, profile, Android and PWA integration. Reuse existing handlers and IDs wherever possible.
- The target is a coherent Pi-inspired experience with FundB's own obsidian, gold and emerald identity—not a literal Pi clone.
