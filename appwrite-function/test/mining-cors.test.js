const test = require('node:test');
const assert = require('node:assert/strict');

const previewOrigin = 'https://feat-free-mining-status-api.fundb-mining-website.pages.dev';
const originalAllowedOrigin = process.env.FUNDB_ALLOWED_ORIGIN;

test('the isolated free-mining preview receives exact-origin CORS headers', async () => {
  delete process.env.FUNDB_ALLOWED_ORIGIN;
  delete require.cache[require.resolve('../index.js')];
  const response = {
    statusCode: null,
    headers: null,
    text(_body, status, headers) { this.statusCode = status; this.headers = headers; },
    json(_body, status, headers) { this.statusCode = status; this.headers = headers; }
  };
  await require('../index.js')({
    req: { method: 'OPTIONS', headers: { origin: previewOrigin } },
    res: response,
    log() {},
    error() {}
  });
  assert.equal(response.statusCode, 204);
  assert.equal(response.headers['Access-Control-Allow-Origin'], previewOrigin);
  assert.equal(response.headers['Vary'], 'Origin');
});

test('the staging preview remains explicitly allowed when the environment list is customized', async () => {
  process.env.FUNDB_ALLOWED_ORIGIN = 'https://fundb-production-hardening.fundb-mining-website.pages.dev';
  delete require.cache[require.resolve('../index.js')];
  const response = {
    statusCode: null,
    headers: null,
    text(_body, status, headers) { this.statusCode = status; this.headers = headers; },
    json(_body, status, headers) { this.statusCode = status; this.headers = headers; }
  };
  await require('../index.js')({
    req: { method: 'OPTIONS', headers: { origin: previewOrigin } },
    res: response,
    log() {},
    error() {}
  });
  assert.equal(response.statusCode, 204);
  assert.equal(response.headers['Access-Control-Allow-Origin'], previewOrigin);
});

test('unlisted origins remain rejected without wildcard CORS', async () => {
  delete process.env.FUNDB_ALLOWED_ORIGIN;
  delete require.cache[require.resolve('../index.js')];
  const response = {
    statusCode: null,
    headers: null,
    text(_body, status, headers) { this.statusCode = status; this.headers = headers; },
    json(_body, status, headers) { this.statusCode = status; this.headers = headers; }
  };
  await require('../index.js')({
    req: { method: 'OPTIONS', headers: { origin: 'https://untrusted.example' } },
    res: response,
    log() {},
    error() {}
  });
  assert.equal(response.statusCode, 403);
  assert.equal(response.headers['Access-Control-Allow-Origin'], undefined);
  assert.notEqual(response.headers['Access-Control-Allow-Origin'], '*');
});

test.after(() => {
  if (originalAllowedOrigin === undefined) delete process.env.FUNDB_ALLOWED_ORIGIN;
  else process.env.FUNDB_ALLOWED_ORIGIN = originalAllowedOrigin;
  delete require.cache[require.resolve('../index.js')];
});
