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
- Obtain policy review before using AdMob rewarded ads specifically to unlock third-party connectivity. AdMob rewarded policies require rewards to be non-transferable and redeemable within the publisher's app/platform, with clear opt-in and disclosure.
- Evaluate Google Ad Manager rewarded web inventory for the captive-portal Wi-Fi splash page. Google's own rewarded-web guidance explicitly includes airport Wi-Fi as an example. Eligibility, policy compliance, and account approval must be confirmed before launch.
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


## Nigeria pilot partner shortlist — research only (3 December 2026)

These are prospects to contact, not confirmed partners. No outreach has been sent and no technical capability is assumed.

### Priority 1: DISC Media & Telecoms Ltd (Asaba, Delta)

- The NCC's published individual licensee listing shows DISC Media & Telecoms Ltd as an ISP in Asaba, Delta, with the listed ISP licence period 1 September 2025 to 31 August 2030.
- The company publicly describes fibre broadband, data networking, and tailored ISP packages.
- Public contact details: 02056340003 / 02056340004 / 02056340005; support@dmtelecoms.com; 1 Barr and Mrs C. I. Okonye Street, Asaba, Delta State.
- First prospect to approach because its current NCC listing and published business contact details are independently discoverable. This does not establish that it offers public hotspots or supports RADIUS/captive portal APIs.

### Priority 2: Skysenx Wireless Networks Ltd (Warri/Effurun, Delta)

- The company publicly advertises wireless ISP services and an Enterprise offering, and lists Warri/Uvwie/Okpe/Udu coverage.
- Public sales contact: +234 903 0000 525; sales@skysenxwireless.com. Its website lists Skysenx Hub, No. 1 Airport Road, Effurun, Delta State.
- Important licence check: an NCC listing surfaced for Skysenx with a licence period ending 30 September 2026. Since this research is dated 3 December 2026, obtain written confirmation of renewal/current authorization directly from the NCC before treating it as an eligible commercial hotspot partner.
- Public marketing does not prove captive portal, RADIUS, API, or session revocation capability.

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
