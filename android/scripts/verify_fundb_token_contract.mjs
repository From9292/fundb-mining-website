// Read-only verification of the selected FundB token contract on BNB Smart Chain Testnet.
// This script never signs transactions, sends tokens, or changes project/app data.
const RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org";
const EXPECTED_CHAIN_ID = "0x61";
const CONTRACT = "0x6903a593920f9aa15d0673048a4d4eb40c5ee827";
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
  // Some older ERC-20 contracts return bytes32 instead of a dynamic string.
  const bytes32 = Buffer.from(data.slice(0, 64), "hex").toString("utf8").replace(/\0+$/, "");
  if (bytes32) return bytes32;
  throw new Error("Token name/symbol is empty or uses an unsupported ABI encoding");
}

async function main() {
  const chainId = String(await rpc("eth_chainId", [] )).toLowerCase();
  if (chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(`Wrong network: expected BSC Testnet chain ID 97, received ${chainId}`);
  }

  const code = await rpc("eth_getCode", [CONTRACT, "latest"]);
  if (typeof code !== "string" || !/^0x[0-9a-f]+$/i.test(code) || code === "0x" || /^0x0+$/i.test(code)) {
    throw new Error("No deployed contract bytecode found at the selected FUNDB address");
  }

  const [decimalsHex, symbolHex, nameHex] = await Promise.all([
    rpc("eth_call", [{ to: CONTRACT, data: "0x313ce567" }, "latest"]),
    rpc("eth_call", [{ to: CONTRACT, data: "0x95d89b41" }, "latest"]),
    rpc("eth_call", [{ to: CONTRACT, data: "0x06fdde03" }, "latest"]),
  ]);

  if (typeof decimalsHex !== "string" || !/^0x[0-9a-f]{64}$/i.test(decimalsHex)) {
    throw new Error("FUNDB decimals() returned invalid ABI data");
  }
  const decimals = Number(BigInt(decimalsHex));
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("FUNDB decimals() returned an unsupported value");
  }
  const symbol = decodeAbiString(symbolHex);
  const name = decodeAbiString(nameHex);
  if (symbol.length > 32 || name.length > 96) {
    throw new Error("Token metadata exceeds safe display limits");
  }

  console.log(JSON.stringify({
    status: "verified",
    network: "BNB Smart Chain Testnet",
    chainId: 97,
    contract: CONTRACT,
    contractCode: "deployed",
    name,
    symbol,
    decimals,
    balanceDisplay: "NOT ENABLED — verification only; no token balance is queried",
  }, null, 2));
}

main().catch((error) => {
  console.error("FUNDB contract verification unavailable or failed:", error.message);
  process.exitCode = 1;
});
