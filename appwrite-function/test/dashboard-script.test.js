'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('all inline dashboard scripts have valid JavaScript syntax', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const inline = scripts.filter(match => !/\bsrc\s*=/.test(match[1]));
  assert.ok(inline.length > 0, 'dashboard must contain inline application scripts');

  inline.forEach((match, index) => {
    let source = match[2];
    const isModule = match[1].includes('type="module"') || match[1].includes("type='module'");
    if (isModule) {
      source = source.replace(/^\s*import\s+.*?from\s+['"][^'"]+['"];?\s*$/gm, '');
      source = source.replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '');
    }
    assert.doesNotThrow(
      () => new vm.Script(isModule ? '(async function(){' + String.fromCharCode(10) + source + String.fromCharCode(10) + '})' : source, { filename: 'index.html:inline-script-' + index }),
      'inline script ' + index + ' must parse'
    );
  });
});

test('dashboard has one final HTML document boundary', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  assert.equal((html.match(/<\/body>/gi) || []).length, 1);
  assert.equal((html.match(/<\/html>/gi) || []).length, 1);
  assert.ok(html.includes('id="miningUsdBenchmark"'));
  assert.ok(!html.includes("? '≈   if (byId('sessionYield'))"));
});

test('mining reward display uses Appwrite server snapshots and never calculates balances in the browser', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  assert.ok(html.includes('const earned = miningRewardReady ? miningServerEarned : 0;'));
  assert.ok(html.includes('const displayedBalance = miningRewardReady ? miningServerDisplayedBalance : 0;'));
  assert.ok(html.includes('const serverDisplayedBalance = Number(result.displayedBalance);'));
  assert.ok(html.includes('setInterval(() => {'));
  assert.ok(!html.includes('elapsed * 3 / 86400'));
  assert.ok(!html.includes('miningConfirmedBalance + earned'));
});

test('weekly tFUNDB request UI stays fail-closed until the existing Appwrite deployment is released', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  assert.ok(html.includes('const FUNDB_WEEKLY_WITHDRAWAL_API_READY = false;'));
  assert.ok(html.includes('id="weeklyWithdrawalAddress"'));
  assert.ok(html.includes('id="weeklyWithdrawalAmount"'));
  assert.ok(html.includes('id="weeklyWithdrawalSubmitBtn" type="button" disabled'));
  assert.ok(html.includes("miningApi('weeklyWithdrawalRequest', { destinationAddress, amount })"));
  assert.ok(html.includes('seven consecutive days of main FundB mining'));
  assert.ok(html.includes('at least 21 tFUNDB'));
  assert.ok(html.includes('No request can be submitted from this page.'));
  assert.ok(html.includes('id="miningUsdBenchmark"'));
  assert.ok(html.includes('$0.60 / tFUNDB'));
  assert.ok(html.includes('google-adsense-account'));
  assert.ok(html.includes('id="viewTransactionsBtn"'));
});
