const FUNDB_TOKEN = Object.freeze({
  chainId: 97,
  chainHex: '0x61',
  contract: '0x6903A593920F9aA15D0673048A4D4eb40c5eE827',
  holder: '0xeccfc01cbf7dcbfad98f87485361f70c8080e833',
  rpcUrls: [
    'https://bsc-testnet-dataseed.bnbchain.org',
    'https://bsc-testnet.bnbchain.org',
    'https://bsc-prebsc-dataseed.bnbchain.org'
  ]
});

const byId = (id) => document.getElementById(id);
const providers = new Map();
let selectedProvider = null;
let connectedChainId = 0;
const listenedProviders = new WeakSet();
let rpcRequestId = 0;
let tokenVerified = false;
let walletReadSequence = 0;

const selectors = Object.freeze({
  name: '0x06fdde03',
  symbol: '0x95d89b41',
  decimals: '0x313ce567',
  totalSupply: '0x18160ddd',
  balanceOf: '0x70a08231'
});

function setText(id, value) {
  const element = byId(id);
  if (element) element.textContent = String(value);
}

function decodeUint(hex) {
  if (!/^0x[0-9a-fA-F]{64,}$/.test(hex)) throw new Error('Invalid uint256 response.');
  return BigInt(hex);
}

function decodeString(hex) {
  if (!/^0x[0-9a-fA-F]+$/.test(hex) || hex.length < 66) throw new Error('Invalid token metadata response.');
  const data = hex.slice(2);
  const firstWord = BigInt('0x' + data.slice(0, 64));
  let byteLength;
  let start;
  if (firstWord === 32n && data.length >= 128) {
    byteLength = Number(BigInt('0x' + data.slice(64, 128)));
    start = 128;
  } else {
    byteLength = 32;
    start = 0;
  }
  if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > 4096 || start + byteLength * 2 > data.length) throw new Error('Invalid token string length.');
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) bytes[i] = parseInt(data.slice(start + i * 2, start + i * 2 + 2), 16);
  return new TextDecoder().decode(bytes).replace(/\0+$/g, '');
}

function formatUnits(raw, decimals, maxFraction = 6) {
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const fraction = (raw % base).toString().padStart(decimals, '0').slice(0, maxFraction).replace(/0+$/, '');
  return whole.toLocaleString('en-US') + (fraction ? '.' + fraction : '');
}

function encodeAddressCall(selector, address) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error('Invalid holder address.');
  return selector + address.slice(2).toLowerCase().padStart(64, '0');
}

async function rpcRequest(url, method, params = []) {
  const requestId = ++rpcRequestId;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })
  });
  if (!response.ok) throw new Error('RPC HTTP ' + response.status);
  const payload = await response.json();
  if (!payload || payload.jsonrpc !== '2.0' || payload.id !== requestId) throw new Error('Invalid blockchain RPC response.');
  if (payload.error) throw new Error(payload.error.message || 'Blockchain RPC request failed.');
  if (!Object.prototype.hasOwnProperty.call(payload, 'result')) throw new Error('Blockchain RPC response has no result.');
  return payload.result;
}

async function withPublicRpc(method, params = []) {
  let lastError;
  for (const url of FUNDB_TOKEN.rpcUrls) {
    try {
      const chainId = await rpcRequest(url, 'eth_chainId');
      if (typeof chainId !== 'string' || !/^0x[0-9a-fA-F]+$/.test(chainId) || Number.parseInt(chainId, 16) !== FUNDB_TOKEN.chainId) throw new Error('RPC endpoint is not BNB Smart Chain Testnet (97).');
      return await rpcRequest(url, method, params);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('No BNB Smart Chain Testnet RPC endpoint responded.');
}

async function contractCall(data) {
  // Never trust an injected wallet provider as the source of token identity or balances.
  // All contract reads use a public RPC whose chain ID is checked before each request.
  return withPublicRpc('eth_call', [{ to: FUNDB_TOKEN.contract, data }, 'latest']);
}

async function refreshTokenData() {
  tokenVerified = false;
  setText('fundbTokenReadStatus', 'Reading the selected contract on BNB Smart Chain Testnet…');
  setText('fundbTokenCode', 'Checking…');
  try {
    const [code, nameRaw, symbolRaw, decimalsRaw, supplyRaw, balanceRaw] = await Promise.all([
      withPublicRpc('eth_getCode', [FUNDB_TOKEN.contract, 'latest']),
      contractCall(selectors.name),
      contractCall(selectors.symbol),
      contractCall(selectors.decimals),
      contractCall(selectors.totalSupply),
      contractCall(encodeAddressCall(selectors.balanceOf, FUNDB_TOKEN.holder))
    ]);
    if (!code || code === '0x' || code === '0x0') throw new Error('No contract bytecode was returned at the selected address.');
    const name = decodeString(nameRaw);
    const symbol = decodeString(symbolRaw);
    const decimals = Number(decodeUint(decimalsRaw));
    if (!Number.isInteger(decimals) || decimals !== 18) throw new Error('Unexpected token decimals. Expected 18; refusing to label this as FUNDB.');
    const supply = decodeUint(supplyRaw);
    const expectedSupply = 10000000000n * (10n ** 18n);
    if (name !== 'FundB' || symbol !== 'FUNDB' || supply !== expectedSupply) {
      throw new Error('The contract identity or total supply does not match the selected FundB token. Display is blocked for safety.');
    }
    const balance = decodeUint(balanceRaw);
    setText('fundbTokenName', name);
    setText('fundbTokenSymbol', symbol);
    setText('fundbTokenDecimals', decimals);
    setText('fundbTokenSupply', formatUnits(supply, decimals));
    setText('fundbHolderBalance', formatUnits(balance, decimals));
    setText('fundbTokenCode', 'Present');
    tokenVerified = true;
    setText('fundbTokenReadStatus', 'Live read-only checks succeeded on BNB Smart Chain Testnet (97).');
    return true;
  } catch (error) {
    tokenVerified = false;
    setText('fundbTokenCode', 'Not verified');
    setText('fundbTokenReadStatus', 'Could not verify token data: ' + (error?.message || 'RPC request failed. You can retry.'));
    return false;
  }
}

function isRabbyProvider(provider, info) {
  return Boolean(info?.rdns === 'io.rabby' || provider?.isRabby === true);
}

function announceProvider(event) {
  const detail = event?.detail;
  if (!detail?.provider || !detail?.info) return;
  providers.set(detail.info.uuid || detail.info.rdns || detail.info.name, {
    provider: detail.provider,
    info: detail.info,
    rabby: isRabbyProvider(detail.provider, detail.info)
  });
}

window.addEventListener('eip6963:announceProvider', announceProvider);
window.dispatchEvent(new Event('eip6963:requestProvider'));

function findRabbyProvider() {
  const announced = [...providers.values()].find((entry) => entry.rabby);
  if (announced) return announced.provider;
  const injected = window.ethereum;
  if (injected?.isRabby === true) return injected;
  if (Array.isArray(injected?.providers)) {
    const rabby = injected.providers.find((provider) => provider?.isRabby === true);
    if (rabby) return rabby;
  }
  return null;
}

async function updateWalletDisplay(account, chainId) {
  const readSequence = ++walletReadSequence;
  const connected = Boolean(account);
  if (connected && !/^0x[0-9a-fA-F]{40}$/.test(account)) {
    setText('fundbConnectedAccount', 'Invalid wallet address');
    setText('fundbHolderMatch', 'Not checked');
    setText('fundbConnectedBalance', 'Not available');
    return;
  }
  setText('fundbConnectedAccount', connected ? account : 'Not connected');
  if (!connected) {
    setText('fundbHolderMatch', 'Not checked');
    setText('fundbConnectedBalance', 'Not connected');
    return;
  }
  const matches = account.toLowerCase() === FUNDB_TOKEN.holder.toLowerCase();
  setText('fundbHolderMatch', matches ? 'Yes — connected account is the designated holder' : 'No — connected account differs from the designated holder');
  if (chainId !== FUNDB_TOKEN.chainId) {
    setText('fundbConnectedBalance', 'Switch Rabby to testnet (97)');
    setText('fundbRabbyStatus', 'Rabby is connected on chain ' + chainId + '. Switch to BNB Smart Chain Testnet (97). No transaction was requested.');
    return;
  }
  setText('fundbRabbyStatus', 'Rabby account connected on BNB Smart Chain Testnet (97). This connection is read-only; no signature was requested.');
  setText('fundbConnectedBalance', 'Loading public balance…');
  try {
    const raw = await contractCall(encodeAddressCall(selectors.balanceOf, account));
    if (readSequence !== walletReadSequence) return;
    setText('fundbConnectedBalance', formatUnits(decodeUint(raw), 18) + ' FUNDB · testnet');
  } catch (_) {
    if (readSequence !== walletReadSequence) return;
    setText('fundbConnectedBalance', 'Could not read balance. Retry token data.');
  }
}

async function connectRabby() {
  const provider = findRabbyProvider();
  if (!provider) {
    setText('fundbRabbyStatus', 'Rabby provider not detected. Open FundB inside the Rabby app browser, then try again. No other wallet will be connected automatically.');
    return;
  }
  try {
    setText('fundbRabbyStatus', 'Waiting for your Rabby account connection approval…');
    const accounts = await provider.request({ method: 'eth_requestAccounts' });
    const chain = await provider.request({ method: 'eth_chainId' });
    const account = Array.isArray(accounts) && accounts.length ? accounts[0] : '';
    if (typeof chain !== 'string' || !/^0x[0-9a-fA-F]+$/.test(chain)) throw new Error('Rabby returned an invalid network identifier.');
    const chainId = Number.parseInt(chain, 16);
    if (!account || !/^0x[0-9a-fA-F]{40}$/.test(account)) throw new Error('Rabby did not return a valid account address.');
    selectedProvider = provider;
    connectedChainId = chainId;
    updateWalletDisplay(account, chainId);
    if (!listenedProviders.has(provider)) {
      listenedProviders.add(provider);
      provider.on?.('accountsChanged', (nextAccounts) => {
        const nextAccount = Array.isArray(nextAccounts) && nextAccounts.length ? nextAccounts[0] : '';
        updateWalletDisplay(nextAccount, connectedChainId);
      });
      provider.on?.('chainChanged', (nextChain) => {
        connectedChainId = typeof nextChain === 'string' && /^0x[0-9a-fA-F]+$/.test(nextChain) ? Number.parseInt(nextChain, 16) : 0;
        provider.request({ method: 'eth_accounts' }).then((nextAccounts) => {
          updateWalletDisplay(Array.isArray(nextAccounts) ? nextAccounts[0] || '' : '', connectedChainId);
        }).catch(() => updateWalletDisplay('', connectedChainId));
      });
      provider.on?.('disconnect', () => {
        connectedChainId = 0;
        selectedProvider = null;
        updateWalletDisplay('', 0);
        setText('fundbRabbyStatus', 'Rabby disconnected. Public read-only token checks remain available.');
      });
    }
  } catch (error) {
    setText('fundbRabbyStatus', 'Rabby connection was not completed: ' + (error?.message || 'Please retry.'));
  }
}

async function addFundbToRabby() {
  if (!tokenVerified) {
    setText('fundbRabbyStatus', 'Verifying the official FUNDB testnet contract before adding it to Rabby…');
    const verified = await refreshTokenData();
    if (!verified) {
      setText('fundbRabbyStatus', 'FUNDB was not added because the selected contract could not be verified.');
      return;
    }
  }
  const provider = findRabbyProvider();
  if (!provider) {
    setText('fundbRabbyStatus', 'Rabby provider not detected. Open FundB inside the Rabby app browser and retry.');
    return;
  }
  try {
    const chain = await provider.request({ method: 'eth_chainId' });
    if (Number.parseInt(chain, 16) !== FUNDB_TOKEN.chainId) {
      setText('fundbRabbyStatus', 'Switch Rabby to BNB Smart Chain Testnet (97) before adding FUNDB. No network switch or transaction was requested.');
      return;
    }
    const added = await provider.request({
      method: 'wallet_watchAsset',
      params: {
        type: 'ERC20',
        options: {
          address: FUNDB_TOKEN.contract,
          symbol: 'FUNDB',
          decimals: 18
        }
      }
    });
    setText('fundbRabbyStatus', added
      ? 'FUNDB token display request accepted by Rabby. This did not transfer tokens or spend gas.'
      : 'Rabby did not add the token. You can retry or import the selected contract manually.');
  } catch (error) {
    setText('fundbRabbyStatus', 'Rabby could not add the token: ' + (error?.message || 'Request was rejected or unsupported.'));
  }
}

byId('connectRabbyBtn')?.addEventListener('click', connectRabby);
byId('addFundbTokenBtn')?.addEventListener('click', addFundbToRabby);
byId('refreshFundbTokenBtn')?.addEventListener('click', refreshTokenData);
refreshTokenData();
