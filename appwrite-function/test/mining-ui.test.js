const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.resolve(__dirname, '..', '..', 'index.html'), 'utf8');

test('dashboard starts free mining through the authenticated Rewards API', () => {
  assert.match(html, /const FUNDB_FUNCTION_ID = '6b1a9fb07f9ddf30fac6'/, 'must call the existing FundB Rewards API by its verified Appwrite function ID');
  assert.match(html, /JSON\.stringify\(\{ action \}\)/);
  assert.match(html, /miningApi\('miningStatus'\)/);
  assert.match(html, /miningApi\('miningStart'\)/);
  assert.match(html, /id="mineBtn"[^>]*>Start free 24-hour mining/);
});

test('free mining is not gated by the separate 10-ad preview and never credits rewards', () => {
  assert.match(html, /No ads are required/);
  assert.match(html, /reward points remain zero/);
  assert.match(html, /id="adCount2">0 \/ 10/);
  assert.doesNotMatch(html, /10 verified ads/);
  assert.match(html, /FUNDB \$0\.00/);
});

test('local demo render does not override server-authoritative mining state', () => {
  const render = html.slice(html.indexOf('function render(){'), html.indexOf("$('claimBtn').onclick"));
  assert.doesNotMatch(render, /mineBtn|sessionLabel|timeLeft2|progress2/);
});
