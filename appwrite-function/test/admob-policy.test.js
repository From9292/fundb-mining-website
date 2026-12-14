'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('Android contains only the official Google test rewarded-ad unit', () => {
  const activity = read('android/app/src/main/java/com/fundb/mining/MainActivity.kt');
  const officialTestUnit = 'ca-app-pub-3940256099942544/5224354917';
  assert.ok(activity.includes(officialTestUnit), 'official Google test unit must remain available for debug testing');
  const withoutOfficialTestUnit = activity.replaceAll(officialTestUnit, '');
  assert.doesNotMatch(withoutOfficialTestUnit, /ca-app-pub-\d{16}\/\d{1,20}/,
    'no live publisher ad-unit ID may be committed into the Android source');
});

test('rewarded-ad test UI and requests are debug-build-only', () => {
  const activity = read('android/app/src/main/java/com/fundb/mining/MainActivity.kt');
  assert.match(activity, /if\s*\(BuildConfig\.DEBUG\)\s*\{/,
    'debug-only test panel guard must exist');
  assert.ok(activity.includes('private fun loadTestRewardedAd() {') && activity.includes('if (!BuildConfig.DEBUG) return'),
    'test ad loader must fail closed in release builds');
  assert.match(activity, /if\s*\(BuildConfig\.DEBUG\)\s*\{\s*runOnUiThread\s*\{/,
    'test ad loading after SDK initialization must be debug-only');
  assert.match(activity, /will NOT add FundB points|No FundB points were credited/,
    'test ad UI must clearly state that no FundB reward is granted');
});

test('the Android manifest contains only the publisher app ID, not a live ad unit', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /ca-app-pub-9800579782167167~3127537731/,
    'preserve the existing FundB AdMob app ID');
  assert.doesNotMatch(manifest, /ca-app-pub-\d{16}\/\d{1,20}/,
    'manifest must not contain a live ad-unit ID');
});


test('the 10-ad dashboard section remains separate and never gates secure mining', () => {
  const html = read('index.html');
  assert.match(html, /ADMOB PREVIEW/);
  assert.match(html, /id="adCount">0 \/ 10/);
  assert.match(html, /Inactive · not required for check-in/);
  assert.match(html, /Secure 24-hour mining is enabled for signed-in accounts/);\n  assert.match(html, /Ads are not required and never create FUNDB/);
  assert.doesNotMatch(html, /adCount[^\\n]{0,120}(?:claim|eligib|reward)/i,\n    'the ad counter must not be used as a mining eligibility condition');
  assert.match(html, /Checking secure mining status…/);
  assert.match(html, /function render\(\)\{\s*\/\/ Mining state is owned exclusively by the authenticated Appwrite mining controller\./);
  assert.doesNotMatch(html, /setInterval\(render,\s*1000\)/,
    'the legacy local renderer must not compete with the authenticated mining controller');
  assert.doesNotMatch(html, /if\s*\([^)]*adCount[^)]*\)/i, 'the 10-ad count must never be an eligibility condition');
});

test('the authenticated FundB API does not expose AdMob reward or callback actions', () => {
  const api = read('appwrite-function/index.js');
  const allowlist = api.match(/const allowedActions = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(allowlist, 'explicit API action allowlist must remain present');
  assert.doesNotMatch(allowlist[1], /admob|rewarded|ssv|claimMining/i,
    'AdMob callback actions must not be added to the user-JWT API');
  for (const action of ["miningStart", "miningStatus", "miningClaim"]) {
    assert.match(allowlist[1], new RegExp("'" + action + "'"),
      action + " must use the authenticated server-side mining API");
  }
  const mining = read('appwrite-function/mining-api.js');
  assert.ok(mining.includes('async function handleMiningAction({ action, userId, request, databaseId, headers, tableIds })'));
  assert.match(mining, /transactions/);
  assert.match(mining, /SESSION_CLAIM/);
  assert.doesNotMatch(mining, /admob|rewarded|ssv/i,
    'mining credits must not depend on advertising callbacks');
});

test('mining design documents the blocking AdMob cryptocurrency/compensation policy gate', () => {
  const design = read('docs/secure-mining-engine-design.md');
  assert.match(design, /AdMob policy gate — BLOCKED for mining rewards/);
  assert.match(design, /cryptocurrency as a direct monetary item/);
  assert.match(design, /Do not configure the AdMob SSV callback to credit tFUNDB/);
});


test('mining API uses the verified internal audit table ID and schema columns', () => {
  const api = read('appwrite-function/index.js');
  const mining = read('appwrite-function/mining-api.js');
  assert.match(api, /audit: process\.env\.FUNDB_MINING_AUDIT_TABLE_ID \|\| 'mining_audit_log'/,
    'use the internal table ID, not the display name fundBmining_audit_log');
  assert.match(mining, /eventType: 'SESSION_START'/);
  assert.match(mining, /eventType: 'SESSION_CLAIM'/);
  assert.match(mining, /timestamp: nowIso/);
  assert.match(mining, /totalQualifiedCycles/);
});
