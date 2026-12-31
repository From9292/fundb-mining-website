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
    brand_logo_path = ROOT / "app/src/main/res/drawable-nodpi/fundb_brand_logo.png"
    require(brand_logo_path.is_file(), "Official FundB dashboard logo must be reused in the native wallet")
    for required in ("R.drawable.fundb_brand_logo", "Official FundB Mining dashboard logo",
                     "FundB wallet dashboard background image",
                     "Color.rgb(30, 42, 43)", "Color.rgb(21, 33, 38)", "Color.rgb(54, 41, 22)",
                     "TRANSACTION HISTORY", "All assets", "tFUNDB TOKEN ACTIVITY",
                     "private fun showFundbPinVerification", "Digit $digit", "MINING BALANCE",
                     "addMiningRewardsDisplay(this)", "refreshMiningRewardsDisplay",
                     'BigDecimal("0.60")', "FundbMiningLedgerService.read(jwt)"):
        require(required in wallet, f"FundB dashboard visual identity missing from native wallet: {required}")
    require("addMiningRewardsCard()" not in wallet,
            "Mining balance must appear once in the wallet hero, not as a duplicate lower card")
    require("Off-chain mining rewards" not in wallet and "currentMiningBalance" not in wallet,
            "Off-chain mining ledger balances must remain on the Mine dashboard, not the wallet UI")
    require('.setNeutralButton("Receive") { _, _ ->' in wallet and "showReceiveSheet(it)" in wallet,
            "Asset detail Receive action must open the actual local-address receive sheet")
    require('"↑", "Send",' in wallet
            and '"Send on BNB Smart Chain Testnet"' in wallet
            and "unlockedAddress != null" in wallet
            and "private fun showSponsoredSendAssetChooser()" in wallet
            and "private fun submitSponsoredTransfer(" in wallet
            and "signSponsoredBscTestnetTransfer" in wallet
            and "sponsoredSendInFlight.compareAndSet(false, true)" in wallet
            and "No normal-gas fallback was attempted." in wallet
            and "latest.sponsorName.equals(prepared.sponsorName" in wallet
            and "Sponsor identity changed" in wallet,
            "Send must use the locally signed, sponsor-eligibility-gated EOA flow with duplicate-submit protection")
    sponsor_rpc_path = ROOT / "app/src/main/java/com/fundb/mining/MegaFuelPaymasterRpc.kt"
    sponsor_signer_path = ROOT / "app/src/main/java/com/fundb/mining/BscTestnetTransactionSigner.kt"
    require(sponsor_rpc_path.is_file() and sponsor_signer_path.is_file(),
            "NodeReal MegaFuel EOA client and local sponsored signer must exist")
    sponsor_rpc = sponsor_rpc_path.read_text(encoding="utf-8")
    sponsor_signer = sponsor_signer_path.read_text(encoding="utf-8")
    for required in ("https://bsc-megafuel-testnet.nodereal.io/", '"pm_isSponsorable"',
                     '"eth_getTransactionCount"', '"eth_sendRawTransaction"',
                     "isSponsorable(response)", "gas", "User-Agent",
                     "No transaction was sent and no user-paid gas fallback was attempted",
                     "Receipt RPC is not BNB Smart Chain Testnet (chain ID 97)", "receiptMatchesHash",
                     "REQUIRED_CONFIRMATIONS = 12L", "hasRequiredConfirmations",
                     "fundbSponsorName(response)", "No transaction was signed or sent."):
        require(required in sponsor_rpc, f"MegaFuel EOA sponsor safeguard missing: {required}")
    for required in ("signSponsoredNativeTransfer", "signSponsoredFundbTransfer",
                     "gasPrice = ByteString.EMPTY", "chainId == CHAIN_ID",
                     'tokenContract = "0x6903A593920F9aA15D0673048A4D4eb40c5eE827"',
                     "privateKeyBytes.fill(0)"):
        require(required in sponsor_signer, f"Zero-gas local sponsored signer safeguard missing: {required}")
    require(not re.search(r"\b(?:swap|nfts?)\b", wallet, re.I) and
            "private fun showSwap" not in wallet and "createSwapQuote" not in wallet and
            "private fun showNftOwnership" not in wallet,
            "Swap and NFT ownership must be removed from the BSC Testnet wallet UI")
    require('Triple("↓", "Receive", "QUICK ACTIONS")' in wallet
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
    for required in ("__allocation-wallet-check", "EXPECTED_ALLOCATION", "FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT",
                     "checkedAddresses", "matchedAddresses", "turnkeyManaged", "BSC testnet (chain 97)",
                     "payoutsEnabled", "signingEnabled", "MAX_RESPONSE_BYTES"):
        require(required in turnkey, f"SafePal allocation verification safeguard missing: {required}")
    for forbidden in ("EXPECTED_TREASURY", "turnkey/treasury-verify", "appwriteJwt",
                      "unlockedAddress", "recoveryPhrase", "privateKey", "seedPhrase",
                      "eth_sendRawTransaction", "eth_sendTransaction", "personal_sign"):
        require(forbidden not in turnkey, f"Allocation verification must not use the old treasury, transmit wallet secrets or sign: {forbidden}")
    require("TurnkeyReadOnlyService.verifyAllocationWallet()" in wallet and
            "turnkeyAllocationStatusView" in wallet and
            "turnkeyVerificationStarted" in wallet and
            "payouts remain disabled" in turnkey,
            "SafePal allocation verification must be read-only and must not enable payouts")
    roles_path = ROOT / "app/src/main/java/com/fundb/mining/FundBWalletRoles.kt"
    require(roles_path.is_file(), "Canonical FundB wallet-role configuration must exist")
    roles = roles_path.read_text(encoding="utf-8")
    require('RABBY_TOTAL_SUPPLY = "0xeccfc01cbf7dcbfad98f87485361f70c8080e833"' in roles and
            'SAFEPAL_ALLOCATION_PAYOUT = "0xD4B30732782754F64E52deF847586cffDfB7F115"' in roles and
            'SAFEPAL_SPONSOR_GAS = "0x96823AF694AC01Bdb22CA226BDaA64fDF00138Ab"' in roles,
            "Rabby supply, SafePal allocation payout, and SafePal sponsor gas addresses must remain distinct")
    require("FundBWalletRoles.RABBY_TOTAL_SUPPLY" in wallet and
            "FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT" in wallet and
            "FundBWalletRoles.SAFEPAL_SPONSOR_GAS" in wallet,
            "Wallet dashboard must clearly label the three distinct FundB wallet roles")

    import_service_path = ROOT / "app/src/main/java/com/fundb/mining/TurnkeyAllocationImportService.kt"
    require(import_service_path.is_file(), "Secure Turnkey allocation import client must exist")
    import_service = import_service_path.read_text(encoding="utf-8")
    for required in ("encryptWalletToBundle", "__allocation-import-init", "__allocation-import-complete",
                     "FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT", "encryptedBundle",
                     "Authorization", "Cache-Control", "MAX_RESPONSE_BYTES",
                     "payoutsEnabled", "signingEnabled"):
        require(required in import_service, f"SafePal encrypted Turnkey import safeguard missing: {required}")
    for forbidden in ("Log.d(", "Log.i(", "Log.e(", "Log.w(", '.put("recoveryPhrase"',
                      '.put("mnemonic"', "eth_sendRawTransaction", "eth_sendTransaction", "personal_sign"):
        require(forbidden not in import_service, f"Turnkey import client must not log secrets, send plaintext recovery material, or sign: {forbidden}")
    require(import_service.find("encryptWalletToBundle") < import_service.find('"/__allocation-import-complete"'),
            "SafePal phrase must be encrypted before the completion request is sent")
    require('implementation("com.turnkey:crypto:1.0.2")' in (ROOT / "app/build.gradle.kts").read_text(encoding="utf-8"),
            "Turnkey's pinned client-side encryption library must be included")
    register_method_start = wallet.find("private fun registerSafePalAllocationWithTurnkey()")
    register_method_end = wallet.find("private fun startTurnkeyAuthProxyVerification()", register_method_start)
    register_method = wallet[register_method_start:register_method_end]
    require(register_method_start >= 0 and "NativeWalletCore.validateAndDeriveAddress(phrase)" in register_method and
            "FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT" in register_method and
            "TurnkeyAllocationImportService.register(jwt, localPhrase)" in register_method and
            'phraseInput.setText("")' in register_method,
            "Only a locally address-matched SafePal allocation phrase may enter the encrypted Turnkey import flow")

    for required in ("BNB Smart Chain Testnet", "Chain ID: 97", "Create new wallet",
                     "Import recovery phrase", "Copy receive address", "QRCodeWriter", "BarcodeFormat.QR_CODE", "FLAG_SECURE",
                     "Wallet password", "Lock wallet now", "Show password", "Forgot password? Restore with recovery phrase", "How FundB Wallet Works & Tokenomics"):
        require(required in wallet, f"Wallet UI missing expected native testnet control: {required}")
    for required in ("showRecoveryPhraseVerification", "SecureRandom()", "Verify your recovery backup",
                     "three randomly selected recovery words", "android.widget.GridLayout",
                     "columnCount = 2", "words[positions[index]]"):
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
            and "tFUNDB · VERIFIED TESTNET BALANCE" in wallet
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
        require(required in history, f"FUNDB testnet activity safeguard missing: {required}")
    for forbidden in ("eth_sendRawTransaction", "eth_sendTransaction", "personal_sign",
                      "wallet_addEthereumChain", "PrivateKey", "Mnemonic", "Appwrite"):
        require(forbidden not in rpc, f"Read-only RPC client must never sign, send or access secrets: {forbidden}")
    require("BscTestnetReadOnlyRpc.getTbnbBalance" in wallet
            and "BscTestnetReadOnlyRpc.getFundbBalance" in wallet
            and "tFUNDB · VERIFIED TESTNET BALANCE" in wallet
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
        require(required in history, f"FUNDB testnet activity safeguard missing: {required}")
    for forbidden in ("eth_sendRawTransaction", "eth_sendTransaction", "personal_sign",
                      "PrivateKey", "Mnemonic", "Appwrite", "signTransaction"):
        require(forbidden not in history, f"Read-only token activity scanner must not sign, send or access secrets: {forbidden}")
    history_tests = history_tests_path.read_text(encoding="utf-8")
    for required in ("parserFindsInboundAndOutboundTransfersAndFormatsEighteenDecimals",
                     "parserRejectsUnconfirmedLogsAndIgnoresOtherContracts",
                     "parserDeduplicatesSameLogReturnedByBothDirectionQueries"):
        require(required in history_tests, f"FUNDB token history regression test missing: {required}")
    for required in ("System.loadLibrary", "Mnemonic.isValid", "HDWallet(128,",
                     "getAddressForCoin(CoinType.ETHEREUM)", "passwordVault.store(bytes, password)",
                     "passwordVault.load(password)", "legacyVault.load()", "legacyVault.delete()",
                     "resetPasswordFromRecoveryPhrase", "addressStore.read()", "addressStore.write(address)",
                     "bytes.fill(0)", "verified.contentEquals(legacy)",
                     "verified.contentEquals(bytes)", "verified.fill(0)"):
        require(required in core, f"Native wallet core missing expected safeguard or operation: {required}")
    migration_verify = core.find("verified.contentEquals(legacy)")
    migration_delete = core.find("legacyVault.delete()", core.find("private fun loadOrMigrate"))
    require(migration_verify >= 0 and migration_delete > migration_verify,
            "Legacy wallet data must not be deleted until the new password vault is decrypted and verified")
    reset_verify = core.find("verified.contentEquals(bytes)")
    reset_delete = core.find("legacyVault.delete()")
    require(reset_verify >= 0 and reset_delete > reset_verify,
            "Password reset must verify the new encrypted wallet before deleting a legacy copy")
    for forbidden in ("Log.d(", "Log.i(", "Log.e(", "SharedPreferences", "addJavascriptInterface",
                      "eth_sendRawTransaction", "https://", "http://"):
        require(forbidden not in core, f"Native wallet core must not log, persist in browser, or access network: {forbidden}")

    password_vault_path = ROOT / "app/src/main/java/com/fundb/mining/PasswordProtectedSeedVault.kt"
    require(password_vault_path.is_file(), "Password-derived wallet vault must exist")
    password_vault = password_vault_path.read_text(encoding="utf-8")
    for required in ("PBKDF2WithHmacSHA256", "PBKDF2_ITERATIONS = 600_000",
                     "AES/GCM/NoPadding", "GCMParameterSpec", "SecureRandom",
                     "AtomicFile", "context.noBackupFilesDir", "updateAAD",
                     "MIN_PASSWORD_CHARS = 12", "fun load(password: CharArray)",
                     "fun store(secret: ByteArray, password: CharArray)"):
        require(required in password_vault, f"Password vault safeguard missing: {required}")
    for forbidden in ("Log.d(", "Log.i(", "Log.e(", "SharedPreferences",
                      "addJavascriptInterface", "https://", "http://"):
        require(forbidden not in password_vault, f"Password vault must not log, use browser storage, or access network: {forbidden}")
    require("WindowManager.LayoutParams.FLAG_SECURE" in wallet,
            "Recovery phrase display must block screenshots")

    biometric_path = ROOT / "app/src/main/java/com/fundb/mining/BiometricSeedVault.kt"
    require(biometric_path.is_file(), "Optional Android Keystore biometric wallet vault must exist")
    biometric = biometric_path.read_text(encoding="utf-8")
    for required in ("AndroidKeyStore", "AES/GCM/NoPadding", "AtomicFile",
                     "setUserAuthenticationRequired(true)",
                     "setUserAuthenticationParameters(0, authenticators)",
                     "AUTH_BIOMETRIC_STRONG", "AUTH_DEVICE_CREDENTIAL",
                     "context.noBackupFilesDir", "updateAAD",
                     "fun prepareEncryption(secret: ByteArray)",
                     "fun prepareDecryption()", "fun complete(pending: Pending, authenticatedCipher: Cipher)",
                     "fun delete()"):
        require(required in biometric, f"Biometric vault safeguard missing: {required}")
    for forbidden in ("SharedPreferences", "Log.d(", "Log.i(", "Log.e(", "https://", "http://"):
        require(forbidden not in biometric, f"Biometric vault must not use browser storage, log or access network: {forbidden}")
    biometric_tests = ROOT / "app/src/androidTest/java/com/fundb/mining/BiometricSeedVaultInstrumentedTest.kt"
    require(biometric_tests.is_file(), "Biometric wallet fallback instrumentation tests must exist")
    biometric_test_source = biometric_tests.read_text(encoding="utf-8")
    for required in ("missingBiometricEnvelopeFailsClosed",
                     "passwordFallbackRemainsReadableWhenBiometricCopyIsDisabled",
                     "deviceCapabilityCheckIsSafeAcrossSupportedAndroidVersions"):
        require(required in biometric_test_source, f"Biometric wallet regression test missing: {required}")
    for required in ("BiometricPrompt", "CryptoObject", "setAllowedAuthenticators",
                     "authenticateBiometricUnlock", "showEnableBiometricUnlock",
                     "NativeWalletCore.completeBiometricUnlock",
                     "NativeWalletCore.completeBiometricEnrollment",
                     "Your password-encrypted wallet remains unchanged"):
        require(required in wallet, f"Native biometric unlock/fallback UI missing: {required}")
    for required in ("fun prepareBiometricEnrollment", "fun completeBiometricEnrollment",
                     "fun prepareBiometricUnlock", "fun completeBiometricUnlock",
                     "fun disableBiometricUnlock", "passwordVault"):
        require(required in core, f"Biometric/password fallback integration missing: {required}")
    require("implementation(\"androidx.biometric:biometric:1.1.0\")" in gradle_path.read_text(encoding="utf-8"),
            "Pinned AndroidX biometric prompt dependency must be present")

    require(wallet_policy_path.is_file(), "Wallet security design must be documented")
    policy = wallet_policy_path.read_text(encoding="utf-8")
    for required in ("Native-only BSC testnet signing foundation", "Android Keystore",
                     "Never transmit it", "independent review by a wallet/cryptography specialist", "Explicitly not implemented"):
        require(required in policy, f"Wallet security policy missing: {required}")

    address_store_path = ROOT / "app/src/main/java/com/fundb/mining/WalletAddressStore.kt"
    require(address_store_path.is_file(), "Public wallet identity metadata store must exist for recovery verification")
    address_store = address_store_path.read_text(encoding="utf-8")
    for required in ("AtomicFile", "context.noBackupFilesDir", "fun read(): String?",
                     "fun write(address: String)", "0x[0-9a-fA-F]{40}", "ADDRESS_BYTES = 42"):
        require(required in address_store, f"Wallet address metadata safeguard missing: {required}")

    test_ad_unit = "ca-app-pub-3940256099942544/5224354917"
    require(test_ad_unit in source and "if (BuildConfig.DEBUG)" in source
            and "FUNDB ADMOB TEST — DEBUG BUILD" in source
            and "if (!BuildConfig.DEBUG) return" in source
            and "Intentionally no points, wallet balance, or mining credit" in source,
            "AdMob test controls must remain debug-only and must not credit rewards")
    ad_unit_ids = set(re.findall(r"ca-app-pub-[0-9]+/[0-9]+", source))
    require(ad_unit_ids == {test_ad_unit}, f"Unexpected Android ad units: {sorted(ad_unit_ids)}")
    app_id_meta = app.find("meta-data[@android:name='com.google.android.gms.ads.APPLICATION_ID']",
                           {"android": "http://schemas.android.com/apk/res/android"})
    require(app_id_meta is not None and re.fullmatch(r"ca-app-pub-[0-9]+~[0-9]+",
            app_id_meta.attrib.get(ANDROID_NS + "value", "")) is not None,
            "Google Mobile Ads application ID must be declared")

    gradle = gradle_path.read_text(encoding="utf-8")
    settings = (ROOT / "settings.gradle.kts").read_text(encoding="utf-8")
    workflow = (ROOT.parent / ".github/workflows/android-build.yml").read_text(encoding="utf-8")
    require("https://maven.pkg.github.com/trustwallet/wallet-core" in settings
            and "TRUST_WALLET_PACKAGES_TOKEN" in settings and "credentials" in settings,
            "Trust Wallet package credentials must remain environment-based")
    require('com.trustwallet:wallet-core:4.11.2' in gradle
            and 'if (!trustWalletPackagesToken.isNullOrBlank())' in gradle,
            "Trust Wallet Core dependency must remain pinned and conditional on package credentials")
    require("secrets.TRUST_WALLET_PACKAGES_TOKEN" in workflow
            and "TRUST_WALLET_PACKAGES_USERNAME: From9292" in workflow,
            "CI must pass Trust Wallet package credentials as environment secrets")
    require("ghp_" not in settings + gradle + workflow, "Never hardcode GitHub package tokens")
    require('implementation("com.google.android.gms:play-services-ads:' in gradle,
            "Google Mobile Ads SDK dependency must be present")
    require('implementation("com.google.zxing:core:3.5.3")' in gradle,
            "Pinned QR encoder dependency must be present for public-address-only receive QR")
    require('implementation("com.google.android.gms:play-services-code-scanner:16.1.0")' in gradle,
            "Google Play QR scanner dependency must be pinned")
    require("com.google.mlkit.vision.DEPENDENCIES" in app.attrib.get("xmlns:android", "") or
            'android:name="com.google.mlkit.vision.DEPENDENCIES"' in manifest_path.read_text(encoding="utf-8"),
            "Google Play QR scanner module must be declared in the manifest")
    for required in ("GmsBarcodeScanning.getClient", "FORMAT_QR_CODE",
                     "plain 0x public BNB Smart Chain address only",
                     "does not verify ownership or initiate a transfer"):
        require(required in wallet, f"Native QR scanner safeguard missing: {required}")
    require(re.search(r"minSdk\s*=\s*24", gradle) is not None,
            "Minimum Android SDK must remain 24")
    require(re.search(r"targetSdk\s*=\s*35", gradle) is not None,
            "Target SDK must remain 35")

    website_path = ROOT.parent / "index.html"
    require(website_path.is_file(), "FundB website entry point must exist")
    website = website_path.read_text(encoding="utf-8")
    require('id="balance">FUNDB 0.00' in website, "Mining dashboard must display the FUNDB amount before the number without a dollar sign")
    require("FundB Points" not in website, "Do not expose a FundB Points label")
    wallet_start = website.find('<section id="wallet"')
    require(wallet_start >= 0, "FundB PWA wallet preview section must remain present")
    wallet_section = website[wallet_start:website.find("</section>", wallet_start)]
    for required in ("Your wallet. Your keys. Your control.",
                     "BNB SMART CHAIN TESTNET",
                     "Live balances are public read-only blockchain data for the linked address on BNB Smart Chain Testnet",
                     "fundbWebTbnbBalance",
                     "fundbWebFundbBalance",
                     "tBNB · Testnet gas",
                     "tFUNDB · Testnet token",
                     "Mining rewards · tFUNDB",
                     "not an on-chain token balance",
                     "Receive",
                     "Send and sign",
                     "Swap, bridge and staking",
                     "Biometric app lock",
                     "Recovery phrase and private key material must remain on your device",
                     "the dedicated FundB sponsor/relayer must pay BNB Smart Chain transaction gas",
                     "users and the project owner must not be charged",
                     "walletMiningLedgerBalance",
                     "fundbWithdrawalPreviewCard",
                     "fundbWebHistoryCard",
                     "fundbWebHistoryList",
                     "fundbWebNativeHistoryCard",
                     "fundbWebNativeHistoryStatus",
                     "fundbWebNativeHistoryList",
                     "fundbWebTotalSupply",
                     "VERIFIED TESTNET CONTRACT TOTAL SUPPLY",
                     "walletMiningStreakDays"):
        require(required in wallet_section, f"Trust-style wallet overview or security disclosure is incomplete: {required}")
    # The wallet preview uses the authenticated Appwrite Guardian Function,
    # not the retired standalone Cloudflare preview URL. Keep the browser call
    # account-scoped and ensure the server preview path performs reads only.
    for required in ("const functionId = 'FundBGuardianStagingAPI'",
                     "await account.get()",
                     "functions.createExecution(functionId",
                     "execute('withdrawalPreview')",
                     "execution.responseStatusCode",
                     "preview.withdrawalExecutionEnabled === true && preview.policyEligible === true",
                     "allocationCheck?.ok === true",
                     "matchedAddresses?.some(address => address.toLowerCase() === ALLOCATION_WALLET)"):
        require(required in website,
                f"Withdrawal eligibility calculator must use the authenticated read-only Guardian preview: {required}")
    withdrawal_api_path = ROOT.parent / "appwrite-function/withdrawal-api.js"
    require(withdrawal_api_path.is_file(), "Authenticated withdrawal API module must exist")
    withdrawal_api = withdrawal_api_path.read_text(encoding="utf-8")
    preview_start = withdrawal_api.find("if (action === 'withdrawalPreview') {")
    preview_end = withdrawal_api.find("\n  if (action === 'withdrawalStatus')", preview_start)
    require(preview_start >= 0 and preview_end > preview_start,
            "Authenticated withdrawal preview handler must remain isolated")
    preview_handler = withdrawal_api[preview_start:preview_end]
    for required in ("requireSchema(", "listRows(", "readOnly: true",
                     "read-only eligibility preview",
                     "separate sponsored-distributor flow is verified"):
        require(required in preview_handler,
                f"Withdrawal preview must remain authenticated and read-only: {required}")
    require("transact(" not in preview_handler and "'POST'" not in preview_handler,
            "Withdrawal preview must never create transactions or mutate Appwrite rows")
    require("No live wallet, deposit address, custody, transfer, swap or withdrawal service is enabled." not in wallet_section,
            "Do not incorrectly describe the native Android testnet receive wallet as unavailable.")

    connector_path = ROOT.parent / "wallet-connectors.mjs"
    require(connector_path.is_file(), "External wallet connector module must exist")
    connectors = connector_path.read_text(encoding="utf-8")
    for required in ("eth_requestAccounts", "wallet_switchEthereumChain", "wallet_addEthereumChain",
                     "eth_getBalance", "eth_call", "eth_getLogs", "eth_getBlockByNumber",
                     "eth_getTransactionReceipt", "refreshNativeHistory", "loadOlderNativeHistory",
                     "fundbRefreshNativeHistory", "REQUIRED_HISTORY_CONFIRMATIONS",
                     "fundbRefreshPublicHistory", "refreshContractSupply", "0x18160ddd", "FUNDB_TESTNET_CONTRACT",
                     "BSC_TESTNET_CHAIN_ID = '0x61'", "fundbExternalWallet", "account.updatePrefs",
                     "isMetaMask", "isTrust", "WalletConnect", "showQrModal: true",
                     "No private key or recovery phrase was accessed"):
        require(required in connectors, f"External wallet connection safeguard missing: {required}")
    for required in ("verifiedUser = await account.get()", "verifiedLink.address.toLowerCase() !== normalized",
                     "Number(verifiedLink.chainId) !== 97",
                     "verifiedLink.network !== 'BNB Smart Chain Testnet'",
                     "paintLinked(verifiedLink, verifiedUser.prefs?.fundbNativeWallet)"):
        require(required in connectors, f"Website wallet link must be read back and verified before display: {required}")
    for required in ("const verifiedUser = await account.get()",
                     "hasOwnProperty.call(verifiedUser.prefs || {}, 'fundbExternalWallet')",
                     "paintLinked(null, verifiedUser.prefs?.fundbNativeWallet)"):
        require(required in connectors, f"Website wallet unlink must be read back and verified before display: {required}")
    for forbidden in ("eth_sendTransaction", "eth_sign", "personal_sign", "eth_signTypedData",
                      "privateKey", "mnemonic", "seedPhrase"):
        require(forbidden not in connectors, f"External wallet linking must not request signing or secrets: {forbidden}")

    sync_path = ROOT / "app/src/main/java/com/fundb/mining/AppwriteWalletLinkSync.kt"
    require(sync_path.is_file(), "Native Appwrite public-wallet synchronization must exist")
    sync_source = sync_path.read_text(encoding="utf-8")
    for required in ("CookieManager.getInstance().getCookie", "a_session_$PROJECT_ID",
                     "/account/prefs", "X-Appwrite-Project", 'requestMethod = if (update == null) "GET" else "PATCH"',
                     "fundbNativeWallet", "fundbExternalWallet", "BNB Smart Chain Testnet",
                     "MAX_RESPONSE_BYTES = 64 * 1024"):
        require(required in sync_source, f"Native Appwrite wallet sync safeguard missing: {required}")
    require("X-Appwrite-JWT" in sync_source and "jwt: String? = null" in sync_source,
            "Native wallet sync must support a short-lived Appwrite user JWT")
    require("verifiedPrefs = requestPrefs(context, null, jwt)" in sync_source and
            'verifiedAddress.equals(address.lowercase(), ignoreCase = true)' in sync_source,
            "Native wallet linking must read back and verify the persisted Appwrite public address")
    require('value?.optInt("chainId", -1) != 97' in sync_source,
            "Native wallet sync must reject saved addresses not explicitly linked to BNB Smart Chain Testnet")
    require("account.createJWT()" in connectors and "window.__fundbWalletLinkJwt" in connectors,
            "PWA must mint a short-lived JWT only for the native wallet handoff")
    require("AppwriteWalletJwtHandoff.store(jwt)" in source and "AppwriteWalletJwtHandoff.consume()" in wallet
            and "JSONTokener" in source and "window.__fundbWalletLinkJwt=null" in source
            and "private var pending: String? = null" in source,
            "Android host must transfer the ephemeral JWT through one-use process memory, not an Intent or JavaScript bridge")
    require("addJavascriptInterface" not in source,
            "Do not expose a JavaScript-to-native bridge for wallet synchronization")
    for forbidden in ("Log.d(", "Log.i(", "Log.e(", "privateKey", "mnemonic", "seedPhrase"):
        require(forbidden not in sync_source, f"Appwrite wallet sync must not log or transmit wallet secrets: {forbidden}")
    for required in ("addCloudWalletLinkCard(savedAddress)", "AppwriteWalletLinkSync.linkNativeAddress",
                     "AppwriteWalletLinkSync.readLinks", "Link this native wallet to FundB account"):
        require(required in wallet, f"Native wallet sync UI missing: {required}")
    for required in ('id="fundbConnectMetaMask"', 'id="fundbConnectTrustWallet"',
                     'id="fundbConnectWalletConnect"', 'id="fundbWalletConnectProjectId"',
                     'id="fundbExternalWalletStatus"', 'id="fundbDisconnectExternalWallet"',
                     "wallet-connectors.mjs"):
        require(required in website, f"Wallet connector UI integration missing: {required}")


    require("FLAG_SECURE" in wallet and "window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE" in wallet,
            "Native wallet screenshot and non-secure-display protection must remain enabled")
    require("exportSafeSupportDiagnostics()" in wallet and
            'ActivityResultContracts.CreateDocument("text/plain")' in wallet and
            "fundb-wallet-safe-diagnostics.txt" in wallet,
            "Wallet must provide a user-initiated safe support diagnostics export")
    diagnostics_start = wallet.find("private fun exportSafeSupportDiagnostics()")
    diagnostics_end = wallet.find("private fun showWalletProfileSelector()", diagnostics_start)
    diagnostics = wallet[diagnostics_start:diagnostics_end]
    require(diagnostics_start >= 0 and diagnostics_end > diagnostics_start,
            "Safe support diagnostics export implementation must exist")
    for forbidden in ("recoveryPhrase", "privateKey", "seedPhrase", "mnemonic",
                      "currentFundbBalance", "currentTbnbBalance", "transactionHash",
                      "FundBWalletRoles.", "encryptedBundle", "importBundle"):
        require(forbidden not in diagnostics,
                f"Safe diagnostics must not export sensitive wallet material or balances: {forbidden}")

    print("FundB Android static safety checks: PASS")
    print("Scope: manifest, WebView isolation, Android Keystore vault, native testnet wallet onboarding, PWA preview disclosure, test ads")
    print("Note: static checks do not replace emulator/device tests or an independent security review.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AssertionError, OSError, ET.ParseError) as error:
        print(f"FundB Android static safety checks: FAIL: {error}", file=sys.stderr)
        raise SystemExit(1)
