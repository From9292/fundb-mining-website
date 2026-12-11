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


test('the 10-ad dashboard section is preserved as an inactive preview, not a mining gate', () => {
  const html = read('index.html');
  assert.match(html, /ADMOB PREVIEW/);
  assert.match(html, /id="adCount">0 \/ 10/);
  assert.match(html, /Inactive · not required for check-in/);
  assert.ok(html.includes('Free 24-hour mining accrues up to 3.000000 tFUNDB in an off-chain test ledger'));

  assert.match(html, /Session active · no ads required/);
  assert.match(html, /separate 10-ad preview remains optional and does not affect mining/);
  assert.match(html, /ad views do not unlock check-ins, mining or FUNDB rewards/i);
  assert.match(html, /id="mineBtn" type="button" disabled/);
  assert.match(html, /miningApi\('miningStart'\)/);
  assert.match(html, /adCount'\)\.textContent='0\/10'/);
  assert.doesNotMatch(html, /if\s*\([^)]*adCount[^)]*\)/i, 'the 10-ad count must never be an eligibility condition');
});

test('the authenticated API permits free mining and separate test-ledger claims without AdMob rewards', () => {
  const api = read('appwrite-function/index.js');
  const allowlist = api.match(/const allowedActions = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(allowlist, 'explicit API action allowlist must remain present');
  assert.match(allowlist[1], /'miningStart'/, 'the separate ad-free mining start action must be available');
  assert.match(allowlist[1], /'miningClaim'/, 'the authenticated 24-hour test-ledger claim action must be available');
  assert.doesNotMatch(allowlist[1], /admob|rewarded|ssv|adReward|admobReward/i,
    'AdMob callback and ad-reward actions must remain unavailable');
  const startHandler = api.split("if (requestBody.action === 'miningStart') {")[1].split("if (requestBody.action === 'transactionHistory') {")[0];
  assert.ok(startHandler, 'free mining start handler must exist');
  assert.match(startHandler, /reward_points: 0/);
  assert.match(startHandler, /adRequired: false/);
  assert.match(startHandler, /Reward tables are optional for free mining/);
  assert.match(startHandler, /rewardsEnabled: rewardLedgerReady/);
  assert.doesNotMatch(startHandler, /admob|rewarded|ssv/i);
});

test('mining design documents the blocking AdMob cryptocurrency/compensation policy gate', () => {
  const design = read('docs/secure-mining-engine-design.md');
  assert.match(design, /AdMob policy gate — BLOCKED for mining rewards/);
  assert.match(design, /cryptocurrency as a direct monetary item/);
  assert.match(design, /Do not configure the AdMob SSV callback to credit tFUNDB/);
});
