// FundB API deployment trigger: source-preserving commit to refresh the connected Appwrite VCS deployment.
const https = require('https');
const crypto = require('crypto');
const { getStagingIsolationError } = require('./staging-isolation');
const { URL } = require('url');

const PROJECT_ID = process.env.APPWRITE_FUNCTION_PROJECT_ID;
// Older FundB deployments use FUNBDATAID. Support that existing setting
// before falling back to the placeholder database name, without changing data.
const DATABASE_ID = process.env.FUNDB_DATABASE_ID || process.env.FUNBDATAID || 'fundB_database';
const PROFILE_TABLE_ID = process.env.FUNDB_PROFILE_TABLE_ID || '6aedcd650007f44a070f';
const MISSION_SUBMISSIONS_TABLE_ID = process.env.FUNDB_MISSION_SUBMISSIONS_TABLE_ID || 'fundb_mission_submissions';
const DEVICE_REGISTRY_TABLE_ID = process.env.FUNDB_DEVICE_REGISTRY_TABLE_ID || 'fundb_device_registry';
const MINING_SESSIONS_TABLE_ID = process.env.FUNDB_MINING_SESSIONS_TABLE_ID || 'mining_sessions';
// Exact protective lock-table ID confirmed in the existing FundB database.
// Keep the environment override for future staging/production database migrations.
const MINING_LOCKS_TABLE_ID = process.env.FUNDB_MINING_LOCKS_TABLE_ID || '6b1a7f72001b95d516eb';
const DEVICE_HMAC_SECRET = process.env.FUNDB_DEVICE_HMAC_SECRET || '';
// The signed-in FundB account verified by the owner during staging diagnosis.
// The check is enforced server-side after Appwrite validates the user's JWT.
const SCHEMA_DIAGNOSTIC_OWNER_ID = process.env.FUNDB_SCHEMA_DIAGNOSTIC_OWNER_ID || '6afccb6d00277313a897';
const ALLOWED_MISSION_IDS = new Set([
  'digital-safety-checklist',
  'community-contribution',
  'scam-awareness',
  'learning-reflection',
  'product-feedback'
]);
const API_ENDPOINT = process.env.APPWRITE_FUNCTION_API_ENDPOINT || 'https://nyc.cloud.appwrite.io/v1';
const ALLOWED_ORIGINS = new Set(
  (process.env.FUNDB_ALLOWED_ORIGIN ||
    'https://cosmic-cupcake-cc56c4.netlify.app,https://fundb-production-hardening.fundb-mining-website.pages.dev,https://fundb-public-content-legal.fundb-mining-website.pages.dev,https://fundb-mission-submissions-ha.fundb-mining-website.pages.dev,https://feat-free-mining-status-api.fundb-mining-website.pages.dev,https://feat-fundb-reward-ledger-ui.fundb-mining-website.pages.dev')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
);
// Exact staging origin for the matching reward-ledger dashboard preview.
ALLOWED_ORIGINS.add('https://feat-fundb-reward-ledger-ui.fundb-mining-website.pages.dev');
ALLOWED_ORIGINS.add('https://feat-fundb-reward-ledger-ui-l75q.fundb-mining-website.pages.dev');
// Stable Cloudflare Pages branch alias for the isolated reward-ledger staging preview.
ALLOWED_ORIGINS.add('https://fundb-reward-ledger-combined-staging.fundb-mining-website.pages.dev');
// Exact Cloudflare Pages hostname currently used for the live FundB staging preview.
ALLOWED_ORIGINS.add('https://8886aaf2.fundb-mining-website.pages.dev');

function responseHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Appwrite-User-JWT',
    'Cache-Control': 'no-store, private',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin'
  };
  // When an origin is configured, only echo that exact trusted website origin.
  // Do not advertise the trusted origin to unrelated browser origins.
  if (ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function json(res, statusCode, payload, origin) {
  return res.json(payload, statusCode, responseHeaders(origin));
}

function missionSubmissionsTablePath() {
  return '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
    '/tables/' + encodeURIComponent(MISSION_SUBMISSIONS_TABLE_ID) + '/rows';
}
function miningSessionsTablePath(tableId = MINING_SESSIONS_TABLE_ID) {
  return '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
    '/tables/' + encodeURIComponent(tableId) + '/rows';
}
const USERS_LEDGER_TABLE_NAME = process.env.FUNDB_USERS_LEDGER_TABLE_NAME || 'users_ledger';
const MINING_AUDIT_TABLE_NAME = process.env.FUNDB_MINING_AUDIT_TABLE_NAME || 'mining_audit_log';
// Existing Appwrite TablesDB internal IDs confirmed for FundB. Resolve by
// exact display name first; use these exact IDs only if Appwrite's search
// endpoint does not return the matching table (for example, search indexing
// or display-name differences). Metadata is still fetched and schema-checked.
const USERS_LEDGER_TABLE_ID = process.env.FUNDB_USERS_LEDGER_TABLE_ID || 'fundBusers_ledger';
const MINING_AUDIT_TABLE_ID = process.env.FUNDB_MINING_AUDIT_TABLE_ID || 'fundBmining_audit_log';

async function resolveExactTable(databaseId, tableName, fallbackTableId, adminHeaders) {
  const result = await appwriteRequest(
    '/tablesdb/' + encodeURIComponent(databaseId) + '/tables?search=' + encodeURIComponent(tableName),
    'GET',
    adminHeaders
  );
  const matches = (result.tables || []).filter(table =>
    String(table.name || '').trim().toLowerCase() === tableName.toLowerCase()
  );
  if (matches.length > 1) {
    const err = new Error('More than one table is named ' + tableName + '.');
    err.statusCode = 409;
    err.type = 'duplicate_reward_table';
    throw err;
  }
  let tableId = matches.length === 1
    ? String(matches[0].$id || matches[0].id || '').trim()
    : '';
  if (!tableId && fallbackTableId) {
    // A direct read is safe: it cannot create, rename, or alter a table.
    // The required-column contract below prevents using an unrelated table.
    tableId = fallbackTableId;
  }
  if (!tableId) {
    const err = new Error('The existing ' + tableName + ' table was not found.');
    err.statusCode = 404;
    err.type = 'reward_table_not_found';
    throw err;
  }
  const metadata = await appwriteRequest(
    '/tablesdb/' + encodeURIComponent(databaseId) + '/tables/' + encodeURIComponent(tableId),
    'GET',
    adminHeaders
  );
  return { tableId, metadata };
}

function rewardRowPath(databaseId, tableId) {
  return '/tablesdb/' + encodeURIComponent(databaseId) +
    '/tables/' + encodeURIComponent(tableId) + '/rows';
}

function deterministicRowId(prefix, value) {
  return crypto.createHash('sha256').update(prefix + ':' + value, 'utf8').digest('hex').slice(0, 36);
}

async function loadRewardTables(adminHeaders, log = () => {}) {
  const reward = require('./reward-ledger');
  async function resolveWithContext(tableName, tableId) {
    try {
      const resolved = await resolveExactTable(DATABASE_ID, tableName, tableId, adminHeaders);
      log('FundB reward table metadata resolved: ' + JSON.stringify({
        table: tableName, databaseId: DATABASE_ID, tableId: resolved.tableId
      }));
      return resolved;
    } catch (err) {
      err.fundbStage = 'table_metadata_lookup';
      err.fundbTableName = tableName;
      err.fundbTableId = tableId;
      throw err;
    }
  }
  const [ledger, audit] = await Promise.all([
    resolveWithContext(USERS_LEDGER_TABLE_NAME, USERS_LEDGER_TABLE_ID),
    resolveWithContext(MINING_AUDIT_TABLE_NAME, MINING_AUDIT_TABLE_ID)
  ]);
  try {
    reward.validateColumnContract(ledger.metadata, reward.LEDGER_COLUMNS);
  } catch (err) {
    err.fundbStage = 'ledger_schema_validation';
    err.fundbTableName = USERS_LEDGER_TABLE_NAME;
    err.fundbTableId = ledger.tableId;
    throw err;
  }
  try {
    reward.validateColumnContract(audit.metadata, reward.AUDIT_COLUMNS);
  } catch (err) {
    err.fundbStage = 'audit_schema_validation';
    err.fundbTableName = MINING_AUDIT_TABLE_NAME;
    err.fundbTableId = audit.tableId;
    throw err;
  }
  return {
    reward,
    ledgerTableId: ledger.tableId,
    auditTableId: audit.tableId,
    ledgerPath: rewardRowPath(DATABASE_ID, ledger.tableId),
    auditPath: rewardRowPath(DATABASE_ID, audit.tableId)
  };
}

async function findUserLedger(ledgerPath, userId, adminHeaders) {
  let result;
  try {
    result = await appwriteRequest(
      ledgerPath + '?' + appwriteQueryString([
        { method: 'equal', attribute: 'userId', values: [userId] },
        { method: 'limit', values: [2] }
      ]),
      'GET',
      adminHeaders
    );
  } catch (err) {
    err.fundbStage = 'ledger_row_lookup';
    throw err;
  }
  const rows = result.rows || [];
  if (rows.length > 1) {
    const err = new Error('Multiple users_ledger rows exist for this account. No reward was credited.');
    err.statusCode = 409;
    err.type = 'duplicate_user_ledger_rows';
    throw err;
  }
  return rows[0] || null;
}

async function runRewardTransaction(operations, adminHeaders) {
  let transactionId = '';
  try {
    const transaction = await appwriteRequest('/tablesdb/transactions', 'POST', adminHeaders, { ttl: 60 });
    transactionId = String(transaction.$id || '');
    if (!transactionId) throw new Error('Appwrite did not return a reward transaction ID.');
    await appwriteRequest(
      '/tablesdb/transactions/' + encodeURIComponent(transactionId) + '/operations',
      'POST', adminHeaders, { operations }
    );
    await appwriteRequest(
      '/tablesdb/transactions/' + encodeURIComponent(transactionId),
      'PATCH', adminHeaders, { commit: true }
    );
  } catch (transactionError) {
    if (transactionId) {
      try {
        await appwriteRequest(
          '/tablesdb/transactions/' + encodeURIComponent(transactionId),
          'PATCH', adminHeaders, { rollback: true }
        );
      } catch (_) {
        // Preserve the original failure; a committed transaction cannot roll back.
      }
    }
    throw transactionError;
  }
}


async function resolveMiningSessionsTableId(adminHeaders) {
  // An explicit internal ID is authoritative for deployments that have
  // separately verified their Appwrite table identifier.
  if (process.env.FUNDB_MINING_SESSIONS_TABLE_ID) return MINING_SESSIONS_TABLE_ID;

  // The configured default is the table's display name, not proof that its
  // internal ID is identical. Resolve it through the read-only TablesDB list.
  const result = await appwriteRequest(
    '/tablesdb/' + encodeURIComponent(DATABASE_ID) + '/tables?search=' +
      encodeURIComponent(MINING_SESSIONS_TABLE_ID),
    'GET',
    adminHeaders
  );
  const matches = (result.tables || []).filter(table =>
    String(table.name || '').trim().toLowerCase() === MINING_SESSIONS_TABLE_ID.toLowerCase()
  );
  if (matches.length !== 1) {
    const err = new Error(matches.length
      ? 'More than one table is named ' + MINING_SESSIONS_TABLE_ID + '. Mining is unavailable until the table is unambiguous.'
      : 'The existing ' + MINING_SESSIONS_TABLE_ID + ' table was not found in database ' + DATABASE_ID + '.');
    err.statusCode = matches.length ? 409 : 404;
    err.type = matches.length ? 'duplicate_mining_sessions_table' : 'mining_sessions_table_not_found';
    throw err;
  }
  const id = String(matches[0].$id || matches[0].id || '').trim();
  if (!id) throw new Error('Appwrite returned the mining sessions table without an internal ID.');
  return id;
}
function appwriteQueryString(queries) {
  return queries.map(query => 'queries[]=' + encodeURIComponent(JSON.stringify(query))).join('&');
}
async function listMissionSubmissions(queries, adminHeaders) {
  const suffix = appwriteQueryString(queries);
  const result = await appwriteRequest(
    missionSubmissionsTablePath() + (suffix ? '?' + suffix : ''),
    'GET',
    adminHeaders
  );
  return result.rows || [];
}

function appwriteRequest(path, method, headers, body) {
  return new Promise((resolve, reject) => {
    // Preserve Appwrite's required /v1 base path. A leading slash passed
    // directly to new URL() would silently discard /v1 and call the wrong URL.
    const base = API_ENDPOINT.replace(/\/+$/, '');
    const route = String(path || '').replace(/^\/+/, '');
    const url = new URL(base + '/' + route);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const request = https.request(url, {
      method,
      headers: {
        ...headers,
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) } : {})
      },
      timeout: 15000
    }, response => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { raw += chunk; });
      response.on('end', () => {
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = { message: raw }; }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const err = new Error(data.message || ('Appwrite returned HTTP ' + response.statusCode));
          err.statusCode = response.statusCode;
          err.type = data.type;
          return reject(err);
        }
        resolve(data);
      });
    });
    request.on('timeout', () => request.destroy(new Error('Appwrite request timed out')));
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

function makeReferralCode() {
  // Generate an unpredictable 8-character code; do not derive it from user IDs.
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(8);
  let suffix = '';
  for (const byte of bytes) suffix += alphabet[byte % alphabet.length];
  return 'FB' + suffix;
}

async function createUniqueReferralCode(tablePath, adminHeaders) {
  // Check the existing indexed referralCode field before assigning a new code.
  // Retry on the extraordinarily unlikely collision; never overwrite an existing code.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = makeReferralCode();
    const query = [
      { method: 'equal', attribute: 'referralCode', values: [candidate] },
      { method: 'limit', values: [1] }
    ];
    const queryString = query.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
    const matches = await appwriteRequest(tablePath + '?' + queryString, 'GET', adminHeaders);
    if (!(matches.rows || []).length) return candidate;
  }
  throw new Error('Could not allocate a unique referral code after several attempts.');
}

module.exports = async ({ req, res, log, error }) => {
  try {
    const origin = req.headers.origin || '';
    // Reject browser-originated requests from sites outside the exact allowlist.
    // Requests without an Origin header (server-to-server/Appwrite execution) remain supported.
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return json(res, 403, { ok: false, message: 'This website origin is not allowed to access FundB.' }, origin);
    }
    if (req.method === 'OPTIONS') {
      return res.text('', 204, responseHeaders(origin));
    }
    if (req.method !== 'POST') {
      return json(res, 405, { ok: false, message: 'Method not allowed.' }, origin);
    }

    // A staging function may share the existing database, but must never fall back to production tables.
    // Require explicit, unique staging table IDs and ledger/audit names before any API action.
    const stagingIsolationError = getStagingIsolationError(process.env);
    if (stagingIsolationError) {
      return json(res, 503, {
        ok: false,
        code: 'STAGING_DATABASE_NOT_ISOLATED',
        message: 'The staging API is disabled until separate staging table IDs and unique ledger/audit table names are configured in the existing database. No FundB data was changed.'
      }, origin);
    }

    // Accept the authenticated user's JWT only from Appwrite's trusted request header.
    // Never accept credentials supplied in the caller-controlled JSON body.
    const jwt = req.headers['x-appwrite-user-jwt'];
    const functionKey = req.headers['x-appwrite-key'];
    // Log presence only. Never log JWTs or API keys.
    log('Authentication request received; required credential/configuration presence checked.');
    if (!PROJECT_ID || !jwt || !functionKey) {
      const missing = [!PROJECT_ID && 'project configuration', !jwt && 'user JWT header', !functionKey && 'function key header'].filter(Boolean);
      return json(res, 401, { ok: false, message: 'Authentication is unavailable. Please retry from the signed-in FundB website.' }, origin);
    }

    // Verify the user's short-lived JWT using Appwrite's Account REST endpoint.
    const user = await appwriteRequest('/account', 'GET', {
      'X-Appwrite-Project': PROJECT_ID,
      'X-Appwrite-JWT': jwt
    });

    // A referral code is only considered when creating a brand-new profile.
    // Existing profiles are never retroactively reassigned by a URL parameter.
    let requestBody = {};
    let requestBodyPresent = false;
    let requestBodyInvalid = false;
    // Appwrite runtimes may expose the same request payload as an object or
    // as a JSON string. Check each supported field and normalize up to two
    // JSON-encoding layers, without accepting arrays or primitive values.
    for (const candidate of [req.bodyJson, req.body, req.bodyRaw]) {
      if (candidate === undefined || candidate === null || candidate === '') continue;
      requestBodyPresent = true;
      let parsed = candidate;
      try {
        for (let depth = 0; typeof parsed === 'string' && depth < 2; depth += 1) {
          if (!parsed.trim()) break;
          parsed = JSON.parse(parsed);
        }
      } catch (_) {
        requestBodyInvalid = true;
        continue;
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        requestBody = parsed;
        requestBodyInvalid = false;
        break;
      }
      requestBodyInvalid = true;
    }
    if (requestBodyInvalid && Object.keys(requestBody).length === 0) {
      return json(res, 400, {
        ok: false,
        code: 'INVALID_REQUEST_BODY',
        message: 'FundB expects a JSON object request body.'
      }, origin);
    }
    log('FundB request action diagnostics: ' + JSON.stringify({
      bodyJsonPresent: Boolean(req.bodyJson),
      bodyObjectPresent: Boolean(req.body && typeof req.body === 'object' && !Array.isArray(req.body)),
      bodyRequestPresent: requestBodyPresent,
      action: typeof requestBody.action === 'string' ? requestBody.action : 'profileSync'
    }));

    // Explicit API action allowlist: unknown caller-controlled actions must
    // never fall through into profile initialization or future handlers.
    // An omitted action remains the existing profile-sync behavior.
    const allowedActions = new Set([
      'profileSync',
      'transactionHistory',
      'submitMission',
      'myMissionSubmissions',
      'adminMissionQueue',
      'reviewMissionSubmission',
      'deviceRegister',
      'miningStatus',
      'miningStart',
      'miningClaim',
      'weeklyWithdrawalRequest',
      'reviewWeeklyWithdrawal',
      'miningSchemaDiagnostic'
    ]);
    if (requestBody.action !== undefined &&
        (typeof requestBody.action !== 'string' || !allowedActions.has(requestBody.action))) {
      return json(res, 400, {
        ok: false,
        code: 'UNSUPPORTED_ACTION',
        message: 'This FundB action is not available.'
      }, origin);
    }
    if (requestBody.action === 'miningSchemaDiagnostic' && user.$id !== SCHEMA_DIAGNOSTIC_OWNER_ID) {
      return json(res, 403, {
        ok: false,
        code: 'OWNER_ONLY_DIAGNOSTIC',
        message: 'This read-only schema diagnostic is restricted to the verified project owner.'
      }, origin);
    }
    if (requestBody.action === 'miningSchemaDiagnostic') {
      // Read-only schema inspection. Never reads row contents or mutates Appwrite.
      const schemaHeaders = {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      };
      const targets = [
        { key: 'users_ledger', aliases: ['fundBusers_ledger', 'users_ledger'] },
        { key: 'mining_audit_log', aliases: ['fundBmining_audit_log', 'mining_audit_log'] },
        { key: 'withdrawal_requests', aliases: ['withdrawal_requests', 'fundB withdrawal'] },
        { key: 'mining_sessions', aliases: ['mining_sessions'] }
      ];
      const normalize = value => String(value || '').trim().toLowerCase();
      const diagnostics = [];
      for (const target of targets) {
        const matchesById = new Map();
        for (const alias of target.aliases) {
          try {
            const listed = await appwriteRequest(
              '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
                '/tables?search=' + encodeURIComponent(alias) + '&limit=100',
              'GET',
              schemaHeaders
            );
            for (const table of listed.tables || []) {
              const tableId = String(table.$id || table.id || '');
              const tableName = String(table.name || '');
              if (tableId && target.aliases.some(value =>
                normalize(value) === normalize(tableId) || normalize(value) === normalize(tableName)
              )) {
                matchesById.set(tableId, { tableId, tableName });
              }
            }
          } catch (lookupError) {
            diagnostics.push({
              target: target.key,
              status: 'lookup_unavailable',
              httpStatus: Number(lookupError && lookupError.statusCode) || null,
              errorType: lookupError && lookupError.type ? String(lookupError.type).slice(0, 80) : null
            });
            break;
          }
        }
        if (diagnostics.some(item => item.target === target.key && item.status === 'lookup_unavailable')) continue;
        if (matchesById.size === 0) {
          diagnostics.push({ target: target.key, status: 'not_found' });
          continue;
        }
        if (matchesById.size > 1) {
          diagnostics.push({
            target: target.key,
            status: 'ambiguous',
            matches: Array.from(matchesById.values())
          });
          continue;
        }
        const match = Array.from(matchesById.values())[0];
        const basePath = '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
          '/tables/' + encodeURIComponent(match.tableId);
        try {
          const [table, columnList, indexList] = await Promise.all([
            appwriteRequest(basePath, 'GET', schemaHeaders),
            appwriteRequest(basePath + '/columns?limit=100', 'GET', schemaHeaders),
            appwriteRequest(basePath + '/indexes?limit=100', 'GET', schemaHeaders)
          ]);
          const safeFields = ['key', 'type', 'required', 'array', 'size', 'default',
            'min', 'max', 'elements', 'status', 'format', 'relatedTable',
            'relatedColumn', 'onDelete', 'filters', 'orders'];
          const columns = (columnList.columns || []).map(column => {
            const safe = {};
            for (const field of safeFields) {
              if (column[field] !== undefined) safe[field] = column[field];
            }
            return safe;
          });
          const indexes = (indexList.indexes || []).map(index => ({
            key: index.key,
            type: index.type,
            status: index.status,
            columns: index.columns,
            orders: index.orders
          }));
          diagnostics.push({
            target: target.key,
            status: 'ok',
            table: {
              id: table.$id || match.tableId,
              name: table.name || match.tableName,
              enabled: table.enabled,
              rowSecurity: table.rowSecurity
            },
            columns,
            indexes
          });
        } catch (schemaError) {
          diagnostics.push({
            target: target.key,
            status: 'schema_unavailable',
            httpStatus: Number(schemaError && schemaError.statusCode) || null,
            errorType: schemaError && schemaError.type ? String(schemaError.type).slice(0, 80) : null
          });
        }
      }
      log('Read-only mining schema diagnostic completed: ' + JSON.stringify({
        databaseId: DATABASE_ID,
        targets: diagnostics.map(item => ({ target: item.target, status: item.status }))
      }));
      return json(res, 200, {
        ok: true,
        readOnly: true,
        databaseId: DATABASE_ID,
        diagnostics
      }, origin);
    }
    if (requestBody.action === 'deviceRegister') {
      // A browser-generated random installation token is HMACed on the server.
      // Only the digest is stored; no browser fingerprint, IP address, or raw token.
      const { digestInstallationToken } = require('./device-integrity');
      const token = requestBody.installationToken;
      if (!DEVICE_HMAC_SECRET || Buffer.byteLength(DEVICE_HMAC_SECRET, 'utf8') < 32) {
        return json(res, 503, { ok: false, code: 'DEVICE_SECURITY_NOT_CONFIGURED', message: 'Device security is not configured yet.' }, origin);
      }
      let installationHash;
      try { installationHash = digestInstallationToken(token, DEVICE_HMAC_SECRET); }
      catch (_) {
        return json(res, 400, { ok: false, code: 'INVALID_INSTALLATION_TOKEN', message: 'This device registration request is invalid.' }, origin);
      }
      const rowId = crypto.createHash('sha256')
        .update(String(user.$id) + ':' + installationHash, 'utf8')
        .digest('hex').slice(0, 36);
      const registryPath = '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
        '/tables/' + encodeURIComponent(DEVICE_REGISTRY_TABLE_ID) + '/rows';
      const now = new Date().toISOString();
      const deviceHeaders = { 'X-Appwrite-Project': PROJECT_ID, 'X-Appwrite-Key': functionKey };
      try {
        const existing = await appwriteRequest(registryPath + '/' + encodeURIComponent(rowId), 'GET', deviceHeaders);
        const updated = await appwriteRequest(
          registryPath + '/' + encodeURIComponent(rowId),
          'PATCH',
          deviceHeaders,
          { data: { lastSeenAt: now } }
        );
        return json(res, 200, {
          ok: true,
          registered: true,
          existingPairing: true,
          status: String(updated.status || existing.status || 'active')
        }, origin);
      } catch (lookupError) {
        if (lookupError.statusCode !== 404 && lookupError.type !== 'row_not_found') throw lookupError;
      }
      await appwriteRequest(registryPath, 'POST', deviceHeaders, {
        rowId,
        data: {
          userId: user.$id,
          installationHash,
          status: 'active',
          firstSeenAt: now,
          lastSeenAt: now
        }
      });
      log('Registered a new device pairing for the authenticated account; only an HMAC digest was stored.');
      return json(res, 200, { ok: true, registered: true, existingPairing: false, status: 'active' }, origin);
    }

    if (requestBody.action === 'weeklyWithdrawalRequest') {
      const adminHeaders = {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      };
      const destinationAddress = String(requestBody.destinationAddress || '').trim();
      if (!/^0x[a-fA-F0-9]{40}$/.test(destinationAddress)) {
        return json(res, 400, {
          ok: false,
          code: 'INVALID_BNB_ADDRESS',
          message: 'Enter a valid BNB Smart Chain address.'
        }, origin);
      }
      if (typeof requestBody.amount !== 'number' || !Number.isFinite(requestBody.amount) ||
          Math.round(requestBody.amount * 1000000) / 1000000 !== requestBody.amount) {
        return json(res, 400, {
          ok: false,
          code: 'INVALID_WITHDRAWAL_AMOUNT',
          message: 'Enter a valid tFUNDB amount using up to six decimal places.'
        }, origin);
      }

      const { ledgerTableId, auditTableId, ledgerPath, auditPath } = await loadRewardTables(adminHeaders);
      const withdrawal = await resolveExactTable(DATABASE_ID, 'fundB withdrawal', adminHeaders);
      const requiredWithdrawalColumns = {
        userId: 'string',
        destinationAddress: 'string',
        amount: 'double',
        status: 'string',
        bscTestnetTxHash: 'string'
      };
      const withdrawalColumns = Array.isArray(withdrawal.metadata && withdrawal.metadata.columns)
        ? withdrawal.metadata.columns
        : Array.isArray(withdrawal.metadata && withdrawal.metadata.attributes)
          ? withdrawal.metadata.attributes : [];
      if (!withdrawalColumns.length) {
        return json(res, 503, {
          ok: false,
          code: 'WITHDRAWAL_SCHEMA_UNAVAILABLE',
          message: 'Weekly withdrawals are temporarily unavailable while the existing request table is verified.'
        }, origin);
      }
      const actualWithdrawalColumns = new Map(withdrawalColumns.map(column => [
        String(column.key || column.keyName || column.name || '').trim(),
        String(column.type || '').trim().toLowerCase()
      ]));
      const missingWithdrawalColumns = [];
      const mismatchedWithdrawalColumns = [];
      for (const [columnName, expectedType] of Object.entries(requiredWithdrawalColumns)) {
        const actualType = actualWithdrawalColumns.get(columnName);
        if (!actualType) missingWithdrawalColumns.push(columnName);
        else if (actualType !== expectedType) {
          mismatchedWithdrawalColumns.push({ name: columnName, expected: expectedType, actual: actualType });
        }
      }
      if (missingWithdrawalColumns.length || mismatchedWithdrawalColumns.length) {
        log('Weekly withdrawal blocked by schema contract mismatch: ' + JSON.stringify({
          missingColumns: missingWithdrawalColumns,
          mismatchedColumns: mismatchedWithdrawalColumns
        }));
        return json(res, 503, {
          ok: false,
          code: 'WITHDRAWAL_SCHEMA_MISMATCH',
          message: 'Weekly withdrawals are not enabled because the existing request table does not match FundB’s required schema.'
        }, origin);
      }

      const ledger = await findUserLedger(ledgerPath, user.$id, adminHeaders);
      if (!ledger) {
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_STREAK_REQUIRED',
          message: 'Complete seven consecutive days of main FundB mining before requesting a withdrawal.'
        }, origin);
      }
      const balance = Number(ledger.testnetBalance);
      const consecutiveDays = Number(ledger.consecutiveDays);
      if (!Number.isFinite(balance) || balance < 0 ||
          !Number.isInteger(consecutiveDays) || consecutiveDays < 0) {
        return json(res, 409, {
          ok: false,
          code: 'INVALID_REWARD_LEDGER',
          message: 'Your mining ledger needs review before a withdrawal can be requested.'
        }, origin);
      }
      const now = new Date();
      const nowMs = now.getTime();
      const lastClaimAt = ledger.lastClaimAt || null;
      if (!lastClaimAt || !Number.isFinite(Date.parse(lastClaimAt)) || Date.parse(lastClaimAt) > nowMs) {
        return json(res, 409, {
          ok: false,
          code: 'INVALID_MINING_STREAK_TIMESTAMP',
          message: 'Your latest mining claim could not be verified. Please contact FundB Support.'
        }, origin);
      }

      const { getWithdrawalEligibility, consumeWeeklyWithdrawal } = require('./mining-rules');
      const withdrawalRowsPath = rewardRowPath(DATABASE_ID, withdrawal.tableId);
      const previousRequestsResult = await appwriteRequest(
        withdrawalRowsPath + '?' + appwriteQueryString([
          { method: 'equal', attribute: 'userId', values: [user.$id] },
          { method: 'limit', values: [1000] }
        ]),
        'GET',
        adminHeaders
      );
      const previousRequests = previousRequestsResult.rows || [];
      if (Number(previousRequestsResult.total || previousRequests.length) > previousRequests.length) {
        return json(res, 503, {
          ok: false,
          code: 'WITHDRAWAL_HISTORY_INCOMPLETE',
          message: 'FundB could not verify the complete withdrawal history. No balance was changed.'
        }, origin);
      }
      if (previousRequests.some(row => String(row.status || '').toLowerCase() === 'pending')) {
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_ALREADY_PENDING',
          message: 'You already have a weekly withdrawal request awaiting review.'
        }, origin);
      }
      let lastWeeklyWithdrawalAt = null;
      for (const row of previousRequests) {
        const createdAt = row.$createdAt || row.createdAt;
        if (!createdAt || !Number.isFinite(Date.parse(createdAt))) {
          return json(res, 503, {
            ok: false,
            code: 'WITHDRAWAL_HISTORY_INVALID',
            message: 'FundB could not verify a previous withdrawal date. No balance was changed.'
          }, origin);
        }
        if (!lastWeeklyWithdrawalAt || Date.parse(createdAt) > Date.parse(lastWeeklyWithdrawalAt)) {
          lastWeeklyWithdrawalAt = createdAt;
        }
      }

      const eligibility = getWithdrawalEligibility({
        consecutiveDays,
        availableBalance: balance,
        lastWeeklyWithdrawalAt,
        now
      });
      if (!eligibility.eligible) {
        const code = !eligibility.streakComplete ? 'WITHDRAWAL_STREAK_REQUIRED'
          : !eligibility.balanceSufficient ? 'WITHDRAWAL_MINIMUM_NOT_MET'
            : 'WITHDRAWAL_WEEKLY_COOLDOWN';
        return json(res, 409, {
          ok: false,
          code,
          message: !eligibility.streakComplete
            ? 'Complete seven consecutive days of main FundB mining before requesting a withdrawal.'
            : !eligibility.balanceSufficient
              ? 'At least 21 tFUNDB is required for a weekly withdrawal.'
              : 'A full seven-day cooldown must pass between weekly withdrawal requests.',
          eligibility
        }, origin);
      }

      const consumption = consumeWeeklyWithdrawal({
        consecutiveDays,
        availableBalance: balance,
        requestedAmount: requestBody.amount,
        lastWeeklyWithdrawalAt,
        now
      });
      if (!consumption.accepted) {
        return json(res, 400, {
          ok: false,
          code: consumption.code,
          message: consumption.code === 'WITHDRAWAL_BELOW_MINIMUM'
            ? 'The minimum weekly withdrawal is 21 tFUNDB.'
            : 'The requested amount exceeds your available tFUNDB balance.',
          eligibility
        }, origin);
      }

      // One deterministic request per completed mining streak makes retries
      // idempotent. The same seven-day streak can never reserve balance twice.
      const withdrawalRowId = deterministicRowId(
        'fundb-weekly-withdrawal',
        user.$id + ':' + new Date(Date.parse(lastClaimAt)).toISOString()
      );
      try {
        const existingRequest = await appwriteRequest(
          withdrawalRowsPath + '/' + encodeURIComponent(withdrawalRowId),
          'GET',
          adminHeaders
        );
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_ALREADY_REQUESTED_FOR_STREAK',
          message: 'A withdrawal request has already been recorded for this completed mining streak.',
          requestId: String(existingRequest.$id || withdrawalRowId)
        }, origin);
      } catch (lookupError) {
        if (lookupError.statusCode !== 404 && lookupError.type !== 'row_not_found') throw lookupError;
      }

      const requestedAt = now.toISOString();
      const nextBalance = Math.round(consumption.nextAvailableBalance * 1000000) / 1000000;
      const auditRowId = deterministicRowId('fundb-weekly-withdrawal-audit', withdrawalRowId);
      const operations = [
        {
          action: 'update',
          databaseId: DATABASE_ID,
          tableId: ledgerTableId,
          rowId: String(ledger.$id),
          data: {
            testnetBalance: nextBalance,
            consecutiveDays: 0
          }
        },
        {
          action: 'create',
          databaseId: DATABASE_ID,
          tableId: withdrawal.tableId,
          rowId: withdrawalRowId,
          data: {
            userId: user.$id,
            destinationAddress,
            amount: requestBody.amount,
            status: 'pending',
            bscTestnetTxHash: ''
          }
        },
        {
          action: 'create',
          databaseId: DATABASE_ID,
          tableId: auditTableId,
          rowId: auditRowId,
          data: {
            userId: user.$id,
            eventType: 'TESTNET_WITHDRAWAL',
            amount: requestBody.amount,
            txHash: '',
            timestamp: requestedAt
          }
        }
      ];
      try {
        await runRewardTransaction(operations, adminHeaders);
      } catch (withdrawalError) {
        if (withdrawalError && (withdrawalError.statusCode === 409 ||
            withdrawalError.type === 'transaction_conflict' ||
            withdrawalError.type === 'row_already_exists')) {
          return json(res, 409, {
            ok: false,
            code: 'WITHDRAWAL_REQUEST_CONFLICT',
            message: 'A withdrawal request was processed at the same time. Refresh your withdrawal status before retrying.'
          }, origin);
        }
        throw withdrawalError;
      }
      return json(res, 200, {
        ok: true,
        requestCreated: true,
        requestId: withdrawalRowId,
        status: 'pending',
        amount: requestBody.amount,
        reservedBalance: nextBalance,
        consecutiveDays: 0,
        rewardUnit: 'tFUNDB',
        transferable: false,
        network: 'BSC testnet preview',
        message: 'Your testnet withdrawal request is recorded for review. No blockchain transfer has been made.'
      }, origin);
    }

    if (requestBody.action === 'reviewWeeklyWithdrawal') {
      const adminIds = (process.env.FUNDB_ADMIN_USER_IDS || '')
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
      if (!adminIds.includes(user.$id)) {
        return json(res, 403, {
          ok: false,
          code: 'ADMIN_ONLY',
          message: 'This action is restricted to authorized FundB reviewers.'
        }, origin);
      }
      const requestId = String(requestBody.requestId || '').trim();
      const decision = String(requestBody.decision || '').trim().toLowerCase();
      const reason = String(requestBody.rejectionReason || '').trim();
      if (!/^[A-Za-z0-9_-]{1,36}$/.test(requestId) ||
          decision !== 'reject' || !reason || reason.length > 500) {
        return json(res, 400, {
          ok: false,
          code: 'INVALID_WITHDRAWAL_REVIEW',
          message: 'Only rejection with a reason (up to 500 characters) is enabled. Blockchain approval is not available in testnet preview.'
        }, origin);
      }
      const adminHeaders = {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      };
      const withdrawal = await resolveExactTable(DATABASE_ID, 'fundB withdrawal', adminHeaders);
      const withdrawalRowsPath = rewardRowPath(DATABASE_ID, withdrawal.tableId);
      const target = await appwriteRequest(
        withdrawalRowsPath + '/' + encodeURIComponent(requestId),
        'GET',
        adminHeaders
      );
      if (String(target.status || '').toLowerCase() !== 'pending') {
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_NOT_PENDING',
          message: 'This withdrawal request is no longer pending.'
        }, origin);
      }
      const refundAmount = Number(target.amount);
      const targetUserId = String(target.userId || '');
      if (!targetUserId || !Number.isFinite(refundAmount) || refundAmount < 21) {
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_RECORD_INVALID',
          message: 'This withdrawal record cannot be safely refunded. No balance was changed.'
        }, origin);
      }
      const { ledgerTableId, auditTableId, ledgerPath } = await loadRewardTables(adminHeaders);
      const ledger = await findUserLedger(ledgerPath, targetUserId, adminHeaders);
      if (!ledger) {
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_LEDGER_MISSING',
          message: 'The original mining ledger could not be found. No refund was applied.'
        }, origin);
      }
      const currentBalance = Number(ledger.testnetBalance);
      if (!Number.isFinite(currentBalance) || currentBalance < 0) {
        return json(res, 409, {
          ok: false,
          code: 'WITHDRAWAL_LEDGER_INVALID',
          message: 'The original mining balance could not be verified. No refund was applied.'
        }, origin);
      }
      const nextBalance = Math.round((currentBalance + refundAmount) * 1000000) / 1000000;
      const reviewedAt = new Date().toISOString();
      const refundAuditId = deterministicRowId('fundb-withdrawal-refund', requestId);
      try {
        await runRewardTransaction([
          {
            action: 'update',
            databaseId: DATABASE_ID,
            tableId: ledgerTableId,
            rowId: String(ledger.$id),
            data: { testnetBalance: nextBalance }
          },
          {
            action: 'update',
            databaseId: DATABASE_ID,
            tableId: withdrawal.tableId,
            rowId: requestId,
            data: { status: 'rejected' }
          },
          {
            action: 'create',
            databaseId: DATABASE_ID,
            tableId: auditTableId,
            rowId: refundAuditId,
            data: {
              userId: targetUserId,
              eventType: 'WITHDRAWAL_REFUND',
              amount: refundAmount,
              txHash: '',
              timestamp: reviewedAt
            }
          }
        ], adminHeaders);
      } catch (reviewError) {
        if (reviewError && (reviewError.statusCode === 409 ||
            reviewError.type === 'transaction_conflict' ||
            reviewError.type === 'row_already_exists')) {
          return json(res, 409, {
            ok: false,
            code: 'WITHDRAWAL_REVIEW_CONFLICT',
            message: 'This request was updated at the same time. Refresh the withdrawal queue before retrying.'
          }, origin);
        }
        throw reviewError;
      }
      return json(res, 200, {
        ok: true,
        requestId,
        status: 'rejected',
        refundedAmount: refundAmount,
        confirmedBalance: nextBalance,
        consecutiveDays: Number(ledger.consecutiveDays || 0),
        message: 'The request was rejected and its reserved tFUNDB was refunded atomically. A fresh seven-day mining streak is required.'
      }, origin);
    }

    if (requestBody.action === 'miningClaim') {
      const adminHeaders = {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      };
      const miningSessionsTableId = await resolveMiningSessionsTableId(adminHeaders);
      const sessionsResult = await appwriteRequest(
        miningSessionsTablePath(miningSessionsTableId) + '?' + appwriteQueryString([
          { method: 'equal', attribute: 'user_id', values: [user.$id] },
          { method: 'equal', attribute: 'status', values: ['active'] },
            { method: 'limit', values: [100] }
        ]),
        'GET', adminHeaders
      );
      const nowMs = Date.now();
      const eligible = (sessionsResult.rows || []).filter(row => {
        const startMs = Date.parse(row.start_time);
        const endMs = Date.parse(row.end_time);
        return Number.isFinite(startMs) && Number.isFinite(endMs) &&
          startMs <= nowMs && endMs <= nowMs &&
          endMs - startMs === 24 * 60 * 60 * 1000 &&
          Number(row.duration_hours) === 24 &&
          String(row.status || '').toLowerCase() === 'active';
      }).sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
      if (!eligible.length) {
        return json(res, 409, {
          ok: false,
          code: 'MINING_REWARD_NOT_CLAIMABLE',
          message: 'Your free 24-hour mining session has not completed yet.'
        }, origin);
      }

      const { reward, ledgerTableId, auditTableId, ledgerPath, auditPath } = await loadRewardTables(adminHeaders);
      const session = eligible[0];
      const auditRowId = deterministicRowId('fundb-session-claim', session.$id);
      try {
        await appwriteRequest(auditPath + '/' + encodeURIComponent(auditRowId), 'GET', adminHeaders);
        return json(res, 409, {
          ok: false,
          code: 'MINING_REWARD_ALREADY_CLAIMED',
          message: 'This 24-hour mining session has already been claimed.'
        }, origin);
      } catch (auditLookupError) {
        if (auditLookupError.statusCode !== 404 && auditLookupError.type !== 'row_not_found') {
          throw auditLookupError;
        }
      }

      const ledger = await findUserLedger(ledgerPath, user.$id, adminHeaders);
      const rawConsecutiveDays = ledger ? Number(ledger.consecutiveDays ?? 0) : 0;
      if (!Number.isInteger(rawConsecutiveDays) || rawConsecutiveDays < 0) {
        const err = new Error('The existing FundB mining streak value is invalid.');
        err.statusCode = 409;
        err.type = 'invalid_mining_streak';
        throw err;
      }
      let streakResult;
      try {
        const { completeMainMiningCycle } = require('./mining-rules');
        streakResult = completeMainMiningCycle({
          consecutiveDays: rawConsecutiveDays,
          lastClaimAt: ledger ? (ledger.lastClaimAt || null) : null,
          sessionStartTime: session.start_time,
          now: new Date(nowMs)
        });
      } catch (streakError) {
        const err = new Error('The existing FundB mining streak timestamps are invalid.');
        err.statusCode = 409;
        err.type = 'invalid_mining_streak_timestamps';
        throw err;
      }
      if (!streakResult.accepted) {
        return json(res, 409, {
          ok: false,
          code: 'MINING_STREAK_VALIDATION_FAILED',
          message: 'This mining claim could not be verified against your previous server-recorded mining cycle. Please contact FundB Support.'
        }, origin);
      }
      const currentBalance = ledger ? Number(ledger.testnetBalance || 0) : 0;
      if (!Number.isFinite(currentBalance) || currentBalance < 0) {
        const err = new Error('The existing FundB reward ledger contains an invalid balance.');
        err.statusCode = 409;
        err.type = 'invalid_reward_ledger_values';
        throw err;
      }
      const nextBalance = Math.round((currentBalance + 3) * 1000000) / 1000000;
      const claimedAt = new Date(nowMs).toISOString();
      const ledgerRowId = ledger ? String(ledger.$id) : deterministicRowId('fundb-user-ledger', user.$id);
      const ledgerData = {
        userId: user.$id,
        testnetBalance: nextBalance,
        sessionStartTime: new Date(Date.parse(session.start_time)).toISOString(),
        sessionEndTime: new Date(Date.parse(session.end_time)).toISOString(),
        lastClaimAt: claimedAt,
        consecutiveDays: streakResult.consecutiveDays
      };
      const operations = [
        ledger ? {
          action: 'update',
          databaseId: DATABASE_ID,
          tableId: ledgerTableId,
          rowId: ledgerRowId,
          data: ledgerData
        } : {
          action: 'create',
          databaseId: DATABASE_ID,
          tableId: ledgerTableId,
          rowId: ledgerRowId,
          data: {
            ...ledgerData,
            sessionStartTime: new Date(Date.parse(session.start_time)).toISOString(),
            sessionEndTime: new Date(Date.parse(session.end_time)).toISOString(),
            adCompletionsToday: 0,
            consecutiveDays: streakResult.consecutiveDays
          }
        },
        {
          action: 'create',
          databaseId: DATABASE_ID,
          tableId: auditTableId,
          rowId: auditRowId,
          data: {
            userId: user.$id,
            eventType: 'SESSION_CLAIM',
            amount: 3,
            // The existing Appwrite audit schema marks txHash as required.
            // This is an off-chain test-ledger claim, so store an empty value;
            // never fabricate a blockchain transaction hash.
            txHash: '',
            timestamp: claimedAt
          }
        }
      ];
      try {
        await runRewardTransaction(operations, adminHeaders);
      } catch (claimError) {
        if (claimError && (claimError.statusCode === 409 ||
            claimError.type === 'transaction_conflict' ||
            claimError.type === 'row_already_exists')) {
          let alreadyClaimed = false;
          try {
            await appwriteRequest(auditPath + '/' + encodeURIComponent(auditRowId), 'GET', adminHeaders);
            alreadyClaimed = true;
          } catch (_) {}
          return json(res, 409, {
            ok: false,
            code: alreadyClaimed ? 'MINING_REWARD_ALREADY_CLAIMED' : 'MINING_CLAIM_CONFLICT',
            message: alreadyClaimed
              ? 'This 24-hour mining session has already been claimed.'
              : 'A mining claim was processed at the same time. Refresh your mining status before retrying.'
          }, origin);
        }
        throw claimError;
      }
      return json(res, 200, {
        ok: true,
        claimed: true,
        sessionId: String(session.$id),
        claimedAmount: 3,
        confirmedBalance: nextBalance,
        claimedAt,
        consecutiveDays: streakResult.consecutiveDays,
        withdrawalStreakComplete: streakResult.withdrawalStreakComplete,
        rewardUnit: 'tFUNDB',
        transferable: false,
        network: 'BSC testnet preview'
      }, origin);
    }

    if (requestBody.action === 'miningStatus') {
      // Read-only mining and reward status. All identity and timing inputs are
      // server-derived; the browser only animates the returned server snapshot.
      const queries = [
        { method: 'equal', attribute: 'user_id', values: [user.$id] },
        { method: 'equal', attribute: 'status', values: ['active'] },
        { method: 'limit', values: [100] }
      ];
      const adminHeaders = { 'X-Appwrite-Project': PROJECT_ID, 'X-Appwrite-Key': functionKey };
      const miningSessionsTableId = await resolveMiningSessionsTableId(adminHeaders);
      const result = await appwriteRequest(
        miningSessionsTablePath(miningSessionsTableId) + '?' + appwriteQueryString(queries),
        'GET',
        adminHeaders
      );
      const serverNow = new Date();
      const nowMs = serverNow.getTime();

      let rewardTables = null;
      let ledger = null;
      let rewardLedgerReady = false;
      try {
        rewardTables = await loadRewardTables(adminHeaders, log);
        ledger = await findUserLedger(rewardTables.ledgerPath, user.$id, adminHeaders);
        const statusBalance = ledger ? Number(ledger.testnetBalance || 0) : 0;
        if (!Number.isFinite(statusBalance) || statusBalance < 0) {
          throw new Error('The existing FundB reward ledger contains an invalid balance.');
        }
        rewardLedgerReady = true;
      } catch (rewardReadError) {
        log('FundB reward status unavailable; mining session status remains available: ' + JSON.stringify({
          stage: rewardReadError && rewardReadError.fundbStage ? String(rewardReadError.fundbStage) : 'reward_status_read',
          table: rewardReadError && rewardReadError.fundbTableName ? String(rewardReadError.fundbTableName) : null,
          tableId: rewardReadError && rewardReadError.fundbTableId ? String(rewardReadError.fundbTableId) : null,
          databaseId: DATABASE_ID,
          statusCode: Number(rewardReadError && rewardReadError.statusCode) || null,
          type: rewardReadError && rewardReadError.type ? String(rewardReadError.type).slice(0, 80) : null,
          code: rewardReadError && rewardReadError.code ? String(rewardReadError.code).slice(0, 80) : null,
          message: rewardReadError && rewardReadError.message ? String(rewardReadError.message).replace(/[\\r\\n]+/g, ' ').slice(0, 180) : 'Unknown reward lookup error'
        }));
      }

      const sessions = await Promise.all((result.rows || []).map(async row => {
        const startMs = Date.parse(row.start_time);
        const endMs = Date.parse(row.end_time);
        const validStart = Number.isFinite(startMs);
        const validEnd = Number.isFinite(endMs);
        const validWindow = validStart && validEnd && startMs <= nowMs &&
          endMs - startMs === 24 * 60 * 60 * 1000 && Number(row.duration_hours) === 24;
        const isActive = validWindow && endMs > nowMs &&
          String(row.status || '').toLowerCase() === 'active';
        let claimed = false;
        let claimable = false;
        if (rewardLedgerReady && validWindow && endMs <= nowMs &&
            String(row.status || '').toLowerCase() === 'active') {
          const auditRowId = deterministicRowId('fundb-session-claim', row.$id);
          try {
            await appwriteRequest(
              rewardTables.auditPath + '/' + encodeURIComponent(auditRowId),
              'GET', adminHeaders
            );
            claimed = true;
          } catch (auditError) {
            if (auditError.statusCode === 404 || auditError.type === 'row_not_found') claimable = true;
            else {
              log('FundB claim marker lookup failed safely: ' + JSON.stringify({
                statusCode: Number(auditError && auditError.statusCode) || null,
                type: auditError && auditError.type ? String(auditError.type).slice(0, 80) : null
              }));
            }
          }
        }
        return {
          id: String(row.$id || ''),
          startTime: validStart ? new Date(startMs).toISOString() : null,
          endTime: validEnd ? new Date(endMs).toISOString() : null,
          status: String(row.status || 'unknown').slice(0, 20),
          durationHours: Number.isInteger(Number(row.duration_hours)) ? Number(row.duration_hours) : null,
          isActive,
          claimed,
          claimable,
          remainingSeconds: isActive ? Math.ceil((endMs - nowMs) / 1000) : 0
        };
      }));

      const activeSession = sessions.find(session => session.isActive) || null;
      const claimableSession = sessions.find(session => session.claimable) || null;
      const confirmedBalance = ledger ? Number(ledger.testnetBalance || 0) : 0;
      const accrualSession = activeSession || claimableSession;
      let liveSessionEarned = 0;
      let remainingSeconds = 0;
      if (rewardLedgerReady && accrualSession) {
        try {
          const accrued = rewardTables.reward.calculateSessionAccrual(accrualSession.startTime, nowMs);
          liveSessionEarned = accrued.earned;
          remainingSeconds = accrued.remainingSeconds;
        } catch (_) {}
      }
      return json(res, 200, {
        ok: true,
        serverTime: serverNow.toISOString(),
        sessions,
        activeSession,
        claimableSession,
        confirmedBalance: Number.isFinite(confirmedBalance) && confirmedBalance >= 0 ? confirmedBalance : 0,
        liveSessionEarned,
        displayedBalance: (Number.isFinite(confirmedBalance) && confirmedBalance >= 0 ? confirmedBalance : 0) + liveSessionEarned,
        illustrativeUsdPerToken: 0.60,
        illustrativeTargetUsdValue: ((Number.isFinite(confirmedBalance) && confirmedBalance >= 0 ? confirmedBalance : 0) + liveSessionEarned) * 0.60,
        remainingSeconds,
        rewardLedgerReady,
        sessionStartEnabled: !activeSession && !claimableSession,
        rewardClaimEnabled: Boolean(claimableSession),
        rewardsEnabled: rewardLedgerReady,
        rewardRatePerSecond: 3 / 86400,
        rewardPerFullSession: 3,
        rewardUnit: 'tFUNDB',
        transferable: false,
        network: 'BSC testnet preview'
      }, origin);
    }

    if (requestBody.action === 'miningStart') {
      // Free, ad-free 24-hour session. Accrual is recorded against the server
      // ledger; confirmed balance changes only after the authenticated claim.
      // The dedicated lock table is mandatory: fail closed until configured.
      const locksTableId = MINING_LOCKS_TABLE_ID;

      const adminHeaders = {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      };
      const miningSessionsTableId = await resolveMiningSessionsTableId(adminHeaders);
      const nowMs = Date.now();
      const startTime = new Date(nowMs).toISOString();
      const endTime = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();

      // Reward tables are optional for free mining. A ledger/schema outage must
      // never prevent an authenticated user from starting the ad-free session.
      // Claiming remains unavailable until the reward tables can be verified.
      let rewardTables = null;
      let existingLedger = null;
      let currentBalance = null;
      let rewardLedgerReady = false;
      try {
        rewardTables = await loadRewardTables(adminHeaders);
        existingLedger = await findUserLedger(rewardTables.ledgerPath, user.$id, adminHeaders);
        currentBalance = existingLedger ? Number(existingLedger.testnetBalance || 0) : 0;
        if (!Number.isFinite(currentBalance) || currentBalance < 0) {
          throw new Error('The existing FundB reward ledger contains an invalid balance.');
        }
        rewardLedgerReady = true;
      } catch (rewardReadError) {
        rewardTables = null;
        existingLedger = null;
        currentBalance = null;
        log('FundB reward ledger unavailable; continuing free mining without reward writes: ' + JSON.stringify({
          statusCode: Number(rewardReadError && rewardReadError.statusCode) || null,
          type: rewardReadError && rewardReadError.type ? String(rewardReadError.type).slice(0, 80) : null,
          code: rewardReadError && rewardReadError.code ? String(rewardReadError.code).slice(0, 80) : null
        }));
      }

      // Evaluate the seven-day streak at the server-recorded start time.
      // A missed next-session window resets the streak in the same transaction
      // that creates the next session; a future/invalid prior claim fails closed.
      let startStreakDecision = null;
      if (rewardLedgerReady && existingLedger) {
        const streakDays = Number(existingLedger.consecutiveDays ?? 0);
        if (!Number.isInteger(streakDays) || streakDays < 0) {
          return json(res, 409, {
            ok: false,
            code: 'INVALID_MINING_STREAK',
            message: 'Your mining streak record needs review before a new session can start.'
          }, origin);
        }
        try {
          const { getSessionStartDecision } = require('./mining-rules');
          startStreakDecision = getSessionStartDecision({
            consecutiveDays: streakDays,
            lastClaimAt: existingLedger.lastClaimAt || null,
            now: new Date(nowMs)
          });
        } catch (_) {
          return json(res, 409, {
            ok: false,
            code: 'INVALID_MINING_STREAK_TIMESTAMP',
            message: 'Your previous mining claim timestamp could not be verified. Please contact FundB Support.'
          }, origin);
        }
        if (!startStreakDecision.allowed) {
          return json(res, 409, {
            ok: false,
            code: 'MINING_STREAK_TIMESTAMP_IN_FUTURE',
            message: 'Your previous mining claim timestamp is ahead of server time. Please contact FundB Support.'
          }, origin);
        }
      }

      // Check existing session history first. Only the verified account ID is used.
      const existingQuery = [
        { method: 'equal', attribute: 'user_id', values: [user.$id] },
        { method: 'equal', attribute: 'status', values: ['active'] },
        { method: 'limit', values: [100] }
      ];
      const existingResult = await appwriteRequest(
        miningSessionsTablePath(miningSessionsTableId) + '?' + appwriteQueryString(existingQuery),
        'GET',
        adminHeaders
      );
      const activeSession = (existingResult.rows || []).find(row =>
        String(row.status || '').toLowerCase() === 'active' &&
        Number.isFinite(Date.parse(row.end_time)) &&
        Date.parse(row.end_time) > nowMs
      );
      if (activeSession) {
        return json(res, 409, {
          ok: false,
          code: 'ACTIVE_MINING_SESSION_EXISTS',
          message: 'Your 24-hour mining session is already active.',
          endTime: new Date(Date.parse(activeSession.end_time)).toISOString()
        }, origin);
      }

      // Never begin a new cycle while an earlier completed session is unclaimed.
      // A deterministic audit-row ID is the durable, transactionally-created
      // claim marker; no extra column or mutation to mining_sessions is needed.
      const unclaimedExpired = [];
      for (const row of existingResult.rows || []) {
        if (String(row.status || '').toLowerCase() !== 'active') continue;
        const priorStart = Date.parse(row.start_time);
        const priorEnd = Date.parse(row.end_time);
        if (!Number.isFinite(priorStart) || !Number.isFinite(priorEnd) ||
            priorStart > nowMs || priorEnd - priorStart !== 24 * 60 * 60 * 1000 ||
            Number(row.duration_hours) !== 24) {
          return json(res, 409, {
            ok: false,
            code: 'MINING_SESSION_HISTORY_REQUIRES_REVIEW',
            message: 'An existing mining session has invalid timing data. Please contact FundB Support before starting another session.'
          }, origin);
        }
        if (priorEnd > nowMs) continue;
        const priorClaimId = deterministicRowId('fundb-session-claim', row.$id);
        if (!rewardTables) continue;
        try {
          await appwriteRequest(
            rewardTables.auditPath + '/' + encodeURIComponent(priorClaimId),
            'GET', adminHeaders
          );
        } catch (auditError) {
          if (auditError.statusCode === 404 || auditError.type === 'row_not_found') {
            unclaimedExpired.push(row);
          } else {
            throw auditError;
          }
        }
      }
      if (unclaimedExpired.length) {
        return json(res, 409, {
          ok: false,
          code: 'MINING_CLAIM_REQUIRED',
          message: 'Claim your completed 24-hour mining session before starting another one.',
          claimRequired: true
        }, origin);
      }

      // A stable per-user lock row serializes starts. Existing lock rows are
      // updated transactionally; first-time lock rows use a deterministic ID.
      const lockRowId = crypto.createHash('sha256')
        .update('fundb-mining-lock:' + user.$id, 'utf8')
        .digest('hex')
        .slice(0, 36);
      const locksPath = '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
        '/tables/' + encodeURIComponent(locksTableId) + '/rows';
      let existingLock = null;
      try {
        existingLock = await appwriteRequest(
          locksPath + '/' + encodeURIComponent(lockRowId),
          'GET',
          adminHeaders
        );
      } catch (lookupError) {
        if (lookupError.statusCode !== 404 && lookupError.type !== 'row_not_found') throw lookupError;
      }
      if (existingLock && Number.isFinite(Date.parse(existingLock.lock_expires_at)) &&
          Date.parse(existingLock.lock_expires_at) > nowMs) {
        return json(res, 409, {
          ok: false,
          code: 'ACTIVE_MINING_SESSION_EXISTS',
          message: 'Your 24-hour mining session is already active.',
          endTime: new Date(Date.parse(existingLock.lock_expires_at)).toISOString()
        }, origin);
      }

      const sessionRowId = crypto.randomUUID();
      const lockData = {
        user_id: user.$id,
        session_id: sessionRowId,
        lock_expires_at: endTime
      };
      const operations = [
        ...(rewardLedgerReady && existingLedger && startStreakDecision && startStreakDecision.streakReset ? [{
          action: 'update',
          databaseId: DATABASE_ID,
          tableId: rewardTables.ledgerTableId,
          rowId: String(existingLedger.$id),
          data: { consecutiveDays: 0 }
        }] : []),
        {
          action: existingLock ? 'update' : 'create',
          databaseId: DATABASE_ID,
          tableId: locksTableId,
          rowId: lockRowId,
          data: lockData
        },
        {
          action: 'create',
          databaseId: DATABASE_ID,
          tableId: miningSessionsTableId,
          rowId: sessionRowId,
          data: {
            user_id: user.$id,
            start_time: startTime,
            end_time: endTime,
            status: 'active',
            reward_points: 0,
            duration_hours: 24
          }
        }
      ];

      let transactionId = '';
      try {
        const transaction = await appwriteRequest('/tablesdb/transactions', 'POST', adminHeaders, { ttl: 60 });
        transactionId = String(transaction.$id || '');
        if (!transactionId) throw new Error('Appwrite did not return a mining transaction ID.');
        await appwriteRequest(
          '/tablesdb/transactions/' + encodeURIComponent(transactionId) + '/operations',
          'POST',
          adminHeaders,
          { operations }
        );
        await appwriteRequest(
          '/tablesdb/transactions/' + encodeURIComponent(transactionId),
          'PATCH',
          adminHeaders,
          { commit: true }
        );
      } catch (startError) {
        if (transactionId) {
          try {
            await appwriteRequest(
              '/tablesdb/transactions/' + encodeURIComponent(transactionId),
              'PATCH',
              adminHeaders,
              { rollback: true }
            );
          } catch (_) {
            // A committed transaction cannot be rolled back; preserve the original result.
          }
        }
        if (startError && (startError.statusCode === 409 ||
            startError.type === 'transaction_conflict' ||
            startError.type === 'row_already_exists')) {
          return json(res, 409, {
            ok: false,
            code: 'MINING_START_CONFLICT',
            message: 'A mining session was started at the same time. Refresh your mining status before trying again.'
          }, origin);
        }
        throw startError;
      }

      return json(res, 201, {
        ok: true,
        session: {
          id: sessionRowId,
          startTime,
          endTime,
          durationHours: 24,
          status: 'active'
        },
        adRequired: false,
        rewardPoints: 0,
        confirmedBalance: currentBalance,
        rewardLedgerReady,
        rewardsEnabled: rewardLedgerReady,
        rewardClaimEnabled: false,
        rewardUnit: 'tFUNDB',
        transferable: false,
        network: 'BSC testnet preview'
      }, origin);
    }

    if (requestBody.action === 'transactionHistory') {
      // Resolve the dedicated ledger by its exact display name in the configured database.
      // The table's internal ID can differ from its display name; never guess it.
      const tableList = await appwriteRequest(
        '/tablesdb/' + encodeURIComponent(DATABASE_ID) + '/tables?search=' + encodeURIComponent('Transactions'),
        'GET',
        { 'X-Appwrite-Project': PROJECT_ID, 'X-Appwrite-Key': functionKey }
      );
      const ledgerMatches = (tableList.tables || []).filter(table =>
        String(table.name || '').trim().toLowerCase() === 'fundb transactions'
      );
      if (ledgerMatches.length !== 1) {
        const err = new Error(ledgerMatches.length
          ? 'More than one table is named FundB Transactions in the configured database. No transaction data was changed.'
          : 'The FundB Transactions table was not found in database ' + DATABASE_ID + '. Check the database and table in Appwrite; no transaction data was changed.');
        err.statusCode = ledgerMatches.length ? 409 : 404;
        err.type = ledgerMatches.length ? 'duplicate_ledger_table' : 'ledger_table_not_found';
        throw err;
      }
      const transactionsTableId = String(ledgerMatches[0].$id || ledgerMatches[0].id || '').trim();
      if (!transactionsTableId) {
        throw new Error('Appwrite returned the FundB Transactions table without an internal ID.');
      }
      const ledgerPath = '/tablesdb/' + encodeURIComponent(DATABASE_ID) +
        '/tables/' + encodeURIComponent(transactionsTableId) + '/rows';
      const ledgerQueries = [
        { method: 'equal', attribute: 'userId', values: [user.$id] },
        { method: 'orderDesc', attribute: '$createdAt' },
        { method: 'limit', values: [50] }
      ];
      const ledgerQueryString = ledgerQueries
        .map(query => 'queries[]=' + encodeURIComponent(JSON.stringify(query))).join('&');
      const ledgerResult = await appwriteRequest(ledgerPath + '?' + ledgerQueryString, 'GET', {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      });
      const transactions = (ledgerResult.rows || []).map(row => ({
        type: String(row.type || 'Transaction').slice(0, 40),
        amount: Number(row.amount),
        status: String(row.status || 'pending').slice(0, 30),
        reference: String(row.reference || '').slice(0, 120),
        description: String(row.description || '').slice(0, 240),
        createdAt: row.createdAt || row.$createdAt || null
      })).filter(row => Number.isFinite(row.amount) && row.amount >= 0);
      return json(res, 200, { ok: true, transactions }, origin);
    }


    // Mission submissions use the authenticated Appwrite account ID. The
    // caller cannot choose a userId, status, reviewer, or reward amount.
    const missionActions = new Set([
      'submitMission',
      'myMissionSubmissions',
      'adminMissionQueue',
      'reviewMissionSubmission'
    ]);
    if (missionActions.has(requestBody.action)) {
      const missionHeaders = {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-Key': functionKey
      };
      const submissionsPath = missionSubmissionsTablePath();

      if (requestBody.action === 'submitMission') {
        const missionId = String(requestBody.missionId || '').trim();
        const evidence = String(requestBody.evidence || '').trim();
        if (!ALLOWED_MISSION_IDS.has(missionId)) {
          return json(res, 400, {
            ok: false, code: 'INVALID_MISSION_ID',
            message: 'A valid mission ID is required.'
          }, origin);
        }
        if (!evidence || evidence.length > 2000) {
          return json(res, 400, {
            ok: false, code: 'INVALID_EVIDENCE',
            message: 'Evidence is required and must be 2,000 characters or fewer.'
          }, origin);
        }
        // Stable row ID makes retries idempotent for this user + mission pair.
        const rowId = crypto.createHash('sha256')
          .update(user.$id + ':' + missionId)
          .digest('hex')
          .slice(0, 32);
        try {
          const created = await appwriteRequest(submissionsPath, 'POST', missionHeaders, {
            rowId,
            data: {
              userId: user.$id,
              missionId,
              evidence,
              status: 'pending',
              reviewer: '',
              approvedPoints: 0,
              submittedAt: new Date().toISOString(),
              rejectionReason: ''
              // reviewedAt is intentionally omitted until a reviewer acts.
            }
          });
          return json(res, 201, {
            ok: true,
            submission: {
              id: created.$id,
              missionId: created.missionId,
              status: created.status,
              submittedAt: created.submittedAt
            },
            rewardsEnabled: false
          }, origin);
        } catch (createError) {
          if (createError && (createError.statusCode === 409 || createError.type === 'row_already_exists')) {
            try {
              const existing = await appwriteRequest(
                submissionsPath + '/' + encodeURIComponent(rowId),
                'GET',
                missionHeaders
              );
              return json(res, 200, {
                ok: true,
                duplicate: true,
                submission: {
                  id: existing.$id,
                  missionId: existing.missionId,
                  status: existing.status,
                  submittedAt: existing.submittedAt
                },
                rewardsEnabled: false
              }, origin);
            } catch (_) {
              // A conflict without this user's deterministic row usually means
              // the unique index is too broad (e.g. missionId alone).
              return json(res, 409, {
                ok: false,
                code: 'MISSION_UNIQUE_INDEX_MISCONFIGURED',
                message: 'The mission uniqueness index must contain both userId and missionId. No submission was created.'
              }, origin);
            }
          }
          throw createError;
        }
      }

      if (requestBody.action === 'myMissionSubmissions') {
        const rows = await listMissionSubmissions([
          { method: 'equal', attribute: 'userId', values: [user.$id] },
          { method: 'orderDesc', attribute: 'submittedAt' },
          { method: 'limit', values: [100] }
        ], missionHeaders);
        return json(res, 200, {
          ok: true,
          submissions: rows.map(row => ({
            id: row.$id,
            missionId: row.missionId,
            evidence: row.evidence,
            status: row.status,
            submittedAt: row.submittedAt,
            reviewedAt: row.reviewedAt || null,
            approvedPoints: Number(row.approvedPoints || 0),
            rejectionReason: row.rejectionReason || ''
          })),
          rewardsEnabled: false
        }, origin);
      }

      const adminIds = (process.env.FUNDB_ADMIN_USER_IDS || '')
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
      if (!adminIds.includes(user.$id)) {
        return json(res, 403, {
          ok: false,
          code: 'ADMIN_ONLY',
          message: 'This action is restricted to authorized FundB reviewers.'
        }, origin);
      }

      if (requestBody.action === 'adminMissionQueue') {
        const rows = await listMissionSubmissions([
          { method: 'equal', attribute: 'status', values: ['pending'] },
          { method: 'orderDesc', attribute: 'submittedAt' },
          { method: 'limit', values: [100] }
        ], missionHeaders);
        return json(res, 200, {
          ok: true,
          submissions: rows.map(row => ({
            id: row.$id,
            userId: row.userId,
            missionId: row.missionId,
            evidence: row.evidence,
            status: row.status,
            submittedAt: row.submittedAt
          })),
          rewardsEnabled: false
        }, origin);
      }

      const submissionId = String(requestBody.submissionId || '').trim();
      const decision = String(requestBody.decision || '').trim().toLowerCase();
      const reason = String(requestBody.rejectionReason || '').trim();
      if (!/^[A-Za-z0-9_-]{1,36}$/.test(submissionId) ||
          decision !== 'reject' || !reason || reason.length > 500) {
        return json(res, 400, {
          ok: false,
          code: 'INVALID_REVIEW',
          message: 'Only rejection with a reason (up to 500 characters) is enabled. Point approval remains disabled until the rewards ledger is verified.'
        }, origin);
      }
      const target = await appwriteRequest(
        submissionsPath + '/' + encodeURIComponent(submissionId),
        'GET',
        missionHeaders
      );
      if (target.status !== 'pending') {
        return json(res, 409, {
          ok: false,
          code: 'ALREADY_REVIEWED',
          message: 'This submission is no longer pending.'
        }, origin);
      }
      const updated = await appwriteRequest(
        submissionsPath + '/' + encodeURIComponent(submissionId),
        'PATCH',
        missionHeaders,
        {
          data: {
            status: 'rejected',
            reviewer: user.$id,
            reviewedAt: new Date().toISOString(),
            rejectionReason: reason
          }
        }
      );
      return json(res, 200, {
        ok: true,
        submission: {
          id: updated.$id,
          status: updated.status,
          reviewedAt: updated.reviewedAt
        },
        rewardsEnabled: false
      }, origin);
    }

    const submittedReferralCode = String(requestBody.referralCode || '').trim().toUpperCase();
    const validReferralCodeSubmitted = /^FB[A-Z0-9]{8}$/.test(submittedReferralCode);
    log('Referral request diagnostics: ' + JSON.stringify({ bodyParsed: Boolean(req.bodyJson || req.body), referralCodeSubmitted: Boolean(submittedReferralCode), referralCodeFormatValid: validReferralCodeSubmitted }));

    // Use the function's server-side key only after verifying the caller.
    const queryList = [
      { method: 'equal', attribute: 'userId', values: [user.$id] },
      { method: 'limit', values: [1] }
    ];
    const queryString = queryList.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
    const adminHeaders = {
      'X-Appwrite-Project': PROJECT_ID,
      'X-Appwrite-Key': functionKey
    };

    // Both mappings appeared in earlier FundB setup records. Probe the known
    // pairs and prefer the one that already contains this user's saved profile.
    // This prevents a wrong default from creating duplicate profiles elsewhere.
    // Live Appwrite diagnostics confirmed fundB_database exists. The other
    // historical database identifiers returned database_not_found, so skip them.
    const knownProfileTableIds = [
      '6aedcd650007f44a070f',
      '6afea0720025daaed040',
      '6afbee8500163626863a',
      '6afd028f002b30f3902b'
    ];
    // Discover the real internal table ID from Appwrite itself instead of
    // relying on IDs copied from old screenshots or earlier guesses. This is
    // read-only and selects only the exact Profile table in the verified DB.
    let discoveredProfileTableIds = [];
    try {
      const tableList = await appwriteRequest(
        '/tablesdb/' + encodeURIComponent(DATABASE_ID) + '/tables?search=' + encodeURIComponent('Profile'),
        'GET',
        adminHeaders
      );
      discoveredProfileTableIds = (tableList.tables || [])
        .filter(table => String(table.name || '').trim().toLowerCase() === 'profile')
        .map(table => ({ tableId: table.$id || table.id, tableName: String(table.name || '').trim() }))
        .filter(table => typeof table.tableId === 'string' && table.tableId.length > 0);
      log('FundB Profile table discovery: ' + JSON.stringify({
        databaseId: DATABASE_ID,
        exactProfileTableMatches: discoveredProfileTableIds.length
      }));
    } catch (discoveryError) {
      // Listing tables requires the tables.read API-key scope. If it is not
      // granted, retain the safe read-only candidate checks below and report
      // the permission failure without exposing the key.
      log('FundB table listing unavailable; falling back to known read-only candidates: ' + JSON.stringify({
        statusCode: Number(discoveryError && discoveryError.statusCode) || null,
        type: discoveryError && discoveryError.type ? String(discoveryError.type).slice(0, 80) : null,
        message: discoveryError && discoveryError.message ? String(discoveryError.message).slice(0, 140) : 'Unknown listing error'
      }));
    }
    // Probe the verified database, discovered Profile ID, configured mapping,
    // and historical IDs. Duplicate pairs are removed below.
    const tableCandidates = [
      ...discoveredProfileTableIds.map(table => ({ databaseId: DATABASE_ID, tableId: table.tableId, tableName: table.tableName })),
      { databaseId: DATABASE_ID, tableId: PROFILE_TABLE_ID, tableName: PROFILE_TABLE_ID === 'Profile' ? 'Profile' : null },
      ...knownProfileTableIds.map(tableId => ({ databaseId: DATABASE_ID, tableId, tableName: null }))
    ];
    const uniqueCandidates = tableCandidates.filter((candidate, index, all) =>
      all.findIndex(item => item.databaseId === candidate.databaseId && item.tableId === candidate.tableId) === index
    );
    const validTables = [];
    const candidateDiagnostics = [];
    let lastTableError = null;
    for (const candidate of uniqueCandidates) {
      const candidatePath = '/tablesdb/' + encodeURIComponent(candidate.databaseId) +
        '/tables/' + encodeURIComponent(candidate.tableId) + '/rows';
      try {
        const candidateRows = await appwriteRequest(candidatePath + '?' + queryString, 'GET', adminHeaders);
        const candidateResult = {
          databaseId: candidate.databaseId,
          tableId: candidate.tableId,
          tableName: candidate.tableName || null,
          tablePath: candidatePath,
          profile: (candidateRows.rows || [])[0] || null
        };
        validTables.push(candidateResult);
        candidateDiagnostics.push({
          databaseId: candidate.databaseId,
          tableId: candidate.tableId,
          status: 'reachable',
          matchingProfile: Boolean(candidateResult.profile)
        });
      } catch (candidateError) {
        lastTableError = candidateError;
        candidateDiagnostics.push({
          databaseId: candidate.databaseId,
          tableId: candidate.tableId,
          status: Number(candidateError && candidateError.statusCode) || null,
          type: candidateError && candidateError.type ? String(candidateError.type).slice(0, 80) : null,
          message: candidateError && candidateError.message ? String(candidateError.message).slice(0, 140) : 'Unknown lookup error'
        });
        // A bad or stale environment-variable mapping must not prevent
        // discovery of the other known tables. All candidate operations here
        // are read-only, so continue collecting diagnostics for every pair.
        log('FundB table candidate lookup failed; safely checking the next known mapping: ' + JSON.stringify({
          databaseId: candidate.databaseId,
          tableId: candidate.tableId,
          statusCode: Number(candidateError && candidateError.statusCode) || null,
          type: candidateError && candidateError.type ? String(candidateError.type).slice(0, 80) : null,
          message: candidateError && candidateError.message ? String(candidateError.message).replace(/[\r\n]+/g, ' ').slice(0, 140) : 'Unknown lookup error'
        }));
        continue;
      }
    }
    const profileMatches = validTables.filter(candidate => candidate.profile);
    const candidateSummary = candidateDiagnostics.map(item =>
      item.databaseId + '/' + item.tableId + '=' +
      (item.status === 'reachable' ? 'reachable' : (item.status === null ? 'unknown' : 'HTTP ' + item.status)) +
      (item.type ? ':' + item.type : '') +
      (item.message ? ':' + String(item.message).replace(/[;\r\n]+/g, ' ').slice(0, 100) : '') +
      (item.matchingProfile ? ':profile-match' : '') +
      (item.hasRows ? ':has-rows' : '')
    ).join('; ');
    // The dashboard's canonical FundB table is explicitly named "Profile"
    // (capital P). If both legacy case-variant tables contain this user, use
    // the unique exact-case canonical table. Do not merge, overwrite, or delete
    // either row. If exact-case discovery is unavailable or ambiguous, stop.
    const canonicalProfileMatches = profileMatches.filter(candidate => candidate.tableName === 'Profile');
    if (profileMatches.length > 1 && canonicalProfileMatches.length !== 1) {
      throw new Error('More than one candidate table contains this signed-in user profile, and the canonical Profile table could not be identified uniquely. No profile or referral data was changed. Candidates: ' + candidateSummary);
    }
    let selectedTable = profileMatches.length > 1 ? canonicalProfileMatches[0] : (profileMatches[0] || null);
    if (!selectedTable && validTables.length === 1) {
      // A single reachable table in the verified database is unambiguous.
      // If several tables are reachable, never guess based on row counts:
      // another FundB table may contain unrelated or legacy data.
      selectedTable = validTables[0];
    }
    if (!selectedTable && validTables.length > 1) {
      throw new Error('Multiple candidate FundB tables are reachable but none matched this user. No profile was created or changed. Candidates: ' + candidateSummary);
    }
    if (!selectedTable) {
      const discoveryError = new Error('No supplied FundB table mapping was reachable. Candidates: ' + candidateSummary);
      discoveryError.statusCode = lastTableError && lastTableError.statusCode ? lastTableError.statusCode : null;
      discoveryError.type = 'FUNDB_TABLE_MAPPING_NOT_RESOLVED';
      throw discoveryError;
    }
    const tablePath = selectedTable.tablePath;
    let profile = selectedTable.profile;
    // Legacy candidate IDs are read-only unless Appwrite itself confirmed the exact Profile table.
    const profileTableWasDiscovered = discoveredProfileTableIds.some(table => table.tableId === selectedTable.tableId);
    log('Resolved FundB profile table: ' + JSON.stringify({
      databaseId: selectedTable.databaseId,
      tableId: selectedTable.tableId,
      existingProfileFound: Boolean(profile)
    }));
    if (profile) {
      if (!profileTableWasDiscovered) {
        log('Found an existing profile through a legacy table candidate; keeping this fallback read-only until exact Profile table discovery succeeds.');
      } else {
      log('Existing FundB profile found.');
      // A new account may have had its cloud profile created before the invite
      // code arrived. Allow one-time attribution only while referred_by is empty.
      const existingReferrer = String(profile.referred_by || '').trim();
      if (!existingReferrer && /^FB[A-Z0-9]{8}$/.test(submittedReferralCode)) {
        const referralQuery = [
          { method: 'equal', attribute: 'referralCode', values: [submittedReferralCode] },
          { method: 'limit', values: [1] }
        ];
        const referralQueryString = referralQuery.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
        const referralMatches = await appwriteRequest(tablePath + '?' + referralQueryString, 'GET', adminHeaders);
        const candidate = (referralMatches.rows || [])[0];
        const eligibleReferrer = candidate && candidate.userId && candidate.userId !== user.$id ? candidate : null;
        log('Existing-profile referral lookup: ' + JSON.stringify({ matchingReferrerFound: Boolean(eligibleReferrer), selfReferralRejected: Boolean(candidate && candidate.userId === user.$id) }));
        if (eligibleReferrer) {
          const updatedProfile = await appwriteRequest(
            tablePath + '/' + encodeURIComponent(profile.$id),
            'PATCH', adminHeaders, { data: { referred_by: eligibleReferrer.userId } }
          );
          profile = updatedProfile;
          log('Saved referral attribution on existing profile.');
          try {
            // Recompute from saved relationships instead of incrementing. This
            // makes concurrent profile refreshes idempotent and prevents a
            // duplicate count if two requests attach the same existing profile.
            const referredQuery = [
              { method: 'equal', attribute: 'referred_by', values: [eligibleReferrer.userId] },
              { method: 'limit', values: [1] }
            ];
            const referredQueryString = referredQuery.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
            const referredRows = await appwriteRequest(tablePath + '?' + referredQueryString, 'GET', adminHeaders);
            const exactReferralCount = Number(referredRows.total);
            if (!Number.isInteger(exactReferralCount) || exactReferralCount < 0) {
              throw new Error('Appwrite returned an invalid referral relationship count.');
            }
            await appwriteRequest(
              tablePath + '/' + encodeURIComponent(eligibleReferrer.$id),
              'PATCH', adminHeaders, { data: { total_referrals: exactReferralCount } }
            );
            log('Reconciled inviter referral counter after saving existing-profile attribution: ' + JSON.stringify({ relationshipCount: exactReferralCount }));
          } catch (reconcileError) {
            log('Referral attribution saved, but inviter counter reconciliation failed: ' + JSON.stringify({
              statusCode: reconcileError && reconcileError.statusCode,
              type: reconcileError && reconcileError.type,
              message: reconcileError && reconcileError.message
            }));
          }
        }
      } else if (existingReferrer) {
        log('Existing profile already has a referrer; attribution was not changed.');
        // Reconcile the inviter's counter from the saved relationship on every
        // profile sync. This is idempotent and does not depend on the invite URL
        // still being present after the first registration.
        try {
          const inviterQuery = [
            { method: 'equal', attribute: 'userId', values: [existingReferrer] },
            { method: 'limit', values: [1] }
          ];
          const inviterQueryString = inviterQuery.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
          const inviterMatches = await appwriteRequest(tablePath + '?' + inviterQueryString, 'GET', adminHeaders);
          const inviter = (inviterMatches.rows || [])[0];
          if (inviter && inviter.userId !== user.$id) {
            const referredQuery = [
              { method: 'equal', attribute: 'referred_by', values: [existingReferrer] },
              { method: 'limit', values: [1] }
            ];
            const referredQueryString = referredQuery.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
            const referredRows = await appwriteRequest(tablePath + '?' + referredQueryString, 'GET', adminHeaders);
            const exactReferralCount = Number(referredRows.total);
            if (Number.isInteger(exactReferralCount) && exactReferralCount >= 0) {
              await appwriteRequest(
                tablePath + '/' + encodeURIComponent(inviter.$id),
                'PATCH', adminHeaders, { data: { total_referrals: exactReferralCount } }
              );
              log('Reconciled inviter referral counter from saved referral relationships: ' + JSON.stringify({ relationshipCount: exactReferralCount }));
            } else {
              log('Referral counter reconciliation skipped: Appwrite returned an invalid relationship count.');
            }
          } else {
            log('Referral counter reconciliation skipped: saved inviter profile was not found.');
          }
        } catch (reconcileError) {
          log('Referral counter reconciliation failed without blocking profile load: ' + JSON.stringify({
            statusCode: reconcileError && reconcileError.statusCode,
            type: reconcileError && reconcileError.type,
            message: reconcileError && reconcileError.message
          }));
        }
      } else {
        log('Existing profile has no referrer and no valid referral code was submitted.');
      }
      }
    } else {
      log('No existing FundB profile found; attempting first-time profile creation.');
    }
    if (!profile) {
      if (!profileTableWasDiscovered) {
        throw new Error('The exact Profile table could not be verified; no profile or referral data was changed.');
      }
      try {
        let referrer = null;
        if (/^FB[A-Z0-9]{8}$/.test(submittedReferralCode)) {
          const referralQuery = [
            { method: 'equal', attribute: 'referralCode', values: [submittedReferralCode] },
            { method: 'limit', values: [1] }
          ];
          const referralQueryString = referralQuery.map(q => 'queries[]=' + encodeURIComponent(JSON.stringify(q))).join('&');
          const referralMatches = await appwriteRequest(tablePath + '?' + referralQueryString, 'GET', adminHeaders);
          const candidate = (referralMatches.rows || [])[0];
          if (candidate && candidate.userId && candidate.userId !== user.$id) referrer = candidate;
          log('Referral lookup result: ' + JSON.stringify({ matchingReferrerFound: Boolean(referrer), selfReferralRejected: Boolean(candidate && candidate.userId === user.$id) }));
        } else {
          log('No valid referral code was submitted for first-time profile creation.');
        }

        const newProfileData = {
          userId: user.$id,
          points: 0,
          referralCode: await createUniqueReferralCode(tablePath, adminHeaders),
          total_referrals: 0
        };
        if (referrer) newProfileData.referred_by = referrer.userId;

        profile = await appwriteRequest(tablePath, 'POST', adminHeaders, {
          rowId: user.$id,
          data: newProfileData
        });
        log('Created initial FundB profile for authenticated user.');
        log('New profile referral attribution: ' + JSON.stringify({ referredBySaved: Boolean(profile.referred_by || (profile.data && profile.data.referred_by)), referralMatched: Boolean(referrer) }));

        // Atomic counter increment: one increment follows the successful creation
        // of the referred user's unique profile row. No points or bonuses are issued.
        if (referrer) {
          try {
            await appwriteRequest(
              tablePath + '/' + encodeURIComponent(referrer.$id) + '/total_referrals/increment',
              'PATCH', adminHeaders, { value: 1 }
            );
            log('Recorded one verified profile referral attribution.');
          } catch (incrementError) {
            log('Referral attribution saved, but inviter counter increment failed: ' + JSON.stringify({
              statusCode: incrementError && incrementError.statusCode,
              type: incrementError && incrementError.type,
              message: incrementError && incrementError.message
            }));
          }
        }
      } catch (createError) {
        // Preserve the real row-creation error. Looking up the requested row ID
        // here can produce a second 404 and hide the reason the POST failed.
        log('FundB profile row creation failed: ' + JSON.stringify({
          statusCode: createError && createError.statusCode,
          type: createError && createError.type,
          message: createError && createError.message
        }));

        // A concurrent request may have created the profile after our first
        // query. Only retry the userId query for a duplicate-row response.
        if (createError && (createError.statusCode === 409 || createError.type === 'row_already_exists')) {
          const retry = await appwriteRequest(tablePath + '?' + queryString, 'GET', adminHeaders);
          profile = (retry.rows || [])[0];
          if (profile) {
            log('Found FundB profile created by a concurrent request.');
          }
        }

        if (!profile) throw createError;
      }
    }

    return json(res, 200, {
      ok: true,
      profile: {
        points: Number(profile.points || 0),
        referralCode: profile.referralCode || 'Not assigned',
        totalReferrals: Number(profile.total_referrals ?? profile.totalReferrals ?? 0),
        referralLinked: Boolean(profile.referred_by)
      },
      rewardsEnabled: false
    }, origin);
  } catch (err) {
    // Capture the network failure reason without logging credentials or JWTs.
    const diagnostic = {
      name: err && err.name,
      message: err && err.message,
      causeName: err && err.cause && err.cause.name,
      causeCode: err && err.cause && err.cause.code,
      causeMessage: err && err.cause && err.cause.message,
      stack: err && err.stack ? String(err.stack).split('\\n').slice(0, 8).join(' | ') : undefined,
      endpointConfigured: Boolean(API_ENDPOINT),
      projectConfigured: Boolean(PROJECT_ID)
    };
    error('FundB profile API diagnostic: ' + JSON.stringify(diagnostic));
    // Keep upstream details in server-side logs only. Client responses should
    // not expose Appwrite database/table IDs, messages, or diagnostic metadata.
    return json(res, 500, {
      ok: false,
      code: err && err.statusCode ? 'APPWRITE_UPSTREAM_ERROR' : 'PROFILE_SERVICE_ERROR',
      message: 'FundB could not complete this request. Please retry later.'
    }, req.headers.origin || '');
  }
};
