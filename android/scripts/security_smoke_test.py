#!/usr/bin/env python3
"""Static safety regression checks for the FundB Android host and native wallet."""
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID_NS = "{http://schemas.android.com/apk/res/android}"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> int:
    manifest_path = ROOT / "app/src/main/AndroidManifest.xml"
    activity_path = ROOT / "app/src/main/java/com/fundb/mining/MainActivity.kt"
    gradle_path = ROOT / "app/build.gradle.kts"
    wallet_policy_path = ROOT / "wallet/SECURITY_DESIGN.md"

    manifest = ET.parse(manifest_path).getroot()
    permissions = {node.attrib.get(ANDROID_NS + "name") for node in manifest.findall("uses-permission")}
    require(permissions == {"android.permission.INTERNET"}, f"Unexpected Android permissions: {sorted(permissions)}")
    app = manifest.find("application")
    require(app is not None, "Manifest application element is missing")
    require(app.attrib.get(ANDROID_NS + "allowBackup") == "false", "Android backup must remain disabled")
    require(app.attrib.get(ANDROID_NS + "usesCleartextTraffic") == "false", "Cleartext network traffic must remain disabled")
    require(app.attrib.get(ANDROID_NS + "debuggable") != "true", "Do not enable debuggable in the manifest")
    require(app.attrib.get(ANDROID_NS + "icon") == "@mipmap/ic_launcher", "FundB launcher icon must be declared")
    icon_path = ROOT / "app/src/main/res/mipmap-anydpi/ic_launcher.xml"
    adaptive_icon_path = ROOT / "app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml"
    foreground_path = ROOT / "app/src/main/res/drawable/ic_launcher_foreground.xml"
    require(icon_path.is_file() and adaptive_icon_path.is_file() and foreground_path.is_file(),
            "Legacy and adaptive FundB launcher icon resources must exist")
    require(ET.parse(adaptive_icon_path).getroot().tag == "adaptive-icon",
            "Android 8+ launcher icon must use an adaptive-icon resource")

    launcher = next((node for node in app.findall("activity")
                     if node.attrib.get(ANDROID_NS + "name") == ".MainActivity"), None)
    require(launcher is not None and launcher.attrib.get(ANDROID_NS + "exported") == "true",
            "Launcher activity must explicitly declare exported=true")
    launcher_filters = launcher.findall("intent-filter")
    main_filter = next((node for node in launcher_filters
                        if any(action.attrib.get(ANDROID_NS + "name") == "android.intent.action.MAIN"
                               for action in node.findall("action"))), None)
    require(main_filter is not None, "Standard launcher intent must remain registered")
    actions = {n.attrib.get(ANDROID_NS + "name") for n in main_filter.findall("action")}
    categories = {n.attrib.get(ANDROID_NS + "name") for n in main_filter.findall("category")}
    require(actions == {"android.intent.action.MAIN"} and categories == {"android.intent.category.LAUNCHER"},
            "Standard launcher intent must remain unchanged")
    wallet_filter = next((node for node in launcher_filters
                          if any(action.attrib.get(ANDROID_NS + "name") == "android.intent.action.VIEW"
                                 for action in node.findall("action"))), None)
    require(wallet_filter is not None, "External FundB wallet link must be registered")
    wallet_actions = {n.attrib.get(ANDROID_NS + "name") for n in wallet_filter.findall("action")}
    wallet_categories = {n.attrib.get(ANDROID_NS + "name") for n in wallet_filter.findall("category")}
    wallet_data = wallet_filter.find("data")
    require(wallet_actions == {"android.intent.action.VIEW"} and
            wallet_categories == {"android.intent.category.DEFAULT", "android.intent.category.BROWSABLE"} and
            wallet_data is not None and wallet_data.attrib.get(ANDROID_NS + "scheme") == "fundb-wallet" and
            wallet_data.attrib.get(ANDROID_NS + "host") == "open",
            "Only the explicit public FundB wallet route may launch the app")

    source = activity_path.read_text(encoding="utf-8")
    for required in ('uri.scheme == "https" && uri.host == appHost', "SslErrorHandler", "handler.cancel()",
                     "WebSettings.MIXED_CONTENT_NEVER_ALLOW", "allowFileAccess = false",
                     "allowContentAccess = false", "Intent.ACTION_VIEW", "fundb_native_wallet",
                     "WalletActivity::class.java", "intent?.data?.let", "isNativeWalletUri(uri, appHost)"):
        require(required in source, f"WebView host is missing security boundary: {required}")
    for forbidden in ("handler.proceed()", "addJavascriptInterface", "PrivateKey", "SecretKey",
                      "Mnemonic", "signTransaction", "eth_sendRawTransaction"):
        require(forbidden not in source, f"WebView host must not bypass TLS or access wallet secrets: {forbidden}")

    vault_path = ROOT / "app/src/main/java/com/fundb/mining/EncryptedSeedVault.kt"
    require(vault_path.is_file(), "Android Keystore wallet vault must exist")
    vault = vault_path.read_text(encoding="utf-8")
    for required in ("AndroidKeyStore", "AES/GCM/NoPadding", "KeyGenParameterSpec",
                     "setRandomizedEncryptionRequired(true)", "GCMParameterSpec", "AtomicFile",
                     "context.noBackupFilesDir", "updateAAD", "fun delete()", "envelope.fill(0)",
                     "encrypted.fill(0)"):
        require(required in vault, f"Encrypted vault safeguard missing: {required}")
    for forbidden in ("Log.d(", "Log.i(", "Log.e(", "SharedPreferences", "addJavascriptInterface", "https://", "http://"):
        require(forbidden not in vault, f"Vault must not log, use browser storage, or access network: {forbidden}")
    require("Mnemonic(" not in vault and "HDWallet(" not in vault and "eth_sendRawTransaction" not in vault,
            "Vault must remain storage-only")

    wallet_path = ROOT / "app/src/main/java/com/fundb/mining/WalletActivity.kt"
    core_path = ROOT / "app/src/main/java/com/fundb/mining/WalletKeyManager.kt"
    tests_path = ROOT / "app/src/androidTest/java/com/fundb/mining/WalletKeyManagerInstrumentedTest.kt"
    require(wallet_path.is_file() and core_path.is_file() and tests_path.is_file(),
            "Native wallet UI, core, and instrumented tests must all exist")
    wallet = wallet_path.read_text(encoding="utf-8")
    require("Off-chain mining rewards" not in wallet and "currentMiningBalance" not in wallet,
            "Off-chain mining ledger balances must remain on the Mine dashboard, not the wallet UI")
    require('.setNeutralButton("Receive") { _, _ ->' in wallet and "showReceiveSheet(it)" in wallet,
            "Asset detail Receive action must open the actual local-address receive sheet")
    require('val send = makeButton("↑\\nSend") { showSendUnavailable() }' in wallet
            and "send.isEnabled = false" in wallet
            and "FundB's gas-sponsored transaction service and relayer are not yet connected and verified" in wallet
            and "No transaction has been created" in wallet,
            "Send must remain fail-closed until FundB-sponsored gas and relayer safeguards are verified")
    require('val swap = makeButton("↔\\nSwap")' in wallet and "swap.isEnabled = false" in wallet,
            "Swap must remain disabled until a verified provider and transaction flow exist")
    require('Triple("↓", "Receive", "WALLET READY")' in wallet
            and "scrollToDashboardSection(heading)" in wallet,
            "Wallet quick navigation must retain its real Receive destination")
    require("private fun showManageCrypto()" in wallet
            and '"hidden_assets"' in wallet
            and "walletUiPrefs.edit().putStringSet" in wallet,
            "Manage Crypto must persist reversible local asset visibility without deleting assets")
    require('"inactivity_lock_minutes"' in wallet
            and "minutes * 60_000L" in wallet
            and "override fun onUserInteraction()" in wallet,
            "Configurable foreground inactivity lock must reset on interaction")
    transaction_rpc_path = ROOT / "app/src/main/java/com/fundb/mining/BscTestnetTransactionRpc.kt"
    require(transaction_rpc_path.is_file(), "BSC testnet transaction RPC must exist")
    transaction_rpc = transaction_rpc_path.read_text(encoding="utf-8")
    for required in ("EXPECTED_CHAIN_ID = \"0x61\"", "eth_getTransactionCount", "eth_gasPrice",
                     "eth_estimateGas", "eth_getBalance", "MAX_GAS_PRICE_WEI",
                     "gasPrice.signum() > 0", "estimatedGas <= BigInteger.valueOf(GAS_LIMIT)"):
        require(required in transaction_rpc, f"Testnet transaction RPC safety check missing: {required}")
    require("balance >= amountWei.add(fee)" in transaction_rpc,
            "Testnet transaction preview must check amount plus fee before it can be considered")
    require("eth_sendRawTransaction" not in transaction_rpc and "eth_getTransactionReceipt" not in transaction_rpc,
            "Do not broadcast user-paid transfers while the required FundB sponsor/relayer is absent")

    signer_path = ROOT / "app/src/main/java/com/fundb/mining/BscTestnetTransactionSigner.kt"
    signer_tests_path = ROOT / "app/src/androidTest/java/com/fundb/mining/WalletKeyManagerInstrumentedTest.kt"
    require(signer_path.is_file(), "Isolated BSC testnet native transaction signer must exist")
    signer = signer_path.read_text(encoding="utf-8")
    for required in ("CHAIN_ID = 97L", "chainId == CHAIN_ID", "NATIVE_TRANSFER_GAS_LIMIT = 21_000L",
                     "MAX_GAS_PRICE_WEI", "AnySigner.sign", "privateKeyBytes.fill(0)",
                     "gasLimit == NATIVE_TRANSFER_GAS_LIMIT", "amountWei.signum() > 0"):
        require(required in signer, f"Testnet transaction signer safety check missing: {required}")
    for forbidden in ("eth_sendRawTransaction", "HttpURLConnection", "URL(", "Log.d(", "Log.i(", "Log.e("):
        require(forbidden not in signer, f"Local signer must not broadcast, access network, or log: {forbidden}")
    core = core_path.read_text(encoding="utf-8")
    require("signBscTestnetNativeTransfer" in core,
            "Encrypted wallet core must expose the re-unlock-gated testnet signing operation")
    signer_tests = signer_tests_path.read_text(encoding="utf-8")
    for required in ("localSignerCreatesOnlyAValidBscTestnetNativeTransfer",
                     "localSignerRejectsMainnetAndMalformedOrUnsafeNativeTransfers"):
        require(required in signer_tests, f"Testnet signer instrumentation test missing: {required}")

    core = core_path.read_text(encoding="utf-8")
    turnkey_path = ROOT / "app/src/main/java/com/fundb/mining/TurnkeyReadOnlyService.kt"
    require(turnkey_path.is_file(), "Native read-only Turnkey client must exist")
    turnkey = turnkey_path.read_text(encoding="utf-8")
    for required in ("turnkey/verify-native", "Authorization", "Bearer $appwriteJwt",
                     "connectTimeout = 10_000", "readTimeout = 12_000",
                     'response.optBoolean("ok")', 'response.optBoolean("authenticated")',
                     'response.optBoolean("readOnly")', "MAX_RESPONSE_BYTES"):
        require(required in turnkey, f"Native Turnkey read-only authentication safeguard missing: {required}")
    for forbidden in ("unlockedAddress", "recoveryPhrase", "privateKey", "seedPhrase",
                      "eth_sendRawTransaction", "eth_sendTransaction", "personal_sign"):
        require(forbidden not in turnkey, f"Turnkey service client must not transmit wallet data or sign: {forbidden}")
    require("TurnkeyReadOnlyService.verify(sessionJwt)" not in wallet and
            "SECURE SERVICE CONNECTION" not in wallet and
            "turnkeyExecutor" not in wallet,
            "Read-only Turnkey developer diagnostics must not appear in the end-user wallet UI")
    require("TurnkeyReadOnlyService" not in wallet,
            "The wallet UI must not expose a standalone service diagnostic panel")

    for required in ("BNB Smart Chain Testnet", "Chain ID: 97", "Create new wallet",
                     "Import recovery phrase", "Copy receive address", "QRCodeWriter", "BarcodeFormat.QR_CODE", "FLAG_SECURE",
                     "Wallet password", "Lock wallet now", "Show password", "Forgot password? Restore with recovery phrase", "How FundB Wallet Works & Tokenomics"):
        require(required in wallet, f"Wallet UI missing expected native testnet control: {required}")
    for required in ("showRecoveryPhraseVerification", "SecureRandom()", "Verify your recovery backup",
                     "words[positions[0]]", "words[positions[1]]"):
        require(required in wallet, f"Recovery backup verification safeguard missing: {required}")
    require(wallet.find("showRecoveryPhraseVerification(generated.recoveryPhrase)") <
            wallet.find("NativeWalletCore.save(this, generated.recoveryPhrase, passwordChars)"),
            "A new wallet must pass the local recovery backup challenge before encrypted storage")
    for forbidden in ("Mnemonic(", "HDWallet(", "PrivateKey", "SecretKey", "addJavascriptInterface",
                      "eth_sendRawTransaction", "Appwrite.Client", "Account("):
        require(forbidden not in wallet, f"Wallet UI must not handle secrets, networking, or signing: {forbidden}")

    rpc_path = ROOT / "app/src/main/java/com/fundb/mining/BscTestnetReadOnlyRpc.kt"
    if not rpc_path.is_file():
        raise AssertionError("Read-only BSC testnet balance client must exist")
    rpc = rpc_path.read_text(encoding="utf-8")
    economics_path = ROOT / "app/src/main/java/com/fundb/mining/FundbEconomics.kt"
    require(economics_path.is_file(), "Centralized FundB Android economics configuration must exist")
    economics = economics_path.read_text(encoding="utf-8")
    for required in ('const val TESTNET_CHAIN_ID = 97', 'const val TESTNET_CHAIN_ID_HEX = "0x61"',
                     'const val TESTNET_NETWORK_NAME = "BNB Smart Chain Testnet"',
                     'const val TOKEN_SYMBOL = "tFUNDB"', 'const val TOKEN_DECIMALS = 18',
                     'const val TOKEN_CONTRACT = "0x6903a593920f9aa15d0673048a4d4eb40c5ee827"',
                     'const val MINING_SESSION_SECONDS = 86_400', 'const val BASE_SESSION_REWARD = 3.0',
                     'const val REQUIRED_CONSECUTIVE_DAYS = 7', 'const val MINIMUM_WITHDRAWAL = 21.0',
                     'const val MAXIMUM_WITHDRAWAL = 105.0', 'const val WITHDRAWAL_COOLDOWN_HOURS = 168',
                     'const val PROPOSED_TOTAL_SUPPLY = 10_000_000_000L',
                     'const val COMMUNITY_ALLOCATION_MIN_BPS = 3_500',
                     'const val COMMUNITY_ALLOCATION_MAX_BPS = 4_000'):
        require(required in economics, f"Centralized Android economics setting missing: {required}")
    require("FundbEconomics.TESTNET_CHAIN_ID_HEX" in rpc
            and "FundbEconomics.TOKEN_CONTRACT" in rpc
            and "FundbEconomics.TOKEN_DECIMALS" in rpc,
            "Read-only RPC must consume the centralized FundB testnet identity")
    for required in ("https://bsc-testnet-dataseed.bnbchain.org", '"eth_chainId"',
                     '"eth_getBalance"', '"eth_getCode"', '"eth_call"', "0x313ce567",
                     "0x70a08231", "0x18160ddd", "FUNDB_DECIMALS = FundbEconomics.TOKEN_DECIMALS", "getFundbBalance(address: String)", "getFundbTotalSupply()",
                     "BigInteger(hex.substring(2), 16)", "BigDecimal.TEN.pow(decimals)",
                     "connectTimeout = TIMEOUT_MS", "readTimeout = TIMEOUT_MS", "RoundingMode.DOWN"):
        require(required in rpc, f"Read-only testnet RPC safeguard or balance conversion missing: {required}")
    for forbidden in ("eth_sendRawTransaction", "eth_sendTransaction", "personal_sign",
                      "wallet_addEthereumChain", "PrivateKey", "Mnemonic", "Appwrite"):
        require(forbidden not in rpc, f"Read-only RPC client must never sign, send or access secrets: {forbidden}")
    require("BscTestnetReadOnlyRpc.getTbnbBalance" in wallet
            and "BscTestnetReadOnlyRpc.getFundbBalance" in wallet
            and "READ-ONLY FUNDB TOKEN BALANCE" in wallet
            and "18 decimals" in wallet
            and "testnet balance" in wallet.lower()
            and "BscTestnetReadOnlyRpc.getFundbTotalSupply()" in wallet
            and "Verified BSC Testnet contract supply" in wallet,
            "Native wallet must expose read-only tBNB and verified FUNDB testnet balances")

    supply_tests_path = ROOT / "app/src/androidTest/java/com/fundb/mining/BscTestnetSupplyReadOnlyTest.kt"
    require(supply_tests_path.is_file(), "Read-only FUNDB supply formatting tests must exist")
    supply_tests = supply_tests_path.read_text(encoding="utf-8")
    for required in ("proposedTenBillionTokenSupplyFormatsWithoutFloatingPointLoss",
                     "smallFractionalSupplyUsesSixDecimalPlaces",
                     "negativeSupplyIsRejected"):
        require(required in supply_tests, f"FUNDB supply regression test missing: {required}")

    native_history_path = ROOT / "app/src/main/java/com/fundb/mining/TbnbTransactionHistoryRpc.kt"
    native_history_tests_path = ROOT / "app/src/androidTest/java/com/fundb/mining/TbnbTransactionHistoryRpcTest.kt"
    require(native_history_path.is_file() and native_history_tests_path.is_file(),
            "Read-only native tBNB history scanner and instrumented tests must exist")
    native_history = native_history_path.read_text(encoding="utf-8")
    require("EXPECTED_CHAIN_ID = FundbEconomics.TESTNET_CHAIN_ID_HEX" in native_history,
            "Native tBNB history must consume the centralized BSC Testnet chain ID")
    for required in ("eth_getBlockByNumber", "eth_getTransactionReceipt",
                     "PAGE_BLOCKS = 32L", "REQUIRED_CONFIRMATIONS = 12L",
                     "MAX_MATCHING_TRANSACTIONS", "effectiveGasPrice", "parseTransactions",
                     'status = if (success) "CONFIRMED" else "FAILED"'):
        require(required in native_history, f"Native tBNB history safeguard missing: {required}")
    for forbidden in ("eth_sendRawTransaction", "eth_sendTransaction", "personal_sign",
                      "PrivateKey", "Mnemonic", "Appwrite", "signTransaction"):
        require(forbidden not in native_history,
                f"Native tBNB history must remain read-only and secret-free: {forbidden}")
    native_history_tests = native_history_tests_path.read_text(encoding="utf-8")
    for required in ("parserReportsConfirmedIncomingAndFailedOutgoingWithActualGasFees",
                     "parserRejectsMatchingTransactionsWithoutVerifiableReceipts",
                     "formatterRejectsNegativeNativeAmounts"):
        require(required in native_history_tests, f"Native tBNB history regression test missing: {required}")
    for required in ("RECENT NATIVE tBNB ACTIVITY", "TbnbTransactionHistoryRpc.loadPage",
                     "Open verified BscScan transaction"):
        require(required in wallet, f"Native tBNB activity UI missing: {required}")

    history_path = ROOT / "app/src/main/java/com/fundb/mining/FundbTokenHistoryRpc.kt"
    history_tests_path = ROOT / "app/src/androidTest/java/com/fundb/mining/FundbTokenHistoryRpcTest.kt"
    require(history_path.is_file() and history_tests_path.is_file(),
            "Bounded FUNDB transfer scanner and its instrumented tests must exist")
    history = history_path.read_text(encoding="utf-8")
    require("FundbEconomics.TESTNET_CHAIN_ID_HEX" in history
            and "FundbEconomics.TOKEN_CONTRACT" in history,
            "FUNDB token history must consume the centralized BSC Testnet identity")
    for required in ("eth_getLogs", "TRANSFER_TOPIC", "SCAN_BLOCKS = 2_000L", "REQUIRED_CONFIRMATIONS = 12L",
                     "parseLogs", "eth_getCode", "0x313ce567"):