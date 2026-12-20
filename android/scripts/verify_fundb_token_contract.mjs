// Read-only verification of the selected FundB token contract on BNB Smart Chain Testnet.
// This script never signs transactions, sends tokens, deploys contracts, or changes project/app data.
const RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org";
const EXPECTED_CHAIN_ID = "0x61";
const CONTRACT = "0x6903a593920f9aa15d0673048a4d4eb40c5ee827";
const INITIAL_HOLDER = "0xeccfc01cbf7dcbfad98f87485361f70c8080e833";
const DEPLOYMENT_TX = "0x416404b89f48ed603d683d583bc5fd441356fee90034f4dffc80cb133eae94b1";
const EXPECTED_SUPPLY = 10_000_000_000n * 10n ** 18n;
let requestId = 0;

async function rpc(method, params) {
  const id = ++requestId;
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.jsonrpc !== "2.0" || payload.id !== id || payload.error || !("result" in payload)) {
    throw new Error(`${method}: invalid or error JSON-RPC response`);
  }
  return payload.result;
}

function decodeAbiString(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-f]+$/i.test(hex) || hex.length < 66) {
    throw new Error("Token metadata returned malformed ABI data");
  }
  const data = hex.slice(2);
  const offset = Number(BigInt(`0x${data.slice(0, 64)}`)) * 2;
  if (Number.isSafeInteger(offset) && offset >= 64 && offset + 64 <= data.length) {
    const length = Number(BigInt(`0x${data.slice(offset, offset + 64)}`));
    const start = offset + 64;
    const end = start + length * 2;
    if (Number.isSafeInteger(length) && length > 0 && end <= data.length) {
      return Buffer.from(data.slice(start, end), "hex").toString("utf8");
    }
  }
  const bytes32 = Buffer.from(data.slice(0, 64), "hex").toString("utf8").replace(/\0+$/, "");
  if (bytes32) return bytes32;
  throw new Error("Token name/symbol is empty or uses an unsupported ABI encoding");
}

function decodeUint(hex, label) {
  if (typeof hex !== "string" || !/^0x[0-9a-f]{64}$/i.test(hex)) {
    throw new Error(`${label} returned invalid ABI uint256 data`);
  }
  return BigInt(hex);
}

async function main() {
  const chainId = String(await rpc("eth_chainId", [])).toLowerCase();
  if (chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(`Wrong network: expected BSC Testnet chain ID 97, received ${chainId}`);
  }

  const [code, receipt] = await Promise.all([
    rpc("eth_getCode", [CONTRACT, "latest"]),
    rpc("eth_getTransactionReceipt", [DEPLOYMENT_TX]),
  ]);
  if (typeof code !== "string" || !/^0x[0-9a-f]+$/i.test(code) || code === "0x" || /^0x0+$/i.test(code)) {
    throw new Error("No deployed contract bytecode found at the selected FUNDB address");
  }
  if (!receipt || String(receipt.status).toLowerCase() !== "0x1" ||
      String(receipt.contractAddress).toLowerCase() !== CONTRACT) {
    throw new Error("Recorded deployment transaction does not confirm the exact configured contract address");
  }

  const holderArg = INITIAL_HOLDER.slice(2).toLowerCase().padStart(64, "0");
  const [decimalsHex, symbolHex, nameHex, supplyHex, holderBalanceHex] = await Promise.all([
    rpc("eth_call", [{ to: CONTRACT, data: "0x313ce567" }, "latest"]),
    rpc("eth_call", [{ to: CONTRACT, data: "0x95d89b41" }, "latest"]),
    rpc("eth_call", [{ to: CONTRACT, data: "0x06fdde03" }, "latest"]),
    rpc("eth_call", [{ to: CONTRACT, data: "0x18160ddd" }, "latest"]),
    rpc("eth_call", [{ to: CONTRACT, data: `0x70a08231${holderArg}` }, "latest"]),
  ]);

  const decimals = Number(decodeUint(decimalsHex, "decimals"));
  const totalSupply = decodeUint(supplyHex, "totalSupply");
  const holderBalance = decodeUint(holderBalanceHex, "initial holder balance");
  const symbol = decodeAbiString(symbolHex);
  const name = decodeAbiString(nameHex);

  if (name !== "FundB" || symbol !== "FUNDB" || decimals !== 18 ||
      totalSupply !== EXPECTED_SUPPLY || holderBalance !== EXPECTED_SUPPLY) {
    throw new Error("Existing contract metadata, decimals, total supply, or initial-holder balance did not match the approved deployment values");
  }

  console.log(JSON.stringify({
    status: "verified",
    mode: "READ_ONLY — NO DEPLOYMENT OR TRANSACTIONS",
    network: "BNB Smart Chain Testnet",
    chainId: 97,
    contract: CONTRACT,
    contractCode: "deployed",
    deploymentTransaction: DEPLOYMENT_TX,
    deploymentReceipt: "confirmed",
    name,
    symbol,
    decimals,
    totalSupply: totalSupply.toString(),
    initialHolder: INITIAL_HOLDER,
    initialHolderBalance: holderBalance.toString(),
  }, null, 2));
}

main().catch((error) => {
  console.error("FUNDB contract verification unavailable or failed:", error.message);
  process.exitCode = 1;
});
