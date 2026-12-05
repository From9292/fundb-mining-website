# FundB Free Wi-Fi — Partner Pilot Design

Status: design only. No Wi-Fi service, ad reward, provider contract, router integration, or user entitlement is active.

## Product decision

Build FundB Free Wi-Fi as a partner-hotspot service. FundB does not create internet connectivity itself. A participating ISP/hotspot operator supplies the connection and enforces session access through a supported controller, RADIUS integration, or secure provider API.

Launch with a small Nigeria pilot, prove unit economics and session enforcement, then expand country by country. Do not advertise global coverage until live partner coverage exists in each location.

## User offer

- Option A: complete 3 qualifying rewarded ad views to receive one 3-hour Wi-Fi pass.
- Option B: complete 6 qualifying rewarded ad views to receive one 6-hour Wi-Fi pass.
- One pass total per account per daily eligibility window: the user chooses A or B, not both. No stacking or transfer.
- Timer starts when the hotspot controller confirms successful connection/authorization, not when the first ad is watched.
- One active pass/device session at a time. Pass is bound to the signed-in FundB account and registered device.
- FundB logout, account suspension, expiry, or provider disconnect revokes authorization. App force-close alone is not a reliable logout signal; controller expiry remains authoritative.
- Define the daily reset as 00:00 UTC for the first pilot and display the user's local equivalent. Server-side enforcement only.
- Clearly disclose the participating hotspot name, location, duration, any speed/data/fair-use limits, privacy terms, and that availability depends on partner coverage before ads are shown.

## Advertising and policy safeguards

- Never grant a pass because a user tapped a button, watched only part of an ad, or triggered a client-only callback.
- Use a server-issued one-time session nonce and Google's signed server-side verification callback; verify signature, ad unit, reward values, timestamp, and unique transaction ID; reject replayed callbacks.
- Do not claim Google endorses FundB's reward. FundB is responsible for fulfillment.
- Do not assume the existing AdMob rewarded unit can unlock a partner's external hotspot. Google's AdMob reward policy says rewarded items/services must be redeemable within the publisher's own platform, website, or app; therefore AdMob must remain excluded from Wi-Fi passes unless Google confirms this exact third-party-connectivity reward in writing.
- Preferred Google route to investigate: Google Ad Manager rewarded ads for web on the provider's Wi-Fi connection splash page. Google's official setup guidance explicitly names airport Wi-Fi access as an example reward and describes server-side verification. This is a separate product/account and is not automatically enabled by an AdMob account. Confirm account eligibility, inventory access, policy compliance, serving availability, and provider captive-portal integration before any implementation or promise.
- If Google Ad Manager is unavailable or does not approve the proposed setup, use a separately contracted ad/reward provider whose written terms permit connectivity rewards; do not substitute AdSense display ads or ordinary AdMob ads.
- Keep ordinary in-app AdMob inventory separate from Wi-Fi pass rewards. Do not force ads, mislead users, or block normal app use when a user declines.
- Do not use production ad traffic or fake/test completions to estimate earnings.

## Revenue and partner economics

FundB may earn advertising revenue only from valid monetized impressions/clicks as reported by the ad platform; revenue is variable and not guaranteed. A completed rewarded view is not a fixed payment to FundB.

Before opening a location, calculate:
1. Net advertising revenue per eligible pass cohort using actual country-level reporting.
2. Provider wholesale cost per session, including bandwidth, installation, equipment, support, and taxes.
3. Payment/settlement, fraud, customer support, and platform operating costs.
4. A reserve for low fill rates, invalid traffic adjustments, and provider outages.

Open a location only when conservative measured revenue can cover provider costs and operating reserves. Negotiate a written partner agreement with service levels, usage limits, privacy/security duties, settlement terms, outage handling, and termination rights. Do not promise a revenue share or unlimited data until measured economics support it.

## Technical architecture

1. FundB app presents coverage lookup and pass choices; it must not claim Wi-Fi is available outside partner coverage.
2. Backend creates an ad-session record with account ID, device binding, selected pass, nonce, expiry window, and idempotency state.
3. Native app or captive portal shows the eligible opt-in ad format.
4. Backend validates provider ad SSV and records each unique verified transaction.
5. When the required count is reached, backend issues a short-lived, signed authorization to the partner controller.
6. Partner controller authenticates the device and starts the session timer. Its own expiry and disconnect controls are authoritative.
7. Backend records start/end/revocation events and displays remaining time in FundB.
8. Logout triggers revocation; scheduled reconciliation handles missed logout events, device disconnects, and expired passes.
9. Keep Wi-Fi records in separate tables/collections and separate service permissions. Never write to mining, FUNDB balances, wallet, referrals, profile points, or transaction history.

## Security, privacy, and abuse prevention

- Verify account session and device binding on every entitlement action.
- Enforce one pass per account/day and one active session with atomic server-side writes.
- Validate signed callbacks and unique transaction IDs; rate-limit and audit all endpoints.
- Never store Wi-Fi passwords in the app or expose provider API credentials to clients.
- Minimize location and device data; disclose collection and retention; do not collect precise location unless required for hotspot discovery and consented.
- Provide clear disconnect, logout, and support controls.
- Avoid intrusive device fingerprinting. Use a documented, privacy-reviewed device binding approach.

## Rollout gates

### Gate 1 — partner discovery
Identify at least one Nigeria-based ISP/hotspot operator whose controller supports a documented API, RADIUS, or equivalent session control. Obtain written pilot pricing and coverage details.

### Gate 2 — sandbox integration
Use a test hotspot and test ad units. Verify pass issuance, duplicate callback rejection, one-pass daily limit, 3/6-hour expiry, logout revocation, controller disconnect, reconnect behavior, and outage recovery.

### Gate 3 — policy and economics
Confirm the correct Google ad product and policy treatment in writing where needed. Run a controlled pilot and compare actual net revenue with actual provider costs.

### Gate 4 — limited public launch
Only enable locations that have passed all gates. Show coverage accurately and provide a no-ad/no-Wi-Fi alternative for users who decline ads.

## Explicit non-goals

- No free internet on every mobile network or outside participating hotspots.
- No VPN/proxy trick to bypass mobile data charges.
- No claim of worldwide coverage before partner deployment.
- No production Wi-Fi pass issuance until a real provider controller is connected and tested.
- No changes to existing FundB mining, rewards, wallet, referrals, or Guardian functionality as part of this design phase.


## Nigeria pilot partner pipeline — research and outreach status (4 December 2026)

These are prospects, not confirmed partners. Public ISP listings and marketing claims do not establish live public-hotspot coverage, site authorization, or controller integration. Outreach status below reflects the messages actually sent; no provider has accepted or been contracted.

### Priority 1: DISC Media & Telecoms Ltd (Asaba, Delta)

- The NCC's published individual licensee listing shows DISC Media & Telecoms Ltd as an ISP in Asaba, Delta, with the listed ISP licence period 1 September 2025 to 31 August 2030.
- The company publicly describes fibre broadband, data networking, and tailored ISP packages.
- Public contact details: 02056340003 / 02056340004 / 02056340005; support@dmtelecoms.com; 1 Barr and Mrs C. I. Okonye Street, Asaba, Delta State.
- First prospect to approach because its current NCC listing and published business contact details are independently discoverable. This does not establish that it offers public hotspots or supports RADIUS/captive portal APIs.

### Priority 2: NISI Technologies Ltd (Warri/Udu, Delta)

- The NCC register lists NISI Technologies Limited as an ISP in Delta State, with a listed licence period from 1 April 2023 to 31 March 2028.
- Its public website advertises internet services in Warri and Udu.
- Public contact: support@nisitechnologies.com; +234 707 858 3761; support page: https://nisitechnologies.com/support.
- A partnership enquiry was sent to support@nisitechnologies.com on 4 December 2026, asking about active coverage, hotspot/session-control capability, sandbox access, pricing, and the legal/licensing basis for a pilot. Sending is not acceptance or proof of technical capability.
- Public broadband marketing does not prove public-hotspot operations, captive portal, RADIUS, API, or session revocation capability.

### Priority 3: Forge Innovation Ltd (Jeddo/Warri, Delta)

- The NCC register lists Forge Innovation Ltd as an ISP at Plot 6 Segun Street, Ajumata Layout, Jeddo, Warri, with a listed licence period from 1 July 2026 to 30 June 2031.
- Its website advertises community hotspots and per-user RADIUS authentication, but its footer displays the name “Lean ISP Ltd”; its legal relationship to Forge Innovation Ltd must be clarified before any agreement or technical access.
- Public contact: support@forgeinnovation.net; website: https://forgeinnovation.net/.
- A partnership enquiry was sent on 4 December 2026 asking for live coverage, legal-operator clarification, RADIUS/API documentation, site authorization, and commercial terms. Sending is not acceptance or proof of technical capability.

### Additional prospect requiring contact verification: Abumahif Technology Ltd (Warri, Delta)

- The NCC register lists Abumahif Technology Ltd at Plot 2, Nnewi Street, off Refinery Road, Warri, with a listed ISP licence period ending 31 July 2031.
- A verified official contact channel and public-hotspot/RADIUS capability have not yet been established. Do not send an enquiry until the contact is independently verified.

### Licence caution: Skysenx Wireless Networks Ltd

- Public marketing has advertised wireless ISP services around Warri/Effurun, but an NCC listing surfaced with a licence period ending 30 September 2026. Treat this provider as ineligible until current renewal/authorization is independently confirmed.

### Required technical and commercial questions for both prospects

1. Do you operate public/commercial Wi-Fi hotspots in Delta State, and which exact locations can be used for a controlled pilot?
2. Are the relevant ISP and hotspot authorizations current, and are each proposed hotspot site and deployed devices properly registered/approved as required?
3. Which controller/platform is used (for example MikroTik, RADIUS, or a managed captive portal)? Is there documented API or RADIUS support to create, suspend, expire, and disconnect a single user/device session?
4. Can you provide a sandbox or test SSID and technical documentation, including authentication flow, webhook/API security, rate limits, and support contacts?
5. Can a session be limited to exactly 3 or 6 hours from first successful authorization, with logout/expiry revocation and one active device session?
6. What are the wholesale costs, bandwidth/fair-use limits, concurrent-user limits, coverage map, installation costs, support hours, and outage SLA?
7. Will you agree to a small, no-upfront-commitment technical pilot, with no exclusivity and no revenue-share promise until actual ad economics are measured?

### Compliance gate

The NCC's published 2.4 GHz commercial Wi-Fi guidance states that commercial hotspot sites require registration/authorization, commercial hotspot operators must hold an ISP licence, tariffs must be displayed and registered, equipment must be type-approved, and operational logs must be maintained. Before any pilot, the selected operator must confirm the applicable current NCC requirements for the proposed site, band, equipment, and contractual structure. FundB should not independently operate an unlicensed hotspot or represent itself as the ISP.

### Selection rule

Do not select a partner based only on advertised speed, a directory listing, or a verbal promise. Require current licence evidence, site authorization evidence, written coverage/pricing, technical proof of session control, and a successful test of authorization, expiry, and revocation before any FundB Wi-Fi pass is enabled.


## First provider contact — DISC Media & Telecoms Ltd (Asaba)

Research verified on 3 December 2026: the NCC individual-category licensee listing identifies DISC Media & Telecoms Limited as an ISP at No. 1 Barr & Mrs C. I. Okonye Street, off Okpanam Road, Asaba, Delta State, with a listed licence period of 1 September 2025 to 31 August 2030. This establishes an ISP listing, not public hotspot availability, a site authorization, or controller/API capability.

Public enquiry contact: support@dmtelecoms.com (also enquiries@dmtelecoms.com); telephone 02056340003, 02056340004, 02056340005. Confirm the correct contact route on the company's official contact page before sending. Do not send passwords, API keys, signing keys, wallet keys, or private revenue account information.

An enquiry was sent to DISC Media & Telecoms Ltd on 3 December 2026 at support@dmtelecoms.com. As of the 4 December 2026 review, no provider reply or acceptance had been found in the connected mailbox. The next follow-up should wait until at least 7 December 2026 rather than sending repeated messages immediately. Ask for current hotspot locations, site-specific NCC hotspot authorization, controller/RADIUS/captive portal product and documentation, secure test environment, session create/suspend/expire/disconnect API, exact 3-hour/6-hour session controls, wholesale price and fair-use limits, SLA/support, data processing terms, and written confirmation that the operator can support an external rewards platform. No integration, exclusivity, upfront payment, revenue share, or production access is authorized by this research note.


## Outreach log — 4 December 2026

| Provider | Contact | Status | Follow-up rule |
|---|---|---|---|
| DISC Media & Telecoms Ltd | support@dmtelecoms.com | Enquiry sent 3 Dec 2026; no reply found in mailbox at 4 Dec review | Polite follow-up no earlier than 7 Dec 2026 |
| Forge Innovation Ltd | support@forgeinnovation.net | Enquiry sent 4 Dec 2026; no reply found at time of review | Wait for response; verify legal operator before any technical exchange |
| NISI Technologies Ltd | support@nisitechnologies.com | Enquiry sent 4 Dec 2026; awaiting response | Wait for response; no repeated follow-up before a reasonable business interval |
| Abumahif Technology Ltd | No verified contact | Research only | Verify official contact first |

Do not send passwords, API keys, signing keys, wallet keys, private ad-account information, or user data to any prospective partner. Do not issue production credentials or enable user entitlements based on an email response alone. A provider response must be independently verified and followed by written commercial/legal review and a sandbox test.
