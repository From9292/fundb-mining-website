import { Client, Account } from 'https://cdn.jsdelivr.net/npm/appwrite@17.0.0/+esm';

const APPWRITE_ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
const APPWRITE_PROJECT_ID = '6aedc1580001af2161b0';
const BSC_TESTNET_CHAIN_ID = '0x61';
const BSC_TESTNET_RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545/';
const FUNDB_TESTNET_CONTRACT = '0x6903A593920F9aA15D0673048A4D4eb40c5eE827';
const TOKEN_BALANCE_OF = '0x70a08231';
const TRANSFER_EVENT_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const REQUIRED_HISTORY_CONFIRMATIONS = 12n;
const HISTORY_SCAN_BLOCKS = 2000n;
const BSC_TESTNET_CHAIN = {
  chainId: BSC_TESTNET_CHAIN_ID,
  chainName: 'BNB Smart Chain Testnet',
  nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
  rpcUrls: ['https://data-seed-prebsc-1-s1.bnbchain.org:8545/'],
  blockExplorerUrls: ['https://testnet.bscscan.com/']
};

const client = new Client().setEndpoint(APPWRITE_ENDPOINT).setProject(APPWRITE_PROJECT_ID);
const account = new Account(client);
const byId = id => document.getElementById(id);
const statusEl = byId('fundbExternalWalletStatus');
const addressEl = byId('fundbExternalWalletAddress');
const removeButton = byId('fundbDisconnectExternalWallet');
const busyButtons = ['fundbConnectMetaMask', 'fundbConnectTrustWallet', 'fundbConnectWalletConnect'].map(byId).filter(Boolean);
let walletConnectProvider = null;
let activeInjectedProvider = null;
let activeConnector = null;
let nativeHistoryAddress = null;
let nativeHistoryCursor = null;
let nativeHistoryRows = new Map();

function formatToken(raw, decimals = 18) {
  const value = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, '0').slice(0, 6);
  return whole.toString() + '.' + fraction + ' tFUNDB';
}

function formatNative(raw) {
  const value = BigInt(raw);
  const base = 10n ** 18n;
  const whole = value / base;
  const fraction = (value % base).toString().padStart(18, '0').slice(0, 6);
  return whole.toString() + '.' + fraction + ' tBNB';
}

async function rpc(method, params) {
  const response = await fetch(BSC_TESTNET_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  if (!response.ok) throw new Error('The public BNB testnet RPC is temporarily unavailable.');
  const payload = await response.json();
  if (payload.error || payload.result === undefined || payload.result === null ||
      (typeof payload.result !== 'string' && typeof payload.result !== 'object')) {
    throw new Error(payload.error?.message || 'The public BNB testnet RPC returned an invalid response.');
  }
  return payload.result;
}

async function refreshPublicHistory(address) {
  const statusNode = byId('fundbWebHistoryStatus');
  const listNode = byId('fundbWebHistoryList');
  const refreshButton = byId('fundbRefreshPublicHistory');
  if (!statusNode || !listNode) return;
  listNode.replaceChildren();
  if (!address || !/^0x[0-9a-f]{40}$/i.test(address)) {
    statusNode.textContent = 'Connect a public wallet to read confirmed token activity.';
    return;
  }
  if (refreshButton) { refreshButton.disabled = true; refreshButton.textContent = 'Reading confirmed activity…'; }
  statusNode.textContent = 'Scanning a bounded recent block window. No signing or account changes are requested.';
  try {
    const latestHex = await rpc('eth_blockNumber', []);
    if (!/^0x[0-9a-f]+$/i.test(latestHex)) throw new Error('The BNB testnet RPC returned an invalid block height.');
    const latest = BigInt(latestHex);
    if (latest < REQUIRED_HISTORY_CONFIRMATIONS) {
      statusNode.textContent = 'No sufficiently confirmed block window is available yet.';
      return;
    }
    const toBlock = latest - REQUIRED_HISTORY_CONFIRMATIONS;
    const fromBlock = toBlock >= HISTORY_SCAN_BLOCKS - 1n ? toBlock - (HISTORY_SCAN_BLOCKS - 1n) : 0n;
    const addressTopic = '0x' + address.slice(2).toLowerCase().padStart(64, '0');
    const range = { address: FUNDB_TESTNET_CONTRACT, fromBlock: '0x' + fromBlock.toString(16), toBlock: '0x' + toBlock.toString(16) };
    const [incoming, outgoing] = await Promise.all([
      rpc('eth_getLogs', [{ ...range, topics: [TRANSFER_EVENT_TOPIC, null, addressTopic] }]),
      rpc('eth_getLogs', [{ ...range, topics: [TRANSFER_EVENT_TOPIC, addressTopic] }])
    ]);
    if (!Array.isArray(incoming) || !Array.isArray(outgoing)) throw new Error('The BNB testnet RPC returned invalid transfer history.');
    const unique = new Map();
    for (const log of [...incoming, ...outgoing]) {
      if (!log || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash || '') ||
          !/^0x[0-9a-f]+$/i.test(log.blockNumber || '') ||
          !/^0x[0-9a-f]+$/i.test(log.data || '') ||
          !Array.isArray(log.topics) || log.topics.length < 3) continue;
      const from = '0x' + String(log.topics[1]).slice(-40).toLowerCase();
      const to = '0x' + String(log.topics[2]).slice(-40).toLowerCase();
      const incomingTransfer = to === address.toLowerCase();
      const outgoingTransfer = from === address.toLowerCase();
      if (!incomingTransfer && !outgoingTransfer) continue;
      const confirmations = latest - BigInt(log.blockNumber) + 1n;
      if (confirmations < REQUIRED_HISTORY_CONFIRMATIONS) continue;
      const key = log.transactionHash.toLowerCase() + ':' + String(log.logIndex || '0x0').toLowerCase();
      unique.set(key, {
        hash: log.transactionHash,
        amount: formatToken(log.data, 18),
        direction: incomingTransfer && outgoingTransfer ? 'Self transfer' : incomingTransfer ? 'Received' : 'Sent',
        block: BigInt(log.blockNumber)
      });
    }
    const rows = Array.from(unique.values()).sort((left, right) => left.block > right.block ? -1 : left.block < right.block ? 1 : 0).slice(0, 10);
    if (!rows.length) {
      statusNode.textContent = 'No confirmed tFUNDB transfers were found in the scanned recent block window.';
    } else {
      for (const row of rows) {
        const item = document.createElement('div');
        item.className = 'wallet-asset-row';
        const copy = document.createElement('div');
        copy.className = 'wallet-asset-copy';
        const title = document.createElement('b');
        title.textContent = row.direction + ' · ' + row.amount;
        const details = document.createElement('small');
        details.textContent = 'Block ' + row.block.toString() + ' · 12+ confirmations';
        const link = document.createElement('a');
        link.href = 'https://testnet.bscscan.com/tx/' + row.hash;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = row.hash.slice(0, 10) + '…' + row.hash.slice(-8);
        copy.append(title, details, link);
        item.append(copy);
        listNode.appendChild(item);
      }
      statusNode.textContent = 'Showing ' + rows.length + ' confirmed tFUNDB transfers from blocks ' +
        fromBlock.toString() + '–' + toBlock.toString() + '. This bounded scan is not a complete lifetime history.';
    }
  } catch (error) {
    statusNode.textContent = error?.message || 'Could not read confirmed tFUNDB activity. Retry later.';
  } finally {
    if (refreshButton) { refreshButton.disabled = false; refreshButton.textContent = 'Refresh on-chain activity'; }
  }
}

async function refreshContractSupply() {
  const supplyNode = byId('fundbWebTotalSupply');
  if (!supplyNode) return;
  supplyNode.textContent = 'Verifying testnet contract…';
  try {
    const [chainId, code, decimalsRaw, totalSupplyRaw] = await Promise.all([
      rpc('eth_chainId', []),
      rpc('eth_getCode', [FUNDB_TESTNET_CONTRACT, 'latest']),
      rpc('eth_call', [{ to: FUNDB_TESTNET_CONTRACT, data: '0x313ce567' }, 'latest']),
      rpc('eth_call', [{ to: FUNDB_TESTNET_CONTRACT, data: '0x18160ddd' }, 'latest'])
    ]);
    if (String(chainId).toLowerCase() !== BSC_TESTNET_CHAIN_ID) {
      throw new Error('The RPC is not BNB Smart Chain Testnet (chain ID 97).');
    }
    if (typeof code !== 'string' || !/^0x[0-9a-f]+$/i.test(code) || /^0x0+$/i.test(code)) {
      throw new Error('The configured FUNDB contract has no deployed bytecode on BSC Testnet.');
    }
    if (typeof decimalsRaw !== 'string' || !/^0x[0-9a-f]{64}$/i.test(decimalsRaw) || BigInt(decimalsRaw) !== 18n) {
      throw new Error('The configured FUNDB contract did not verify as an 18-decimal token.');
    }
    if (typeof totalSupplyRaw !== 'string' || !/^0x[0-9a-f]{64}$/i.test(totalSupplyRaw)) {
      throw new Error('The FUNDB contract returned invalid totalSupply() data.');
    }
    supplyNode.textContent = formatToken(totalSupplyRaw, 18);
    supplyNode.dataset.state = 'verified';
  } catch (error) {
    supplyNode.textContent = 'Unavailable · not verified';
    supplyNode.dataset.state = 'unavailable';
    supplyNode.title = error?.message || 'Could not verify testnet total supply.';
  }
}

async function refreshNativeHistory(address) {
  nativeHistoryAddress = address && /^0x[0-9a-f]{40}$/i.test(address) ? address : null;
  nativeHistoryCursor = null;
  nativeHistoryRows = new Map();
  const statusNode = byId('fundbWebNativeHistoryStatus');
  const listNode = byId('fundbWebNativeHistoryList');
  const olderButton = byId('fundbLoadOlderNativeHistory');
  if (listNode) listNode.replaceChildren();
  if (olderButton) olderButton.disabled = true;
  if (!nativeHistoryAddress) {
    if (statusNode) statusNode.textContent = 'Connect a public wallet to read native tBNB activity.';
    return;
  }
  await loadNativeHistoryPage(nativeHistoryAddress, null, false);
}

async function loadOlderNativeHistory() {
  if (!nativeHistoryAddress || nativeHistoryCursor === null) return;
  await loadNativeHistoryPage(nativeHistoryAddress, nativeHistoryCursor, true);
}

async function loadNativeHistoryPage(address, requestedEndBlock, append) {
  const statusNode = byId('fundbWebNativeHistoryStatus');
  const listNode = byId('fundbWebNativeHistoryList');
  const refreshButton = byId('fundbRefreshNativeHistory');
  const olderButton = byId('fundbLoadOlderNativeHistory');
  if (!statusNode || !listNode) return;
  if (!append) nativeHistoryRows = new Map();
  if (refreshButton) { refreshButton.disabled = true; refreshButton.textContent = 'Scanning native activity…'; }
  if (olderButton) olderButton.disabled = true;
  statusNode.textContent = append ? 'Loading older confirmed native tBNB transactions…' : 'Checking BSC Testnet and scanning confirmed native tBNB transactions…';
  try {
    const [chainId, latestHex] = await Promise.all([rpc('eth_chainId', []), rpc('eth_blockNumber', [])]);
    if (String(chainId).toLowerCase() !== BSC_TESTNET_CHAIN_ID) {
      throw new Error('The RPC is not BNB Smart Chain Testnet (chain ID 97).');
    }
    if (typeof latestHex !== 'string' || !/^0x[0-9a-f]+$/i.test(latestHex)) {
      throw new Error('The BNB testnet RPC returned an invalid block height.');
    }
    const latest = BigInt(latestHex);
    const latestConfirmed = latest - 12n;
    if (latestConfirmed < 0n) {
      statusNode.textContent = 'No sufficiently confirmed BSC Testnet block range is available yet.';
      return;
    }
    const toBlock = requestedEndBlock === null ? latestConfirmed : (BigInt(requestedEndBlock) < latestConfirmed ? BigInt(requestedEndBlock) : latestConfirmed);
    if (toBlock < 0n) {
      statusNode.textContent = 'No older confirmed BSC Testnet block range is available.';
      return;
    }
    const fromBlock = toBlock >= 31n ? toBlock - 31n : 0n;
    const candidates = [];
    for (let number = toBlock; number >= fromBlock; number--) {
      const block = await rpc('eth_getBlockByNumber', ['0x' + number.toString(16), true]);
      if (!block || !Array.isArray(block.transactions) || typeof block.timestamp !== 'string' ||
          !/^0x[0-9a-f]+$/i.test(block.timestamp)) {
        throw new Error('A BSC Testnet block did not return verifiable transaction data.');
      }
      for (const tx of block.transactions) {
        if (!tx || typeof tx.hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(tx.hash) ||
            typeof tx.from !== 'string' || !/^0x[0-9a-f]{40}$/i.test(tx.from) ||
            typeof tx.to !== 'string' || !/^0x[0-9a-f]{40}$/i.test(tx.to) ||
            typeof tx.value !== 'string' || !/^0x[0-9a-f]+$/i.test(tx.value) ||
            typeof tx.gasPrice !== 'string' || !/^0x[0-9a-f]+$/i.test(tx.gasPrice)) continue;
        if (tx.from.toLowerCase() === address.toLowerCase() || tx.to.toLowerCase() === address.toLowerCase()) {
          candidates.push({ tx, timestamp: BigInt(block.timestamp), block: number });
          if (candidates.length > 80) throw new Error('This native transaction page is unusually dense. No partial history was displayed; retry with a narrower page.');
        }
      }
      if (number === 0n) break;
    }
    for (const candidate of candidates) {
      const receipt = await rpc('eth_getTransactionReceipt', [candidate.tx.hash]);
      const expectedBlock = '0x' + candidate.block.toString(16);
      if (!receipt || !['0x1', '0x0'].includes(String(receipt.status).toLowerCase()) ||
          String(receipt.transactionHash || '').toLowerCase() !== candidate.tx.hash.toLowerCase() ||
          String(receipt.blockNumber || '').toLowerCase() !== expectedBlock.toLowerCase() ||
          typeof receipt.gasUsed !== 'string' || !/^0x[0-9a-f]+$/i.test(receipt.gasUsed)) {
        throw new Error('A matching native transaction receipt could not be verified against its transaction hash and block. No status was assumed.');
      }
      const gasPrice = typeof receipt.effectiveGasPrice === 'string' && /^0x[0-9a-f]+$/i.test(receipt.effectiveGasPrice)
        ? receipt.effectiveGasPrice : candidate.tx.gasPrice;
      const success = String(receipt.status).toLowerCase() === '0x1';
      const from = candidate.tx.from.toLowerCase();
      const to = candidate.tx.to.toLowerCase();
      const incoming = to === address.toLowerCase();
      const outgoing = from === address.toLowerCase();
      const row = {
        hash: candidate.tx.hash,
        block: candidate.block,
        timestamp: candidate.timestamp,
        direction: incoming && outgoing ? 'Self transfer' : incoming ? 'Received' : 'Sent',
        status: success ? 'CONFIRMED' : 'FAILED',
        amount: success ? formatNative(candidate.tx.value) : '0.000000 tBNB',
        fee: formatNative((BigInt(receipt.gasUsed) * BigInt(gasPrice)).toString()),
        from,
        to
      };
      nativeHistoryRows.set(row.hash.toLowerCase(), row);
    }
    nativeHistoryCursor = fromBlock > 0n ? fromBlock - 1n : null;
    const rows = Array.from(nativeHistoryRows.values()).sort((a, b) => a.block > b.block ? -1 : a.block < b.block ? 1 : 0);
    listNode.replaceChildren();
    for (const row of rows) {
      const item = document.createElement('div');
      item.className = 'wallet-asset-row';
      const copy = document.createElement('div');
      copy.className = 'wallet-asset-copy';
      const title = document.createElement('b');
      title.textContent = row.status + ' · ' + row.direction + ' · ' + row.amount;
      const details = document.createElement('small');
      details.textContent = 'Block ' + row.block.toString() + ' · ' + new Date(Number(row.timestamp) * 1000).toLocaleString() + ' · Network fee ' + row.fee;
      const addresses = document.createElement('small');
      addresses.textContent = 'From ' + row.from.slice(0, 10) + '…' + row.from.slice(-6) + ' to ' + row.to.slice(0, 10) + '…' + row.to.slice(-6);
      const link = document.createElement('a');
      link.href = 'https://testnet.bscscan.com/tx/' + row.hash;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = row.hash.slice(0, 10) + '…' + row.hash.slice(-8);
      copy.append(title, details, addresses, link);
      item.append(copy);
      listNode.appendChild(item);
    }
    statusNode.textContent = rows.length
      ? 'Showing ' + rows.length + ' receipt-verified native tBNB transactions from confirmed blocks ' + fromBlock + '–' + toBlock + '. Load older to continue; this is not a full lifetime index.'
      : 'No native tBNB transactions were found in confirmed blocks ' + fromBlock + '–' + toBlock + '.';
    if (olderButton) olderButton.disabled = nativeHistoryCursor === null;
  } catch (error) {
    statusNode.textContent = error?.message || 'Could not verify native tBNB activity. No transaction status has been assumed.';
    if (olderButton) olderButton.disabled = nativeHistoryCursor === null;
  } finally {
    if (refreshButton) { refreshButton.disabled = false; refreshButton.textContent = 'Refresh native tBNB activity'; }
  }
}

async function refreshPublicBalances(address) {
  const nativeEl = byId('fundbWebTbnbBalance');
  const tokenEl = byId('fundbWebFundbBalance');
  const syncEl = byId('fundbWebBalanceSync');
  const refreshButton = byId('fundbRefreshPublicBalances');
  if (!nativeEl || !tokenEl || !syncEl) return;
  if (!address || !/^0x[0-9a-f]{40}$/i.test(address)) {
    nativeEl.textContent = 'Connect a public wallet to read balance';
    tokenEl.textContent = 'Connect a public wallet to read balance';
    syncEl.textContent = 'No public wallet address is linked.';
    return;
  }
  if (refreshButton) { refreshButton.disabled = true; refreshButton.textContent = 'Reading BSC Testnet…'; }
  nativeEl.textContent = 'Checking…';
  tokenEl.textContent = 'Checking…';
  syncEl.textContent = 'Reading public blockchain data only. No signing or account changes are requested.';
  try {
    const paddedAddress = address.toLowerCase().replace(/^0x/, '').padStart(64, '0');
    const [nativeRaw, tokenRaw, chainId] = await Promise.all([
      rpc('eth_getBalance', [address, 'latest']),
      rpc('eth_call', [{ to: FUNDB_TESTNET_CONTRACT, data: TOKEN_BALANCE_OF + paddedAddress }, 'latest']),
      rpc('eth_chainId', [])
    ]);
    if (String(chainId).toLowerCase() !== BSC_TESTNET_CHAIN_ID) {
      throw new Error('The public RPC is not reporting BNB Smart Chain Testnet (chain ID 97).');
    }
    nativeEl.textContent = formatNative(nativeRaw);
    tokenEl.textContent = formatToken(tokenRaw, 18);
    syncEl.textContent = 'Public balances verified on BNB Smart Chain Testnet at ' + new Date().toLocaleString() + '. No private key or recovery phrase was accessed.';
  } catch (error) {
    nativeEl.textContent = 'Unavailable';
    tokenEl.textContent = 'Unavailable';
    syncEl.textContent = error?.message || 'Could not read public testnet balances. Retry later.';
  } finally {
    if (refreshButton) { refreshButton.disabled = false; refreshButton.textContent = 'Refresh public balances'; }
  }
}

function status(message, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.dataset.state = isError ? 'error' : 'normal';
}

function setBusy(busy) {
  busyButtons.forEach(button => { button.disabled = busy; });
}

function injectedProvider(kind) {
  const candidates = [
    ...(Array.isArray(window.ethereum?.providers) ? window.ethereum.providers : []),
    window.ethereum,
    window.trustwallet?.ethereum,
    window.trustwallet
  ].filter((provider, index, all) => provider && typeof provider.request === 'function' && all.indexOf(provider) === index);
  if (kind === 'metamask') {
    return candidates.find(provider => provider.isMetaMask && !provider.isTrust && !provider.isTrustWallet) || null;
  }
  return candidates.find(provider => provider.isTrust || provider.isTrustWallet || provider.isTrustWalletBrowser) || null;
}

async function ensureBscTestnet(provider) {
  let chainId = String(await provider.request({ method: 'eth_chainId' })).toLowerCase();
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BSC_TESTNET_CHAIN_ID }] });
    } catch (error) {
      if (Number(error?.code) !== 4902) throw error;
      await provider.request({ method: 'wallet_addEthereumChain', params: [BSC_TESTNET_CHAIN] });
    }
    chainId = String(await provider.request({ method: 'eth_chainId' })).toLowerCase();
  }
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error('Your wallet is not connected to BNB Smart Chain Testnet (chain ID 97).');
  }
}

async function savePublicLink(address, connector) {
  if (typeof address !== 'string' || !/^0x[0-9a-f]{40}$/i.test(address)) {
    throw new Error('The wallet returned an invalid public address. No account link was changed.');
  }
  const user = await account.get();
  const normalized = address.toLowerCase();
  const prefs = { ...(user.prefs || {}), fundbExternalWallet: {
    address: normalized,
    chainId: 97,
    network: 'BNB Smart Chain Testnet',
    connector,
    linkedAt: new Date().toISOString()
  }};
  await account.updatePrefs(prefs);

  // Only show a wallet as linked after Appwrite confirms the saved value.
  // A successful PATCH response alone is not proof that the intended
  // public address and testnet metadata were persisted.
  const verifiedUser = await account.get();
  const verifiedLink = verifiedUser.prefs?.fundbExternalWallet;
  if (!verifiedLink ||
      typeof verifiedLink.address !== 'string' ||
      verifiedLink.address.toLowerCase() !== normalized ||
      Number(verifiedLink.chainId) !== 97 ||
      verifiedLink.network !== 'BNB Smart Chain Testnet') {
    throw new Error('FundB could not verify the saved wallet link. Reconnect and retry; no wallet secrets were shared.');
  }
  paintLinked(verifiedLink, verifiedUser.prefs?.fundbNativeWallet);
  await Promise.all([refreshPublicBalances(verifiedLink.address), refreshPublicHistory(verifiedLink.address), refreshNativeHistory(verifiedLink.address), refreshContractSupply()]);
  return verifiedLink;
}

function paintLinked(externalLink, nativeLink) {
  const nativeEl = byId('fundbNativeWalletAddress');
  const valid = link => link?.address && /^0x[0-9a-f]{40}$/i.test(link.address) && Number(link.chainId) === 97;
  if (valid(externalLink)) {
    addressEl.textContent = 'External wallet: ' + externalLink.address + ' · ' + (externalLink.connector || 'External connector') + ' · BNB Smart Chain Testnet';
    addressEl.hidden = false;
    removeButton.hidden = false;
  } else {
    addressEl.hidden = true;
    removeButton.hidden = true;
  }
  if (nativeEl) {
    nativeEl.hidden = !valid(nativeLink);
    if (valid(nativeLink)) nativeEl.textContent = 'FundB Android wallet: ' + nativeLink.address + ' · BNB Smart Chain Testnet';
  }
}

function watchProvider(provider, connector) {
  activeInjectedProvider = provider;
  activeConnector = connector;
  if (typeof provider.on !== 'function') return;
  provider.on('accountsChanged', async accounts => {
    const address = Array.isArray(accounts) ? accounts[0] : null;
    if (!address) {
      status('The wallet app disconnected this site. Your previously linked public address remains saved in FundB.');
      return;
    }
    try {
      await ensureBscTestnet(provider);
      await savePublicLink(address, connector);
      status('Wallet account changed. The new public address is now linked to your FundB account.');
    } catch (error) {
      status(error?.message || 'The selected wallet account could not be verified on BNB Smart Chain Testnet.', true);
    }
  });
  provider.on('chainChanged', chainId => {
    if (String(chainId).toLowerCase() !== BSC_TESTNET_CHAIN_ID) {
      status('Your wallet changed networks. FundB wallet linking supports BNB Smart Chain Testnet (chain ID 97) only. The last linked address remains saved.');
    } else {
      status('Your wallet is back on BNB Smart Chain Testnet. Reconnect to refresh the linked public address.');
    }
  });
}

async function connectInjected(kind) {
  const provider = injectedProvider(kind);
  if (!provider) {
    throw new Error(kind === 'metamask'
      ? 'MetaMask was not detected. Open this page in the MetaMask browser or install the official wallet.'
      : 'Trust Wallet was not detected. Open this page in the Trust Wallet browser.');
  }
  await account.get();
  const accounts = await provider.request({ method: 'eth_requestAccounts' });
  const address = Array.isArray(accounts) ? accounts[0] : null;
  if (!address || !/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('The wallet did not return a valid public address.');
  await ensureBscTestnet(provider);
  const connector = kind === 'metamask' ? 'MetaMask' : 'Trust Wallet';
  await savePublicLink(address, connector);
  watchProvider(provider, connector);
  status('Wallet connected and its public address linked to your signed-in FundB account. No private key or recovery phrase was accessed.');
}

async function connectWalletConnect() {
  await account.get();
  const projectId = byId('fundbWalletConnectProjectId')?.value.trim();
  if (!projectId || !/^[a-f0-9]{32}$/i.test(projectId)) {
    throw new Error('Enter a valid 32-character WalletConnect Cloud project ID first. It is a public application identifier, not your wallet password.');
  }
  const module = await import('https://esm.sh/@walletconnect/ethereum-provider@2.21.1?bundle');
  const EthereumProvider = module.EthereumProvider || module.default;
  if (!EthereumProvider?.init) throw new Error('WalletConnect could not be loaded. Check your connection and try again.');
  walletConnectProvider = await EthereumProvider.init({
    projectId,
    chains: [97],
    optionalChains: [97],
    showQrModal: true,
    metadata: {
      name: 'FundB Mining',
      description: 'FundB public wallet connection · BNB Smart Chain Testnet',
      url: window.location.origin,
      icons: [new URL('./assets/fundb-logo.png', window.location.href).href]
    }
  });
  await walletConnectProvider.connect();
  const accounts = await walletConnectProvider.request({ method: 'eth_accounts' });
  const address = Array.isArray(accounts) ? accounts[0] : null;
  if (!address || !/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('WalletConnect did not return a valid public address.');
  await ensureBscTestnet(walletConnectProvider);
  await savePublicLink(address, 'WalletConnect');
  watchProvider(walletConnectProvider, 'WalletConnect');
  status('WalletConnect session established and public address linked to your FundB account. No signing was requested.');
}

async function loadLinkedWallet() {
  try {
    const user = await account.get();
    const link = user.prefs?.fundbExternalWallet;
    const nativeLink = user.prefs?.fundbNativeWallet;
    paintLinked(link, nativeLink);
    const linkedAddress = link?.address || nativeLink?.address || null;
    await Promise.all([refreshPublicBalances(linkedAddress), refreshPublicHistory(linkedAddress), refreshNativeHistory(linkedAddress), refreshContractSupply()]);
    if (link?.address || nativeLink?.address) status('Public wallet addresses linked to this FundB account are shown below.');
    else status('Sign in and connect an external wallet or open your Android wallet to link a public address.');
  } catch {
    paintLinked(null);
    await Promise.all([refreshContractSupply(), refreshNativeHistory(null)]);
    status('Sign in to FundB before connecting an external wallet.');
  }
}

async function removeExternalLink() {
  const user = await account.get();
  const prefs = { ...(user.prefs || {}) };
  delete prefs.fundbExternalWallet;
  await account.updatePrefs(prefs);

  // Confirm the unlink on the server before changing the UI or disconnecting
  // the WalletConnect session. A failed read-back must not claim success.
  const verifiedUser = await account.get();
  if (Object.prototype.hasOwnProperty.call(verifiedUser.prefs || {}, 'fundbExternalWallet')) {
    throw new Error('FundB could not verify that the external wallet link was removed. The current link is being kept visible; retry after reconnecting.');
  }

  if (walletConnectProvider) {
    try { await walletConnectProvider.disconnect(); } catch { /* The Appwrite public link is already verified as removed. */ }
    walletConnectProvider = null;
  }
  paintLinked(null, verifiedUser.prefs?.fundbNativeWallet);
  status('The external wallet link was removed from your FundB account. If you want to end an injected-wallet session, disconnect FundB in your wallet app.');
}

function bind(id, action) {
  const button = byId(id);
  if (!button) return;
  button.addEventListener('click', async () => {
    setBusy(true);
    status('Connecting securely…');
    try { await action(); }
    catch (error) { status(error?.message || 'Wallet connection failed. No wallet link was changed.', true); }
    finally { setBusy(false); }
  });
}

byId('fundbRefreshPublicHistory')?.addEventListener('click', async () => {
  try {
    const user = await account.get();
    const address = user.prefs?.fundbExternalWallet?.address || user.prefs?.fundbNativeWallet?.address || null;
    await Promise.all([refreshPublicHistory(address), refreshNativeHistory(address)]);
  } catch {
    status('Sign in to FundB and link a public wallet before refreshing activity.', true);
  }
});

byId('fundbRefreshNativeHistory')?.addEventListener('click', async () => {
  try {
    const user = await account.get();
    const address = user.prefs?.fundbExternalWallet?.address || user.prefs?.fundbNativeWallet?.address || null;
    await refreshNativeHistory(address);
  } catch {
    await refreshNativeHistory(null);
    status('Sign in to FundB and link a public wallet before refreshing native tBNB activity.', true);
  }
});
byId('fundbLoadOlderNativeHistory')?.addEventListener('click', loadOlderNativeHistory);

byId('fundbRefreshPublicBalances')?.addEventListener('click', async () => {
  try {
    const user = await account.get();
    const address = user.prefs?.fundbExternalWallet?.address || user.prefs?.fundbNativeWallet?.address || null;
    await Promise.all([refreshPublicBalances(address), refreshContractSupply()]);
  } catch {
    status('Sign in to FundB and link a public wallet before refreshing balances.', true);
  }
});

bind('fundbConnectMetaMask', () => connectInjected('metamask'));
bind('fundbConnectTrustWallet', () => connectInjected('trust'));
bind('fundbConnectWalletConnect', connectWalletConnect);
removeButton?.addEventListener('click', async () => {
  removeButton.disabled = true;
  try { await removeExternalLink(); }
  catch (error) { status(error?.message || 'Could not remove the external wallet link.', true); }
  finally { removeButton.disabled = false; }
});

// Mint a short-lived Appwrite JWT only when the user opens the native wallet.
// It carries account authentication, never wallet secrets, and is handed to Android
// through the already-registered custom-scheme navigation without a JS bridge.
window.__fundbPrepareNativeWalletOpen = async () => {
  const userAgent = navigator.userAgent || '';
  const inFundBAndroidWebView = userAgent.includes('FundBAndroidApp') || /;\s*wv\)/i.test(userAgent);
  if (!inFundBAndroidWebView) {
    status('Open this page inside your installed FundB Android app to enter the native wallet. The browser wallet remains view-only; no recovery phrase or private key is requested.');
    return;
  }
  try {
    await account.get();
    const sessionJwt = await account.createJWT();
    window.__fundbWalletLinkJwt = sessionJwt?.jwt || null;
  } catch {
    window.__fundbWalletLinkJwt = null;
  }
  // The HTTPS route is understood by both the existing APK and the updated
  // native host, preserving navigation for already-installed older builds.
  window.location.href = '/?fundb_native_wallet=1';
};

document.addEventListener('click', event => {
  const link = event.target?.closest?.('a[href="fundb-wallet://open"]');
  if (!link) return;
  event.preventDefault();
  window.__fundbPrepareNativeWalletOpen();
});

loadLinkedWallet();
window.addEventListener('fundb-auth-ready', loadLinkedWallet);
