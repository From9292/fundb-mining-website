package com.fundb.mining

import android.app.AlertDialog
import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import android.graphics.Color
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.InputFilter
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ImageView
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import java.math.BigInteger
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import androidx.activity.result.contract.ActivityResultContracts
import android.net.Uri


/** Native, self-custody wallet onboarding and BSC testnet receive-address screen. */
class WalletActivity : FragmentActivity() {
    private val screenBackground = Color.rgb(11, 13, 18)
    private val panel = Color.rgb(20, 24, 33)
    private val gold = Color.rgb(245, 184, 46)
    private val muted = Color.rgb(142, 152, 168)
    private val white = Color.rgb(255, 255, 255)
    private lateinit var content: LinearLayout
    private lateinit var walletScroll: ScrollView
    private var unlockedAddress: String? = null
    private var passwordGateShown = false
    private var appwriteWalletJwt: String? = null
    private val rpcExecutor = Executors.newSingleThreadExecutor()
    private val heroImageExecutor = Executors.newSingleThreadExecutor()
    private val walletCryptoExecutor = Executors.newSingleThreadExecutor()
    private val sponsoredSendInFlight = AtomicBoolean(false)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val inactivityLock = Runnable {
        if (!isFinishing && !isDestroyed && unlockedAddress != null) {
            unlockedAddress = null
            passwordGateShown = false
            render()
            Toast.makeText(this, "Wallet locked after inactivity.", Toast.LENGTH_SHORT).show()
        }
    }
    private val walletUiPrefs by lazy { getSharedPreferences("fundb_wallet_ui_preferences_v1", MODE_PRIVATE) }
    private var pendingEncryptedBackup: ByteArray? = null
    private val exportBackupLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument()
    ) { uri ->
        val bytes = pendingEncryptedBackup
        pendingEncryptedBackup = null
        if (uri == null || bytes == null) {
            bytes?.fill(0)
            return@registerForActivityResult
        }
        runCatching {
            contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes) }
                ?: throw java.io.IOException("Could not open the selected backup destination")
        }.onSuccess {
            Toast.makeText(this, "Encrypted wallet backup saved. Keep the file private and remember its wallet password.", Toast.LENGTH_LONG).show()
        }.onFailure {
            Toast.makeText(this, "Backup could not be saved. Your original wallet remains unchanged.", Toast.LENGTH_LONG).show()
        }
        bytes.fill(0)
    }
    private val importBackupLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) promptEncryptedBackupPassword(uri)
    }

    private var pendingSafeDiagnosticReport: String? = null
    private val exportSafeDiagnosticsLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("text/plain")
    ) { uri ->
        val report = pendingSafeDiagnosticReport
        pendingSafeDiagnosticReport = null
        if (uri == null || report == null) return@registerForActivityResult
        runCatching {
            contentResolver.openOutputStream(uri, "wt")?.bufferedWriter(Charsets.UTF_8)?.use {
                it.write(report)
            } ?: throw java.io.IOException("Could not open the selected diagnostics destination")
        }.onSuccess {
            Toast.makeText(this, "Safe wallet diagnostics exported. Review the file before sharing it.", Toast.LENGTH_LONG).show()
        }.onFailure {
            Toast.makeText(this, "Diagnostics could not be exported. Your wallet remains unchanged.", Toast.LENGTH_LONG).show()
        }
    }
    private var balancesHidden = false
    private var hiddenAssets: Set<String> = emptySet()
    private var currentTbnbBalance = "Not checked"
    private var currentFundbBalance = "Not checked"
    private var heroOnchainBalanceView: TextView? = null
    private var heroTbnbBalanceView: TextView? = null
    private var heroBalanceVerificationView: TextView? = null
    private var turnkeyAllocationStatusView: TextView? = null
    private var turnkeyVerificationStarted = false
    private var turnkeyAuthProxyStatusView: TextView? = null
    private var turnkeyAuthProxyVerificationStarted = false
    private var fundbBalanceStale = false
    private var tbnbBalanceStale = false

    // Read-only FUNDB history pagination state; contains no secret wallet material.
    private var historyAddress: String? = null
    private var historyNextOlderEndBlock: BigInteger? = null
    private val historyTransfers = linkedMapOf<String, FundbTransfer>()
    private var historyStorageHealthy = true
    private var historySnapshotRestored = false
    // Native tBNB activity is public read-only chain data, separate from FUNDB logs.
    private var tbnbHistoryNextOlderEndBlock: BigInteger? = null
    private val tbnbHistoryTransfers = linkedMapOf<String, TbnbTransfer>()
    private var tbnbHistoryAddress: String? = null
    private var tbnbHistoryStorageHealthy = true
    private var tbnbHistorySnapshotRestored = false

    override fun onCreate(savedInstanceState: Bundle?) {
        // This screen uses light text on an obsidian surface; use a dark native
        // dialog theme too so recovery words and restore input remain readable.
        setTheme(android.R.style.Theme_Material_NoActionBar)
        super.onCreate(savedInstanceState)
        appwriteWalletJwt = AppwriteWalletJwtHandoff.consume()
        balancesHidden = walletUiPrefs.getBoolean("hide_balances", false)
        hiddenAssets = walletUiPrefs.getStringSet("hidden_assets", emptySet())?.toSet() ?: emptySet()
        window.statusBarColor = screenBackground
        window.navigationBarColor = screenBackground
        window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)

        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(24))
            setBackgroundColor(screenBackground)
        }
        walletScroll = ScrollView(this).apply {
            addView(content)
            isFillViewport = true
            isSmoothScrollingEnabled = true
        }
        setContentView(walletScroll)
        render()
    }

    private fun render() {
        content.removeAllViews()
        content.gravity = Gravity.TOP or Gravity.START
        refreshInactivityLock()
        val existingWalletState = runCatching { NativeWalletCore.hasWallet(this) }

        // Enforce the native security boundary before rendering ANY wallet dashboard,
        // navigation, balance, token, address, history, or wallet-control content.
        // A locked or unreadable wallet gets a dedicated full-screen gate only.
        if (existingWalletState.isFailure) {
            content.addView(makeText("FUNDB", 13f, gold, true))
            content.addView(makeText("Wallet storage needs attention", 24f, white, true, 18))
            content.addView(makeText(
                "FundB cannot safely inspect the wallet stored on this device. No replacement wallet will be created. Do not uninstall the app, clear its storage, or reset this device.",
                14f, muted, false, 18
            ))
            content.addView(makeButton("Return to FundB Mining") { finish() }, buttonParams(20))
            return
        }
        if (!existingWalletState.getOrThrow() && unlockedAddress == null) {
            content.gravity = Gravity.CENTER_HORIZONTAL
            content.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_launcher_foreground)
                contentDescription = "FundB Shield and Key emblem"
                scaleType = ImageView.ScaleType.FIT_CENTER
                setPadding(dp(10), dp(10), dp(10), dp(10))
                background = android.graphics.drawable.GradientDrawable().apply {
                    shape = android.graphics.drawable.GradientDrawable.OVAL
                    setColor(panel)
                    setStroke(dp(2), gold)
                }
            }, LinearLayout.LayoutParams(dp(76), dp(76)).apply { bottomMargin = dp(18) })
            content.addView(makeText("FUNDB  /  SECURE WALLET", 12f, gold, true))
            content.addView(makeText("Private and secure", 28f, white, true, 14))
            content.addView(makeText(
                "Your recovery phrase stays encrypted on this device.",
                15f, muted, false, 24
            ))
            content.addView(makeButton("Create a new wallet") { createWallet() }, buttonParams(10))
            content.addView(makeButton("I already have a wallet") { importWallet() }, buttonParams(10))
            return
        }
        if (existingWalletState.getOrThrow() && unlockedAddress == null) {
            content.addView(makeText("FUNDB", 13f, gold, true))
            content.addView(makeText("Unlock FundB Wallet", 26f, white, true, 12))
            content.addView(makeText(
                "Authenticate to reveal your wallet address, balances, assets and transaction history.",
                14f, muted, false, 16
            ))
            if (!passwordGateShown) {
                passwordGateShown = true
                showWalletPasswordGate()
            }
            content.addView(makeButton("Return to FundB Mining") { finish() }, buttonParams(20))
            return
        }

        // The branded dashboard hero below is the single wallet title/intro.
        addDashboardHero()
        addDashboardNavigation()
        addWalletQuickActions()
        addWalletAssetShortcuts()
        // Keep implementation/diagnostic coverage details out of the customer wallet surface.
        val network = makeCard()
        addBrandedSectionHeading(network, "NETWORK", "◎")
        network.addView(makeText("BNB Smart Chain Testnet", 18f, white, true, 8))
        network.addView(makeText("FUNDB testnet token · no market price or cash value", 13f, muted, false, 6))
        addCard(content, network, 20)

        val walletRoles = makeCard()
        addBrandedSectionHeading(walletRoles, "FUNDB WALLET ROLES", "⇄")
        walletRoles.addView(makeText("Rabby · TOTAL FUNDB SUPPLY", 13f, gold, true, 5))
        walletRoles.addView(makeText(FundBWalletRoles.RABBY_TOTAL_SUPPLY, 12f, white, false, 10))
        walletRoles.addView(makeText("Rabby is the total-supply source wallet. It is not the community payout signer.", 12f, muted, false, 10))
        walletRoles.addView(makeText("SafePal · COMMUNITY ALLOCATION PAYOUT", 13f, gold, true, 5))
        walletRoles.addView(makeText(FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT, 12f, white, false, 10))
        walletRoles.addView(makeText("This is the only wallet eligible to become the FundB payout signer after Turnkey registration and verification.", 12f, muted, false, 10))
        walletRoles.addView(makeText("SafePal · SPONSORED GAS ONLY", 13f, gold, true, 5))
        walletRoles.addView(makeText(FundBWalletRoles.SAFEPAL_SPONSOR_GAS, 12f, white, false, 6))
        walletRoles.addView(makeText("Separate gas-sponsorship funding only; never treated as the FUNDB allocation payout wallet.", 12f, muted, false, 4))
        walletRoles.addView(makeText(
            "Turnkey registration imports only the SafePal allocation key. The recovery phrase is checked against the SafePal address locally and encrypted on this device before any network request. No tokens move and payouts remain disabled.",
            12f, muted, false, 10
        ))
        walletRoles.addView(makeButton("Register SafePal allocation with Turnkey") {
            registerSafePalAllocationWithTurnkey()
        }, buttonParams(8))
        addCard(content, walletRoles, 14)


        // Distinguish an empty wallet from a decryption/Keystore failure. Never
        // offer a fresh wallet over unreadable existing wallet data.
        val walletExists = existingWalletState
        if (walletExists.isFailure) {
            val recoveryWarning = makeCard()
            addBrandedSectionHeading(recoveryWarning, "WALLET STORAGE NEEDS ATTENTION", "⚠")
            recoveryWarning.addView(makeText(
                "FundB could not safely inspect the wallet stored on this device. No create, import or reset action is offered. Do not uninstall the app, clear its storage or reset this device.",
                13f, muted, false, 8
            ))
            addCard(content, recoveryWarning, 14)
        } else if (walletExists.getOrThrow() && unlockedAddress == null) {
            if (!passwordGateShown) {
                passwordGateShown = true
                showWalletPasswordGate()
            }
        content.addView(makeButton("Return to FundB Mining") { finish() }, buttonParams(20))
            return
        }
        val savedAddress = unlockedAddress
        if (walletExists.isFailure) {
            // Fail closed; the diagnostic card above remains visible.
        } else if (savedAddress != null) {
            addSponsoredSendHistoryCard(savedAddress)

            val balanceCard = makeCard()
            addBrandedSectionHeading(balanceCard, "READ-ONLY TESTNET BALANCE", "◉")
            balanceCard.addView(makeText("Native BNB testnet funds", 16f, white, true, 8))
            val balanceValue = makeText("Not checked", 23f, white, true, 8)
            val balanceStatus = makeText(
                "Checking the BNB Smart Chain Testnet (chain ID 97) only. This is testnet tBNB, not real BNB or cash.",
                12f, muted, false, 6
            )
            balanceCard.addView(balanceValue)
            balanceCard.addView(balanceStatus)
            val refreshBalance = makeButton("Refresh testnet balance") {}
            refreshBalance.setOnClickListener {
                refreshTbnbBalance(savedAddress, balanceValue, balanceStatus, refreshBalance)
            }
            balanceCard.addView(refreshBalance, buttonParams())
            addCard(content, balanceCard, 14)
            refreshTbnbBalance(savedAddress, balanceValue, balanceStatus, refreshBalance)

            val historyCard = makeCard()
            addBrandedSectionHeading(historyCard, "TRANSACTION HISTORY", "↻")
            historyCard.addView(makeText(
                "One activity view for native tBNB and tFUNDB testnet transfers. Filter by asset without changing or deleting saved history.",
                12f, muted, false, 6
            ))
            val historyFilters = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val allFilter = makeButton("All assets") {}
            val tbnbFilter = makeButton("tBNB") {}
            val fundbFilter = makeButton("tFUNDB") {}
            historyFilters.addView(allFilter, LinearLayout.LayoutParams(0, dp(44), 1f).apply { rightMargin = dp(4) })
            historyFilters.addView(tbnbFilter, LinearLayout.LayoutParams(0, dp(44), 1f).apply { leftMargin = dp(2); rightMargin = dp(2) })
            historyFilters.addView(fundbFilter, LinearLayout.LayoutParams(0, dp(44), 1f).apply { leftMargin = dp(4) })
            historyCard.addView(historyFilters, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })

            val tbnbSection = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addBrandedSectionHeading(this, "NATIVE tBNB ACTIVITY", "B")
                addView(makeText("Confirmed and failed BNB Smart Chain Testnet gas transfers", 13f, white, true, 5))
            }
            val nativeActivityStatus = makeText(
                "Checking recent native tBNB transactions on BNB Smart Chain Testnet…",
                12f, muted, false, 6
            )
            val nativeActivityList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            tbnbSection.addView(nativeActivityStatus)
            tbnbSection.addView(nativeActivityList)
            val refreshNativeActivity = makeButton("Refresh tBNB history") {}
            val loadOlderNativeActivity = makeButton("Load older tBNB activity") {}
            refreshNativeActivity.setOnClickListener {
                refreshTbnbHistory(savedAddress, nativeActivityStatus, nativeActivityList, loadOlderNativeActivity, refreshNativeActivity)
            }
            loadOlderNativeActivity.setOnClickListener {
                loadOlderTbnbHistory(savedAddress, nativeActivityStatus, nativeActivityList, loadOlderNativeActivity)
            }
            tbnbSection.addView(refreshNativeActivity, buttonParams(8))
            tbnbSection.addView(loadOlderNativeActivity, buttonParams(6))
            tbnbSection.addView(makeText(
                "Bounded 32-block scans with receipt checks and 12 confirmations. This is not a complete lifetime index.",
                11f, muted, false, 7
            ))
            historyCard.addView(tbnbSection)

            val fundbSection = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addBrandedSectionHeading(this, "tFUNDB TOKEN ACTIVITY", "F")
                addView(makeText("Confirmed FundB testnet token transfers", 13f, white, true, 5))
            }
            val activityStatus = makeText(
                "Checking recent FUNDB token transfers on BNB Smart Chain Testnet…",
                12f, muted, false, 6
            )
            val activityList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            fundbSection.addView(activityStatus)
            fundbSection.addView(activityList)
            val refreshActivity = makeButton("Refresh tFUNDB history") {}
            val loadOlderActivity = makeButton("Load older tFUNDB activity") {}
            refreshActivity.setOnClickListener {
                refreshFundbTransfers(savedAddress, activityStatus, activityList, loadOlderActivity)
            }
            loadOlderActivity.setOnClickListener {
                loadOlderFundbTransfers(savedAddress, activityStatus, activityList, loadOlderActivity)
            }
            fundbSection.addView(refreshActivity, buttonParams(8))
            fundbSection.addView(loadOlderActivity, buttonParams(6))
            fundbSection.addView(makeText(
                "Confirmed transfers load in 2,000-block pages with 12 confirmations. Use Load older to continue; full lifetime indexing is not claimed.",
                11f, muted, false, 7
            ))
            historyCard.addView(fundbSection)

            val applyHistoryFilter: (String) -> Unit = { filter ->
                val showTbnb = filter == "all" || filter == "tbnb"
                val showFundb = filter == "all" || filter == "fundb"
                tbnbSection.visibility = if (showTbnb) View.VISIBLE else View.GONE
                fundbSection.visibility = if (showFundb) View.VISIBLE else View.GONE
                listOf(allFilter to "all", tbnbFilter to "tbnb", fundbFilter to "fundb").forEach { (button, key) ->
                    button.setBackgroundColor(if (filter == key) gold else panel)
                    button.setTextColor(if (filter == key) Color.BLACK else white)
                    button.contentDescription = if (filter == key) "${button.text}, selected filter" else "${button.text}, filter"
                }
            }
            allFilter.setOnClickListener { applyHistoryFilter("all") }
            tbnbFilter.setOnClickListener { applyHistoryFilter("tbnb") }
            fundbFilter.setOnClickListener { applyHistoryFilter("fundb") }
            applyHistoryFilter("all")
            addCard(content, historyCard, 14)
            val fundbCard = makeCard()
            addBrandedSectionHeading(fundbCard, "READ-ONLY FUNDB TOKEN BALANCE", "F")
            fundbCard.addView(makeText("Your FUNDB testnet tokens", 16f, white, true, 8))
            fundbCard.addView(makeText("FUNDB TOKEN CONTRACT · BSC TESTNET", 11f, gold, true, 10))
            fundbCard.addView(makeText(FundbEconomics.TOKEN_CONTRACT, 12f, white, false, 6).apply {
                setTextIsSelectable(true)
            })
            fundbCard.addView(makeButton("Copy FUNDB token contract address") {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                clipboard.setPrimaryClip(android.content.ClipData.newPlainText(
                    "FundB BSC Testnet token contract", FundbEconomics.TOKEN_CONTRACT
                ))
                Toast.makeText(this, "FUNDB token contract copied", Toast.LENGTH_SHORT).show()
            }, buttonParams(4))
            val fundbValue = makeText("Not checked", 23f, white, true, 8)
            val fundbStatus = makeText(
                "Selected FundB contract · BNB Smart Chain Testnet · 18 decimals. Testnet token only; no cash value.",
                12f, muted, false, 6
            )
            fundbCard.addView(fundbValue)
            fundbCard.addView(fundbStatus)
            val supplyValue = makeText("Verified testnet contract supply: Not checked", 13f, white, true, 10)
            val supplyStatus = makeText(
                "Reads totalSupply() from the configured BSC Testnet contract only. This is not mainnet supply or proof of community allocation.",
                12f, muted, false, 6
            )
            fundbCard.addView(supplyValue)
            fundbCard.addView(supplyStatus)
            val refreshFundb = makeButton("Refresh FUNDB token balance") {}
            refreshFundb.setOnClickListener {
                refreshFundbBalance(savedAddress, fundbValue, fundbStatus, refreshFundb)
                refreshFundbSupply(supplyValue, supplyStatus)
            }
            fundbCard.addView(refreshFundb, buttonParams())
            addCard(content, fundbCard, 14)
            refreshFundbBalance(savedAddress, fundbValue, fundbStatus, refreshFundb)
            refreshFundbSupply(supplyValue, supplyStatus)

            refreshTbnbHistory(savedAddress, nativeActivityStatus, nativeActivityList, loadOlderNativeActivity, refreshNativeActivity)
            refreshFundbTransfers(savedAddress, activityStatus, activityList, loadOlderActivity)
            addCard(content, makeCard().apply {
                addBrandedSectionHeading(this, "WALLET SECURITY", "♙")
                addView(makeText(
                    "Your recovery phrase is encrypted locally with PBKDF2-HMAC-SHA256 and AES-256-GCM. Your password is never stored or sent to FundB. The password remains your recovery fallback.",
                    13f, muted, false, 8
                ))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                    BiometricSeedVault(this@WalletActivity).isAvailable(this@WalletActivity)) {
                    if (NativeWalletCore.hasBiometricUnlock(this@WalletActivity)) {
                        addView(makeText("Biometric / device screen-lock unlock is enabled on this device.", 12f, muted, false, 8))
                        addView(makeButton("Disable biometric unlock") {
                            AlertDialog.Builder(this@WalletActivity)
                                .setTitle("Disable biometric unlock?")
                                .setMessage("This removes only the optional biometric-encrypted copy. Your password-encrypted wallet and recovery phrase remain unchanged.")
                                .setNegativeButton("Cancel", null)
                                .setPositiveButton("Disable") { _, _ ->
                                    runCatching { NativeWalletCore.disableBiometricUnlock(this@WalletActivity) }
                                        .onSuccess { Toast.makeText(this@WalletActivity, "Biometric unlock disabled. Password access remains available.", Toast.LENGTH_LONG).show(); render() }
                                        .onFailure { Toast.makeText(this@WalletActivity, "Could not disable biometric unlock. Your password wallet is unchanged.", Toast.LENGTH_LONG).show() }
                                }.show()
                        }, buttonParams(8))
                    } else {
                        addView(makeText("Optional Android 11+ biometric or device PIN unlock. Your existing wallet password remains available as fallback.", 12f, muted, false, 8))
                        addView(makeButton("Enable biometric / device PIN unlock") {
                            showEnableBiometricUnlock()
                        }, buttonParams(8))
                    }
                } else {
                    addView(makeText("Biometric unlock is unavailable on this Android version or no supported device authentication is enrolled. Use your FundB wallet password.", 12f, muted, false, 8))
                }
            }, 14)
            addCard(content, makeCard().apply {
                addBrandedSectionHeading(this, "WALLET BACKUP & DEVICE TRANSFER", "⇄")
                addView(makeText(
                    "Move this wallet to another FundB app installation without exposing your recovery phrase. The backup contains password-encrypted wallet data only; the original app and wallet remain untouched.",
                    12f, muted, false, 8
                ))
                addView(makeButton("Export encrypted wallet backup") {
                    showExportEncryptedBackupPassword()
                }, buttonParams(8))
            }, 14)
            addCloudWalletLinkCard(savedAddress)
            content.addView(makeButton("Lock wallet now") {
                unlockedAddress = null
                passwordGateShown = false
                render()
            }, buttonParams(16))
        } else {
            val status = makeCard()
            addBrandedSectionHeading(status, "WALLET STATUS", "◉")
            status.addView(makeText("No wallet is saved on this device", 17f, white, true, 8))
            status.addView(makeText(
                "Create a new wallet or restore one using your own recovery phrase. The phrase is handled only in this native Android screen and encrypted before it is stored.",
                13f, muted, false, 8
            ))
            addCard(content, status, 14)
            addCard(content, makeCard().apply {
                addBrandedSectionHeading(this, "CREATE A WALLET", "+")
                addView(makeText("Generate a new 12-word recovery phrase and save it offline before continuing.", 13f, muted, false, 8))
                addView(makeButton("Create new wallet") { createWallet() }, buttonParams())
            }, 14)
            addCard(content, makeCard().apply {
                addBrandedSectionHeading(this, "TRANSFER AN EXISTING WALLET", "⇄")
                addView(makeText("Import a FundB encrypted backup created by another installation. Your original wallet stays in the old app. You must enter the same wallet password used when the backup was exported.", 12f, muted, false, 8))
                addView(makeButton("Import encrypted wallet backup") {
                    importBackupLauncher.launch(arrayOf("application/octet-stream", "application/octet-stream", "*/*"))
                }, buttonParams())
            }, 14)
            addCard(content, makeCard().apply {
                addBrandedSectionHeading(this, "RESTORE A WALLET", "↺")
                addView(makeText("Restore an existing BIP-39 recovery phrase on this device.", 13f, muted, false, 8))
                addView(makeButton("Import recovery phrase") { importWallet() }, buttonParams())
            }, 14)
        }

        // Keep programme information available after unlock as well as on the password gate.
        val programmeUnlocked = makeCard()
        programmeUnlocked.addView(makeText("PROPOSED TOKENOMICS & DISTRIBUTION", 11f, gold, true))
        programmeUnlocked.addView(makeText("Proposed total supply cap: 10,000,000,000 FUNDB", 14f, white, true, 8))
        programmeUnlocked.addView(makeText("Proposed community mining allocation: 35%–40% (3.5B–4B FUNDB). Remaining ecosystem allocation: 60%–65%. These are planning parameters, not proof of deployed supply or guaranteed allocation.", 13f, muted, false, 6))
        programmeUnlocked.addView(makeText("Base mining reward: 3.000000 tFUNDB per completed 24-hour session. Seven-day base yield: 21.000000 tFUNDB. Weekly withdrawal range: 21.000000–105.000000 tFUNDB, subject to backend eligibility. Cooldown: 168 hours between confirmed withdrawals.", 13f, muted, false, 6))
        programmeUnlocked.addView(makeText("The verified testnet contract totalSupply() is displayed separately from the proposed 10-billion FUNDB supply cap. Community allocation, remaining allocation and outstanding reward reconciliation are not yet connected to a verified backend supply ledger. This panel cannot authorize distributions or change balances.", 13f, muted, false, 6))
        programmeUnlocked.addView(makeText("MAINNET MIGRATION & SNAPSHOT PREPARATION · TARGET DECEMBER 2028", 11f, gold, true, 8))
        programmeUnlocked.addView(makeText("FundB is preparing a transparent historical activity and eligibility review for its planned mainnet transition. Verified mining activity, account integrity and supported wallet records may be considered under the final published migration policy. Testnet tFUNDB has no current monetary value, and mainnet conversion is not guaranteed.", 13f, muted, false, 6))
        // Tokenomics planning is kept out of the main wallet surface.

        // Technical limitations and programme disclosures live in the dedicated education panel.

        content.addView(makeButton("Return to FundB Mining") { finish() }, buttonParams(20))
    }

 
    /** Official FundB logo and a section-specific glyph are visually bonded in every major section title. */
    private fun addBrandedSectionHeading(container: LinearLayout, title: String, glyph: String) {
        val heading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(2), 0, dp(10))
            contentDescription = title
        }
        val emblem = FrameLayout(this).apply {
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = dp(12).toFloat()
                setColor(Color.rgb(16, 28, 27))
                setStroke(dp(1), Color.rgb(157, 126, 61))
            }
            elevation = dp(2).toFloat()
        }
        val logo = ImageView(this).apply {
            setImageResource(R.drawable.fundb_brand_logo)
            contentDescription = "Official FundB logo"
            scaleType = ImageView.ScaleType.FIT_CENTER
            setPadding(dp(5), dp(5), dp(5), dp(5))
        }
        emblem.addView(logo, FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER))
        val sectionGlyph = TextView(this).apply {
            text = glyph
            textSize = 9f
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setTextColor(Color.BLACK)
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor(gold)
                setStroke(dp(1), Color.rgb(11, 13, 18))
            }
            contentDescription = "$title section icon"
        }
        emblem.addView(sectionGlyph, FrameLayout.LayoutParams(dp(17), dp(17), Gravity.BOTTOM or Gravity.END))
        heading.addView(emblem, LinearLayout.LayoutParams(dp(42), dp(42)).apply { rightMargin = dp(11) })
        heading.addView(makeText(title, 12f, gold, true), LinearLayout.LayoutParams(0, -2, 1f))
        container.addView(heading, LinearLayout.LayoutParams(-1, -2))
    }

    /** Compact authenticated mining balance at the top of the wallet dashboard. */
    private fun addMiningRewardsDisplay(container: LinearLayout) {
        val section = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(Color.rgb(12, 20, 18))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.rgb(157, 126, 61))
            }
            isClickable = true
            isFocusable = true
            contentDescription = "Refresh authenticated FundB mining balance"
        }
        section.addView(makeText("MINING BALANCE", 10f, gold, true, 5))
        val balanceView = makeText(
            if (balancesHidden) "••••••" else "— FUNDB",
            25f, white, true, 2
        )
        val dollarView = makeText(
            if (balancesHidden) "••••••" else "$—",
            18f, Color.rgb(16, 185, 129), true, 0
        )
        section.addView(balanceView)
        section.addView(dollarView)
        section.setOnClickListener {
            refreshMiningRewardsDisplay(balanceView, dollarView, section)
        }
        container.addView(section, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = dp(13)
            bottomMargin = dp(3)
        })
        refreshMiningRewardsDisplay(balanceView, dollarView, section)
    }

    private fun refreshMiningRewardsDisplay(
        balanceView: TextView,
        dollarView: TextView,
        refreshSurface: View
    ) {
        val jwt = appwriteWalletJwt
        if (jwt.isNullOrBlank()) {
            balanceView.text = if (balancesHidden) "••••••" else "— FUNDB"
            dollarView.text = if (balancesHidden) "••••••" else "$—"
            return
        }
        if (!balancesHidden) {
            balanceView.text = "Checking…"
            dollarView.text = "$—"
        }
        refreshSurface.isEnabled = false
        rpcExecutor.execute {
            val result = runCatching { FundbMiningLedgerService.read(jwt) }
            mainHandler.post {
                if (isFinishing || isDestroyed || !balanceView.isAttachedToWindow) return@post
                result.onSuccess { snapshot ->
                    val amount = snapshot.balance.toBigDecimal()
                    val targetUsd = amount.multiply(java.math.BigDecimal("0.60"))
                        .setScale(2, java.math.RoundingMode.HALF_UP)
                    balanceView.text = if (balancesHidden) "••••••"
                        else "${amount.setScale(6, java.math.RoundingMode.DOWN).toPlainString()} FUNDB"
                    dollarView.text = if (balancesHidden) "••••••"
                        else "$" + targetUsd.toPlainString()
                    balanceView.contentDescription = "Authenticated off-chain mining balance"
                    dollarView.contentDescription = "Mining balance converted at the configured display rate"
                }.onFailure {
                    balanceView.text = if (balancesHidden) "••••••" else "— FUNDB"
                    dollarView.text = if (balancesHidden) "••••••" else "$—"
                }
                refreshSurface.isEnabled = true
            }
        }
    }

    private fun refreshMiningRewards(
        balanceView: TextView,
        sessionView: TextView,
        streakView: TextView,
        statusView: TextView,
        retryButton: Button
    ) {
        val jwt = appwriteWalletJwt
        if (jwt.isNullOrBlank()) {
            balanceView.text = "Unavailable — no authenticated FundB session"
            sessionView.text = "Mining session: not verified"
            streakView.text = "Consecutive mining days: not verified"
            statusView.text = "Return to Mine, sign in to FundB, then reopen Wallet. No ledger data has been assumed."
            retryButton.isEnabled = false
            return
        }
        retryButton.isEnabled = false
        statusView.text = "Checking the authenticated FundB mining ledger…"
        rpcExecutor.execute {
            val result = runCatching { FundbMiningLedgerService.read(jwt) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                result.onSuccess { snapshot ->
                    balanceView.text = "${snapshot.balance} tFUNDB"
                    sessionView.text = "Mining session: ${snapshot.sessionSummary}"
                    streakView.text = "Consecutive mining days: ${snapshot.consecutiveDays}"
                    statusView.text = if (snapshot.sessionVerified) {
                        "Verified from your authenticated FundB mining ledger · off-chain only."
                    } else {
                        "Ledger balance verified from your authenticated account. Session status needs review; no mining records or rewards were changed."
                    }
                }.onFailure { error ->
                    balanceView.text = "Unavailable — ledger not verified"
                    sessionView.text = "Mining session: not verified"
                    streakView.text = "Consecutive mining days: not verified"
                    statusView.text = (error.message ?: "FundB could not verify the mining ledger.") +
                        " No wallet balance or mining record was changed."
                }
                retryButton.isEnabled = true
            }
        }
    }

    /** Three 52dp circular wallet actions for BSC Testnet: Send, Receive and History. */
    private fun addWalletQuickActions() {
        val card = makeCard()
        addBrandedSectionHeading(card, "QUICK ACTIONS", "↗")
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        fun actionColumn(
            icon: String,
            label: String,
            description: String,
            enabled: Boolean = true,
            action: () -> Unit
        ): LinearLayout {
            val column = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
            }
            val circle = makeButton(icon, action).apply {
                contentDescription = description
                isEnabled = enabled
                textSize = 21f
                isAllCaps = false
                setPadding(0, 0, 0, 0)
                minWidth = 0
                minimumWidth = 0
                background = android.graphics.drawable.GradientDrawable().apply {
                    shape = android.graphics.drawable.GradientDrawable.OVAL
                    setColor(if (enabled) gold else panel)
                    if (!enabled) setStroke(dp(1), Color.rgb(35, 41, 54))
                }
                setTextColor(if (enabled) Color.BLACK else muted)
            }
            column.addView(circle, LinearLayout.LayoutParams(dp(52), dp(52)))
            column.addView(makeText(label, 12f, if (enabled) white else muted, true, 6).apply {
                gravity = Gravity.CENTER
            })
            return column
        }
        row.addView(actionColumn(
            "↑", "Send",
            "Send on BNB Smart Chain Testnet",
            unlockedAddress != null
        ) { showSponsoredSendAssetChooser() }, LinearLayout.LayoutParams(0, -2, 1f))
        row.addView(actionColumn(
            "↓", "Receive", "Receive",
            unlockedAddress != null
        ) {
            unlockedAddress?.let { showReceiveSheet(it) }
                ?: Toast.makeText(this, "Unlock your wallet to receive assets.", Toast.LENGTH_SHORT).show()
        }, LinearLayout.LayoutParams(0, -2, 1f))
        row.addView(actionColumn(
            "◷", "History", "Wallet history",
            unlockedAddress != null
        ) { showWalletHistoryChooser() }, LinearLayout.LayoutParams(0, -2, 1f))
        card.addView(row)
        card.addView(makeText(
            "Receive displays your public address. Send checks live MegaFuel eligibility for tBNB or tFUNDB on BNB Smart Chain Testnet only. A transfer is signed locally only after your confirmation; if sponsorship is unavailable, nothing is sent and your tBNB is never used for gas.",
            11f, muted, false, 8
        ))
        addCard(content, card, 12)
    }

    private fun showWalletHistoryChooser() {
        scrollToDashboardSection("TRANSACTION HISTORY")
    }

    /** BSC Testnet crypto assets and non-destructive local visibility controls. */
    private fun addWalletAssetShortcuts() {
        val card = makeCard()
        addBrandedSectionHeading(card, "YOUR ASSETS", "◈")
        card.addView(makeText("BNB Smart Chain Testnet · chain ID 97", 12f, muted, false, 5))
            if ("tbnb" !in hiddenAssets) {
                card.addView(makeButton("B  tBNB · Testnet gas  ·  ${if (balancesHidden) "••••••" else currentTbnbBalance}") {
                    showAssetDetails("tBNB", "BNB Smart Chain Testnet", "Native testnet gas asset", currentTbnbBalance, null)
                }, buttonParams(8))
            }
            if ("tfundb" !in hiddenAssets) {
                card.addView(makeButton("F  tFUNDB · FundB token  ·  ${if (balancesHidden) "••••••" else currentFundbBalance}") {
                    showAssetDetails("tFUNDB", "BNB Smart Chain Testnet", "FundB test token · 18 decimals", currentFundbBalance, FundbEconomics.TOKEN_CONTRACT)
                }, buttonParams(6))
            }
            if ("tbnb" in hiddenAssets && "tfundb" in hiddenAssets) {
                card.addView(makeText("Both supported assets are hidden. Use Manage Crypto to restore them.", 12f, muted, false, 8))
            }
        val manage = makeButton("Manage Crypto") { showManageCrypto() }
        card.addView(manage, buttonParams(10))
        card.addView(makeText(
            "Asset visibility is stored locally and never deletes tokens, wallet keys or recovery data. Hidden assets can always be restored.",
            11f, muted, false, 8
        ))
        addCard(content, card, 12)
    }

    private fun showManageCrypto() {
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(8), dp(8), dp(8), dp(4))
        }
        val bnb = CheckBox(this).apply {
            text = "Show tBNB testnet gas asset"
            setTextColor(white)
            isChecked = "tbnb" !in hiddenAssets
        }
        val fundb = CheckBox(this).apply {
            text = "Show tFUNDB testnet token"
            setTextColor(white)
            isChecked = "tfundb" !in hiddenAssets
        }
        body.addView(bnb)
        body.addView(fundb, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        body.addView(makeText(
            "This changes only which asset rows appear in the wallet. It cannot delete a token, alter an on-chain balance or erase wallet keys.",
            12f, muted, false, 10
        ))
        AlertDialog.Builder(this)
            .setTitle("Manage visible assets")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ ->
                hiddenAssets = buildSet {
                    if (!bnb.isChecked) add("tbnb")
                    if (!fundb.isChecked) add("tfundb")
                }
                walletUiPrefs.edit().putStringSet("hidden_assets", hiddenAssets).apply()
                render()
            }
            .show()
    }

    private fun showAssetDetails(
        symbol: String,
        network: String,
        purpose: String,
        balance: String,
        contract: String?
    ) {
        val details = buildString {
            append("Asset: $symbol\nNetwork: $network\nPurpose: $purpose\nActual balance: ")
            append(if (balancesHidden) "Hidden" else balance)
            if (contract != null) append("\nContract: $contract\nDecimals: 18")
            append("\n\nTestnet assets have no cash value. This detail view is read-only.")
        }
        AlertDialog.Builder(this)
            .setTitle("$symbol details")
            .setMessage(details)
            .setNegativeButton("Close", null)
            .setNeutralButton("Receive") { _, _ ->
                unlockedAddress?.let { showReceiveSheet(it) }
                    ?: Toast.makeText(this, "Unlock your wallet to receive assets.", Toast.LENGTH_SHORT).show()
            }
            .setPositiveButton("History") { _, _ -> scrollToDashboardSection(if (symbol == "tBNB") "RECENT NATIVE tBNB ACTIVITY" else "RECENT FUNDB TOKEN ACTIVITY") }
            .show()
    }

    /** Real receive sheet: QR and address are derived from the unlocked local wallet only. */
    private fun showReceiveSheet(address: String) {
        if (!address.matches(Regex("^0x[0-9a-fA-F]{40}$"))) {
            Toast.makeText(this, "The saved public wallet address is invalid. No receive QR was created.", Toast.LENGTH_LONG).show()
            return
        }
        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(22), dp(22), dp(24))
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(Color.rgb(18, 25, 28))
                cornerRadii = floatArrayOf(dp(24).toFloat(), dp(24).toFloat(), dp(24).toFloat(), dp(24).toFloat(), 0f, 0f, 0f, 0f)
                setStroke(dp(1), Color.rgb(157, 126, 61))
            }
        }
        addBrandedSectionHeading(sheet, "FUNDB · RECEIVE", "↓")
        sheet.addView(makeText("Receive on BNB Smart Chain", 22f, white, true, 8))
        sheet.addView(makeText("Only send assets on BNB Smart Chain Testnet (chain ID 97) to this address. Do not send mainnet assets.", 12f, muted, false, 6))
        val qr = runCatching {
            val matrix = QRCodeWriter().encode(address, BarcodeFormat.QR_CODE, 640, 640)
            Bitmap.createBitmap(640, 640, Bitmap.Config.ARGB_8888).also { bitmap ->
                for (y in 0 until 640) for (x in 0 until 640) {
                    bitmap.setPixel(x, y, if (matrix[x, y]) Color.BLACK else Color.WHITE)
                }
            }
        }.getOrNull()
        if (qr != null) {
            sheet.addView(ImageView(this).apply {
                setImageBitmap(qr)
                contentDescription = "Receive QR code for the selected wallet public address"
                setBackgroundColor(Color.WHITE)
                setPadding(dp(10), dp(10), dp(10), dp(10))
                scaleType = ImageView.ScaleType.FIT_CENTER
            }, LinearLayout.LayoutParams(dp(224), dp(224)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                topMargin = dp(14)
                bottomMargin = dp(12)
            })
        } else {
            sheet.addView(makeText("QR generation is unavailable. You can still copy the public address.", 12f, muted, false, 12))
        }
        sheet.addView(makeText(address, 13f, white, true, 8).apply { setTextIsSelectable(true) })
        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val copy = makeButton("Copy receive address") {
            val clipboard = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("FundB public receive address", address))
            Toast.makeText(this, "Public receive address copied", Toast.LENGTH_SHORT).show()
        }
        val close = makeButton("Close") { }
        actions.addView(copy, LinearLayout.LayoutParams(0, dp(50), 1f).apply { rightMargin = dp(6) })
        actions.addView(close, LinearLayout.LayoutParams(0, dp(50), 1f).apply { leftMargin = dp(6) })
        sheet.addView(actions, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) })
        val dialog = android.app.Dialog(this)
        dialog.setContentView(sheet)
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        dialog.window?.setGravity(Gravity.BOTTOM)
        dialog.window?.setLayout(-1, -2)
        dialog.setOnShowListener {
            dialog.window?.setLayout(-1, -2)
            dialog.window?.setGravity(Gravity.BOTTOM)
        }
        close.setOnClickListener { dialog.dismiss() }
        dialog.show()
        dialog.window?.setLayout(-1, -2)
        dialog.window?.setGravity(Gravity.BOTTOM)
    }

    private fun showSponsoredSendAssetChooser() {
        if (unlockedAddress == null) {
            Toast.makeText(this, "Unlock your wallet before sending.", Toast.LENGTH_LONG).show()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Choose asset to send")
            .setItems(arrayOf("tFUNDB · FundB token", "tBNB · Testnet gas asset")) { _, which ->
                showSponsoredSendForm(fundbToken = which == 0)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showSponsoredSendForm(fundbToken: Boolean) {
        val sender = unlockedAddress ?: return
        val asset = if (fundbToken) "tFUNDB" else "tBNB"
        val recipient = EditText(this).apply {
            hint = "Recipient BNB Smart Chain address"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            setTextColor(white); setHintTextColor(muted)
        }
        val amount = EditText(this).apply {
            hint = if (fundbToken) "Amount in tFUNDB" else "Amount in tBNB"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setTextColor(white); setHintTextColor(muted)
        }
        val password = makePasswordInput("Wallet password (12+ characters)")
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText(
                "BNB Smart Chain Testnet only · chain ID 97. MegaFuel must approve the transaction before FundB signs it. If the sponsor declines or is unavailable, nothing is broadcast and there is no user-paid gas fallback.",
                12f, muted, false
            ))
            addView(recipient, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(12) })
            addView(amount, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
            addView(password, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
            addView(makePasswordVisibilityToggle(password))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Send $asset · Sponsored")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Check sponsor", null)
            .create()
        dialog.setOnDismissListener {
            recipient.setText("")
            amount.setText("")
            password.setText("")
        }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val to = recipient.text.toString().trim()
                val amountText = amount.text.toString().trim()
                val passText = password.text.toString()
                if (!to.matches(Regex("^0x[0-9a-fA-F]{40}$"))) {
                    recipient.error = "Enter a valid BNB address"
                    return@setOnClickListener
                }
                if (passText.length < 12) {
                    password.error = "Enter your wallet password"
                    return@setOnClickListener
                }
                val amountRaw = runCatching {
                    if (fundbToken) {
                        val value = java.math.BigDecimal(amountText)
                        require(value.signum() > 0 && value.scale() <= 18) { "Enter a positive amount with up to 18 decimals" }
                        value.movePointRight(18).toBigIntegerExact()
                    } else BscTestnetTransactionRpc.parseAmountToWei(amountText)
                }.getOrElse {
                    amount.error = it.message ?: "Enter a valid amount"
                    return@setOnClickListener
                }
                val passChars = passText.toCharArray()
                password.setText("")
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = false
                rpcExecutor.execute {
                    val prepared = runCatching {
                        if (fundbToken) MegaFuelPaymasterRpc.prepareFundb(sender, to, amountRaw)
                        else MegaFuelPaymasterRpc.prepareNative(sender, to, amountRaw)
                    }
                    mainHandler.post {
                        if (isFinishing || isDestroyed) {
                            passChars.fill(0.toChar())
                            return@post
                        }
                        prepared.onSuccess { tx ->
                            dialog.dismiss()
                            val amountDisplay = if (fundbToken) {
                                java.math.BigDecimal(amountRaw).movePointLeft(18).stripTrailingZeros().toPlainString()
                            } else BscTestnetTransactionRpc.formatWei(amountRaw)
                            AlertDialog.Builder(this)
                                .setTitle("Confirm sponsored $asset transfer")
                                .setMessage(
                                    "Asset: $asset (testnet)\nAmount: $amountDisplay\nTo: $to\nSponsor: ${tx.sponsorName}\nNetwork: BNB Smart Chain Testnet (97)\n\nYour wallet will sign locally. The transaction is submitted only to MegaFuel, which must pay the gas. If sponsorship fails, FundB will not send it using your tBNB."
                                )
                                .setNegativeButton("Cancel") { _, _ -> passChars.fill(0.toChar()) }
                                .setPositiveButton("Sign and send") { _, _ ->
                                    submitSponsoredTransfer(sender, to, tx, passChars)
                                }
                                .setOnCancelListener { passChars.fill(0.toChar()) }
                                .show()
                        }.onFailure { error ->
                            passChars.fill(0.toChar())
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = true
                            Toast.makeText(this, error.message ?: "MegaFuel sponsorship check failed. Nothing was sent.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun submitSponsoredTransfer(
        sender: String,
        recipient: String,
        prepared: MegaFuelPaymasterRpc.Prepared,
        password: CharArray
    ) {
        data class SubmissionOutcome(
            val hash: String?,
            val receipt: org.json.JSONObject?,
            val receiptError: Throwable?,
            val historyError: Throwable?
        )
        if (!sponsoredSendInFlight.compareAndSet(false, true)) {
            password.fill(0.toChar())
            Toast.makeText(this, "A sponsored transfer is already being processed.", Toast.LENGTH_LONG).show()
            return
        }
        Toast.makeText(this, "Rechecking sponsor approval, then signing locally…", Toast.LENGTH_LONG).show()
        // Recheck the live sponsor policy and obtain a fresh paymaster nonce immediately
        // before signing. A stale approval is never treated as a guarantee of sponsorship.
        rpcExecutor.execute {
            val refreshed = runCatching {
                if (prepared.fundbToken) {
                    MegaFuelPaymasterRpc.prepareFundb(sender, recipient, prepared.amountRaw)
                } else {
                    MegaFuelPaymasterRpc.prepareNative(sender, recipient, prepared.amountRaw)
                }
            }
            mainHandler.post {
                if (isFinishing || isDestroyed) {
                    password.fill(0.toChar())
                    sponsoredSendInFlight.set(false)
                    return@post
                }
                refreshed.onSuccess { latest ->
                    if (!latest.sponsorName.equals(prepared.sponsorName, ignoreCase = true)) {
                        password.fill(0.toChar())
                        sponsoredSendInFlight.set(false)
                        AlertDialog.Builder(this)
                            .setTitle("Sponsor identity changed")
                            .setMessage("The sponsor identity changed after your review. Reopen Send and check the sponsor again. Nothing was signed or sent.")
                            .setPositiveButton("Close", null).show()
                        return@onSuccess
                    }
                    walletCryptoExecutor.execute {
                        val signed = runCatching {
                            NativeWalletCore.signSponsoredBscTestnetTransfer(
                                this,
                                password,
                                latest.chainId,
                                sender,
                                recipient,
                                latest.nonce,
                                latest.gasLimit,
                                latest.amountRaw,
                                latest.fundbToken
                            )
                        }
                        mainHandler.post {
                            if (isFinishing || isDestroyed) {
                                signed.getOrNull()?.fill(0)
                                sponsoredSendInFlight.set(false)
                                return@post
                            }
                            signed.onSuccess { raw ->
                                rpcExecutor.execute {
                                    val submitted = runCatching { MegaFuelPaymasterRpc.submitSignedTransaction(raw) }
                                    raw.fill(0)
                                    val outcome = submitted.fold(
                                        onSuccess = { hash ->
                                            val asset = if (latest.fundbToken) "tFUNDB" else "tBNB"
                                            val amountDisplay = if (latest.fundbToken) {
                                                java.math.BigDecimal(latest.amountRaw).movePointLeft(18).stripTrailingZeros().toPlainString()
                                            } else BscTestnetTransactionRpc.formatWei(latest.amountRaw)
                                            val historySave = runCatching {
                                                SponsoredSendHistoryStore(this, sender).addPending(
                                                    sender,
                                                    SponsoredSendRecord(
                                                        transactionHash = hash,
                                                        sender = sender,
                                                        recipient = recipient,
                                                        asset = asset,
                                                        amount = amountDisplay,
                                                        submittedAtMillis = System.currentTimeMillis(),
                                                        status = "PENDING"
                                                    )
                                                )
                                            }
                                            val receiptCheck = runCatching {
                                                var found: org.json.JSONObject? = null
                                                // Submission is not finality. Poll for 12 confirmations for up to two minutes.
                                                repeat(60) {
                                                    if (found == null) {
                                                        found = MegaFuelPaymasterRpc.transactionReceipt(hash)
                                                        if (found == null) Thread.sleep(2_000)
                                                    }
                                                }
                                                found
                                            }
                                            val receipt = receiptCheck.getOrNull()
                                            val finalStatus = when (receipt?.optString("status")?.lowercase()) {
                                                "0x1" -> "CONFIRMED"
                                                "0x0" -> "REVERTED"
                                                else -> null
                                            }
                                            val statusSave = if (finalStatus != null) runCatching {
                                                SponsoredSendHistoryStore(this, sender).updateStatus(sender, hash, finalStatus)
                                            } else null
                                            SubmissionOutcome(
                                                hash,
                                                receipt,
                                                receiptCheck.exceptionOrNull(),
                                                historySave.exceptionOrNull() ?: statusSave?.exceptionOrNull()
                                            )
                                        },
                                        onFailure = { error -> SubmissionOutcome(null, null, error, null) }
                                    )
                                    mainHandler.post {
                                        if (isFinishing || isDestroyed) {
                                            sponsoredSendInFlight.set(false)
                                            return@post
                                        }
                                        val (hash, result, receiptError, historyError) = outcome
                                        sponsoredSendInFlight.set(false)
                                        if (hash != null) render()
                                        val historyWarning = if (historyError != null) {
                                            "\n\nThe transaction was submitted, but its local history update failed. Keep this hash: $hash"
                                        } else ""
                                        if (hash == null) {
                                            AlertDialog.Builder(this)
                                                .setTitle("Sponsored submission failed")
                                                .setMessage((receiptError?.message ?: "MegaFuel rejected the signed transaction.") + "\n\nNo normal-gas fallback was attempted.")
                                                .setPositiveButton("Close", null).show()
                                        } else if (receiptError != null) {
                                            AlertDialog.Builder(this)
                                                .setTitle("Sponsored transaction submitted")
                                                .setMessage("MegaFuel accepted the transaction, but confirmation could not be checked yet.\n\nHash: $hash\n\nCheck the transaction again later. No normal-gas fallback was attempted." + historyWarning)
                                                .setPositiveButton("Done", null).show()
                                        } else {
                                            val status = result?.optString("status")?.lowercase()
                                            when (status) {
                                                "0x1" -> {
                                                    refreshTbnbAndFundbAfterSend(sender)
                                                    AlertDialog.Builder(this)
                                                        .setTitle("Sponsored transaction confirmed")
                                                        .setMessage("Transaction confirmed on BNB Smart Chain Testnet.\n\nHash: $hash\n\nNo tBNB gas fallback was used." + historyWarning)
                                                        .setPositiveButton("Done", null).show()
                                                }
                                                "0x0" -> AlertDialog.Builder(this)
                                                    .setTitle("Transaction reverted")
                                                    .setMessage("The network included the transaction but execution reverted.\n\nHash: $hash" + historyWarning)
                                                    .setPositiveButton("Close", null).show()
                                                else -> AlertDialog.Builder(this)
                                                    .setTitle("Sponsored transaction submitted")
                                                    .setMessage("MegaFuel accepted the signed transaction. Confirmation is still pending.\n\nHash: $hash" + historyWarning)
                                                    .setPositiveButton("Done", null).show()
                                            }
                                        }
                                    }
                                }
                            }.onFailure { error ->
                                sponsoredSendInFlight.set(false)
                                Toast.makeText(this, error.message ?: "Wallet signing failed. No transaction was sent.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                }.onFailure { error ->
                    password.fill(0.toChar())
                    sponsoredSendInFlight.set(false)
                    AlertDialog.Builder(this)
                        .setTitle("Sponsor approval changed")
                        .setMessage((error.message ?: "MegaFuel no longer approves this transaction.") + "\n\nNothing was signed or sent.")
                        .setPositiveButton("Close", null).show()
                }
            }
        }
    }

    private fun addSponsoredSendHistoryCard(address: String) {
        val card = makeCard()
        addBrandedSectionHeading(card, "SPONSORED SEND HISTORY", "↗")
        card.addView(makeText("Submitted testnet sends are saved locally with their public transaction hash and confirmation state.", 12f, muted, false, 6))
        val records = runCatching { SponsoredSendHistoryStore(this, address).read(address) }
        records.onFailure {
            card.addView(makeText("Saved send history could not be read safely. The existing snapshot was preserved.", 12f, gold, false, 8))
        }
        val rows = records.getOrNull().orEmpty().take(8)
        if (rows.isEmpty() && records.isSuccess) {
            card.addView(makeText("No sponsored sends recorded on this wallet yet.", 12f, muted, false, 8))
        }
        rows.forEach { record ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(10), dp(10), dp(10), dp(10))
                setBackgroundColor(panel)
            }
            row.addView(makeText(
                "${record.asset} · ${record.amount} · ${record.status}",
                13f, if (record.status == "CONFIRMED") white else gold, true
            ))
            row.addView(makeText(
                "To ${record.recipient.take(10)}…${record.recipient.takeLast(6)} · ${java.util.Date(record.submittedAtMillis)}",
                11f, muted, false, 4
            ))
            row.addView(makeText(
                "Tx ${record.transactionHash.take(12)}…${record.transactionHash.takeLast(8)}",
                11f, muted, false, 4
            ))
            if (record.status == "PENDING") {
                row.addView(makeButton("Check 12-confirmation status") {
                    refreshSponsoredSendStatus(address, record.transactionHash)
                }, buttonParams(6))
            }
            row.addView(makeButton("Open BSC Testnet transaction") {
                startActivity(android.content.Intent(
                    android.content.Intent.ACTION_VIEW,
                    android.net.Uri.parse("https://testnet.bscscan.com/tx/${record.transactionHash}")
                ))
            }, buttonParams(6))
            card.addView(row, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        }
        addCard(content, card, 14)
    }

    private fun refreshSponsoredSendStatus(address: String, hash: String) {
        Toast.makeText(this, "Checking BSC Testnet receipt and 12 confirmations…", Toast.LENGTH_SHORT).show()
        rpcExecutor.execute {
            val receipt = runCatching { MegaFuelPaymasterRpc.transactionReceipt(hash) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                receipt.onSuccess { result ->
                    val status = when (result?.optString("status")?.lowercase()) {
                        "0x1" -> "CONFIRMED"
                        "0x0" -> "REVERTED"
                        else -> "PENDING"
                    }
                    runCatching { SponsoredSendHistoryStore(this, address).updateStatus(address, hash, status) }
                    Toast.makeText(
                        this,
                        if (status == "PENDING") "Still pending; 12 confirmations are not yet available."
                        else "Transaction status: $status",
                        Toast.LENGTH_LONG
                    ).show()
                    render()
                }.onFailure {
                    Toast.makeText(this, "Could not verify the receipt. The saved transaction remains pending.", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun refreshTbnbAndFundbAfterSend(address: String) {
        rpcExecutor.execute {
            val tbnb = runCatching { BscTestnetReadOnlyRpc.getTbnbBalance(address) }.getOrNull()
            val fundb = runCatching { BscTestnetReadOnlyRpc.getFundbBalance(address) }.getOrNull()
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                tbnb?.let {
                    currentTbnbBalance = "$it tBNB"
                    saveVerifiedBalance(address, "tbnb", currentTbnbBalance)
                }
                fundb?.let {
                    currentFundbBalance = "$it tFUNDB"
                    saveVerifiedBalance(address, "fundb", currentFundbBalance)
                }
                updateHeroBalanceSummary()
                render()
            }
        }
    }

    private fun balanceCacheKey(asset: String, address: String): String =
        "last_verified_balance_${asset}_${address.lowercase()}"

    private fun saveVerifiedBalance(address: String, asset: String, amount: String) {
        // Public on-chain quantities only; each wallet address has an isolated cache.
        walletUiPrefs.edit()
            .putString(balanceCacheKey(asset, address), amount)
            .putLong("${balanceCacheKey(asset, address)}_verified_at", System.currentTimeMillis())
            .apply()
    }

    private fun cachedVerifiedBalance(address: String, asset: String): Pair<String, Long>? {
        val key = balanceCacheKey(asset, address)
        val amount = walletUiPrefs.getString(key, null) ?: return null
        val verifiedAt = walletUiPrefs.getLong("${key}_verified_at", 0L)
        if (verifiedAt <= 0L) return null
        return amount to verifiedAt
    }

    private fun staleBalanceLabel(address: String, asset: String): String? {
        val cached = cachedVerifiedBalance(address, asset) ?: return null
        val whenVerified = java.text.DateFormat.getDateTimeInstance(
            java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT
        ).format(java.util.Date(cached.second))
        return "Last verified $whenVerified · stale until refreshed"
    }

    private fun startTurnkeyAllocationVerification() {
        if (turnkeyVerificationStarted) return
        turnkeyVerificationStarted = true
        turnkeyAllocationStatusView?.text = "SafePal allocation wallet: checking BSC Testnet registration…"
        rpcExecutor.execute {
            val outcome = runCatching { TurnkeyReadOnlyService.verifyAllocationWallet() }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { result ->
                    turnkeyAllocationStatusView?.text = "SafePal allocation: $result"
                    turnkeyAllocationStatusView?.setTextColor(if (result.startsWith("VERIFIED")) Color.rgb(151, 218, 184) else gold)
                }.onFailure { error ->
                    turnkeyAllocationStatusView?.text = "SafePal allocation: not verified — ${error.message ?: "verification failed"}"
                    turnkeyAllocationStatusView?.setTextColor(gold)
                    turnkeyVerificationStarted = false
                }
            }
        }
    }

    /**
     * Registers only the SafePal allocation payout wallet. The phrase is validated
     * against the exact public address locally, then encrypted to Turnkey's enclave
     * before the encrypted bundle is sent through the existing staging Worker.
     */
    private fun registerSafePalAllocationWithTurnkey() {
        val jwt = appwriteWalletJwt?.trim().orEmpty()
        if (jwt.isBlank()) {
            Toast.makeText(this, "Sign in to FundB first, then retry SafePal registration.", Toast.LENGTH_LONG).show()
            return
        }
        val phraseInput = EditText(this).apply {
            hint = "Enter the SafePal allocation wallet recovery phrase"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            minLines = 3
            maxLines = 5
            isSaveEnabled = false
            setTextColor(white)
            setHintTextColor(muted)
        }
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText(
                "This is only for your SafePal community allocation payout wallet. Do not enter your Rabby total-supply recovery phrase or the separate SafePal gas-wallet phrase. FundB checks the derived address on this device and encrypts the phrase to Turnkey before sending anything.",
                13f, muted, false, 10
            ))
            addView(phraseInput, LinearLayout.LayoutParams(-1, dp(112)).apply { topMargin = dp(8) })
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Register SafePal allocation wallet")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Encrypt & register", null)
            .create()
        dialog.setOnDismissListener { phraseInput.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val phrase = BIP39PhraseNormalizer.normalize(phraseInput.text.toString())
                if (phrase.isBlank()) {
                    Toast.makeText(this, "Enter the SafePal allocation recovery phrase on this device.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                val derived = runCatching { NativeWalletCore.validateAndDeriveAddress(phrase) }.getOrElse { error ->
                    // Validation messages contain only word positions and failure class, never recovery words.
                    val safeReason = error.message?.take(220)
                        ?: "SafePal phrase validation failed. Check its language, word count and checksum."
                    Toast.makeText(this, safeReason, Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                if (!derived.equals(FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT, ignoreCase = true)) {
                    phraseInput.setText("")
                    Toast.makeText(this, "That phrase does not derive the designated SafePal allocation payout address. Nothing was sent.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                val phraseChars = phrase.toCharArray()
                phraseInput.setText("")
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                dialog.dismiss()
                Toast.makeText(this, "Encrypting locally and registering the SafePal allocation wallet…", Toast.LENGTH_LONG).show()
                walletCryptoExecutor.execute {
                    var localPhrase = String(phraseChars)
                    val outcome = try {
                        runCatching {
                            TurnkeyAllocationImportService.register(jwt, localPhrase)
                        }
                    } finally {
                        localPhrase = ""
                        phraseChars.fill(Char.MIN_VALUE)
                    }
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        outcome.onSuccess { result ->
                            if (result.registered &&
                                result.address.equals(FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT, ignoreCase = true)) {
                                Toast.makeText(this, "SafePal allocation address registered in Turnkey. Payouts remain disabled pending separate signing and transfer verification.", Toast.LENGTH_LONG).show()
                                turnkeyVerificationStarted = false
                                startTurnkeyAllocationVerification()
                            } else {
                                Toast.makeText(this, "SafePal allocation registration was not confirmed. Payouts remain disabled.", Toast.LENGTH_LONG).show()
                            }
                        }.onFailure { error ->
                            Toast.makeText(
                                this,
                                error.message?.take(180) ?: "SafePal allocation registration failed. No payout was enabled.",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    /** Read-only check that the supplied public Auth Proxy ID resolves successfully. */
    private fun startTurnkeyAuthProxyVerification() {
        if (turnkeyAuthProxyVerificationStarted) return
        turnkeyAuthProxyVerificationStarted = true
        turnkeyAuthProxyStatusView?.text = "Turnkey Auth Proxy: checking public configuration…"
        rpcExecutor.execute {
            val outcome = runCatching { TurnkeyAuthProxyConfigService.verifyConfiguration() }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { result ->
                    turnkeyAuthProxyStatusView?.text = "Turnkey Auth Proxy: " + result
                    turnkeyAuthProxyStatusView?.setTextColor(Color.rgb(151, 218, 184))
                }.onFailure { error ->
                    turnkeyAuthProxyStatusView?.text = "Turnkey Auth Proxy: not verified — " + (error.message ?: "configuration check failed")
                    turnkeyAuthProxyStatusView?.setTextColor(gold)
                    turnkeyAuthProxyVerificationStarted = false
                }
            }
        }
    }

    private fun updateHeroBalanceSummary() {
        heroOnchainBalanceView?.text = if (balancesHidden) "••••••" else currentFundbBalance
        heroTbnbBalanceView?.text =
            "tBNB · Testnet gas: ${if (balancesHidden) "••••••" else currentTbnbBalance}"
        val address = unlockedAddress
        val fundbVerified = address?.let { cachedVerifiedBalance(it, "fundb") }
        val tbnbVerified = address?.let { cachedVerifiedBalance(it, "tbnb") }
        val latestTimestamp = listOfNotNull(fundbVerified?.second, tbnbVerified?.second).maxOrNull()
        val lastVerified = latestTimestamp?.let {
            java.text.DateFormat.getDateTimeInstance(
                java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT
            ).format(java.util.Date(it))
        } ?: "not yet available"
        val stale = fundbBalanceStale || tbnbBalanceStale
        val missing = fundbVerified == null || tbnbVerified == null
        val note = when {
            stale -> " · cached / refresh required"
            missing -> " · one asset not yet verified"
            else -> " · current verification recorded"
        }
        heroBalanceVerificationView?.text = "Last verified: $lastVerified$note"
        heroBalanceVerificationView?.setTextColor(if (stale || missing) gold else muted)
    }

    private fun toggleBalancePrivacy() {
        balancesHidden = !balancesHidden
        walletUiPrefs.edit().putBoolean("hide_balances", balancesHidden).apply()
        render()
    }

    private fun showWalletSettings() {
        val choices = arrayOf(
            if (balancesHidden) "Reveal portfolio balances" else "Hide portfolio balances",
            "Security and wallet protection",
            "Network information",
            "Manage visible assets",
            "Automatic lock timeout",
            "Set or change six-digit FundB PIN",
            "Switch or add wallet",
            "Export safe support diagnostics"
        )
        AlertDialog.Builder(this)
            .setTitle("FundB wallet settings")
            .setItems(choices) { _, which ->
                when (which) {
                    0 -> toggleBalancePrivacy()
                    1 -> scrollToDashboardSection("WALLET SECURITY")
                    2 -> scrollToDashboardSection("NETWORK")
                    3 -> showManageCrypto()
                    4 -> showInactivityTimeoutSettings()
                    5 -> unlockedAddress?.let { showFundbPinResetPassword(it) }
                    6 -> showWalletProfileSelector()
                    7 -> exportSafeSupportDiagnostics()
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    /**
     * Exports only coarse, non-secret app health signals. Never include wallet
     * addresses, balances, transaction data, recovery material, PINs, passwords,
     * JWTs, private keys, raw server responses, or clipboard contents.
     */
    private fun exportSafeSupportDiagnostics() {
        val walletStored = runCatching { NativeWalletCore.hasWallet(this) }
        val secureFlagEnabled =
            (window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0
        val version = runCatching {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "unknown"
        }.getOrDefault("unknown")
        val walletState = when {
            walletStored.isFailure -> "unreadable"
            walletStored.getOrThrow() -> "present"
            else -> "not set up"
        }
        val report = buildString {
            appendLine("FundB Wallet — Safe Support Diagnostics")
            appendLine("Generated: ${java.text.DateFormat.getDateTimeInstance().format(java.util.Date())}")
            appendLine("App package: $packageName")
            appendLine("App version: $version")
            appendLine("Android API level: ${Build.VERSION.SDK_INT}")
            appendLine("Network configured: BNB Smart Chain Testnet (chain 97)")
            appendLine("Secure-screen protection enabled: $secureFlagEnabled")
            appendLine("Local wallet state: $walletState")
            appendLine("Wallet currently unlocked: ${unlockedAddress != null}")
            appendLine("FundB sign-in session present: ${!appwriteWalletJwt.isNullOrBlank()}")
            appendLine("Turnkey allocation verification attempted: $turnkeyVerificationStarted")
            appendLine("Turnkey Auth Proxy verification attempted: $turnkeyAuthProxyVerificationStarted")
            appendLine("Payout signing enabled by this app: false")
            appendLine("Mainnet enabled by this app: false")
            appendLine()
            appendLine("Privacy: This report intentionally excludes wallet addresses, balances, transaction history, recovery phrases, private keys, PINs, passwords, authentication tokens, and raw server responses.")
            appendLine("If reporting a problem, describe the screen and exact on-screen error separately. Never attach a recovery phrase or private key.")
        }
        pendingSafeDiagnosticReport = report
        exportSafeDiagnosticsLauncher.launch("fundb-wallet-safe-diagnostics.txt")
    }

    private fun showWalletProfileSelector() {
        val profiles = WalletProfileStore(this).profiles()
        val activeId = WalletProfileStore(this).activeId()
        val labels = profiles.map { profile ->
            val state = if (NativeWalletCore.hasWallet(this, profile.id)) "Wallet saved" else "Set up wallet"
            "${profile.name} · ${if (profile.id == activeId) "Current" else state}"
        }.toMutableList().apply { add("＋  Add another wallet") }
        AlertDialog.Builder(this)
            .setTitle("Your FundB wallets")
            .setItems(labels.toTypedArray()) { _, which ->
                if (which == profiles.size) {
                    showAddWalletProfile()
                } else {
                    val selected = profiles[which]
                    if (selected.id != activeId) {
                        WalletProfileStore(this).select(selected.id)
                        unlockedAddress = null
                        passwordGateShown = false
                        currentTbnbBalance = "Not checked"
                        currentFundbBalance = "Not checked"
                        tbnbBalanceStale = false
                        fundbBalanceStale = false
                        tbnbHistoryTransfers.clear()
                        historyTransfers.clear()
                        render()
                    }
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showAddWalletProfile() {
        val store = WalletProfileStore(this)
        if (store.profiles().size >= 5) {
            Toast.makeText(this, "You can keep up to five separate wallet profiles on this device.", Toast.LENGTH_LONG).show()
            return
        }
        val name = EditText(this).apply {
            hint = "Wallet name"
            setTextColor(white); setHintTextColor(muted); isSingleLine = true
            filters = arrayOf(InputFilter.LengthFilter(32))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Add another wallet")
            .setMessage("This creates a separate encrypted wallet space. Your current wallet and its recovery data remain unchanged.")
            .setView(name)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Create wallet space", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val label = name.text.toString().trim()
                if (label.isBlank()) {
                    Toast.makeText(this, "Enter a name for this wallet.", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                runCatching { store.create(label) }
                    .onSuccess {
                        dialog.dismiss()
                        unlockedAddress = null
                        passwordGateShown = false
                        render()
                    }
                    .onFailure {
                        Toast.makeText(this, it.message ?: "A new wallet space could not be created.", Toast.LENGTH_LONG).show()
                    }
            }
        }
        dialog.show()
    }

    private fun showInactivityTimeoutSettings() {
        val minutes = intArrayOf(1, 5, 10, 15)
        val labels = arrayOf("1 minute", "5 minutes", "10 minutes", "15 minutes")
        val selected = walletUiPrefs.getInt("inactivity_lock_minutes", 5)
        val selectedIndex = minutes.indexOf(selected).let { if (it < 0) 1 else it }
        AlertDialog.Builder(this)
            .setTitle("Automatic wallet lock")
            .setSingleChoiceItems(labels, selectedIndex) { dialog, which ->
                walletUiPrefs.edit().putInt("inactivity_lock_minutes", minutes[which]).apply()
                refreshInactivityLock()
                Toast.makeText(this, "Automatic lock set to ${labels[which]}. Leaving the app still locks it immediately.", Toast.LENGTH_LONG).show()
                dialog.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun refreshInactivityLock() {
        mainHandler.removeCallbacks(inactivityLock)
        if (unlockedAddress == null || isFinishing || isDestroyed) return
        val minutes = walletUiPrefs.getInt("inactivity_lock_minutes", 5).coerceIn(1, 15)
        mainHandler.postDelayed(inactivityLock, minutes * 60_000L)
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        refreshInactivityLock()
    }

    /**
     * User-facing index of every major wallet requirement from the FundB master
     * directive. Status labels describe actual implementation, not planned UI.
     */
    private fun addWalletMasterCoverageCard() {
        val card = makeCard()
        addBrandedSectionHeading(card, "FUNDB WALLET · FEATURE GUIDE & AVAILABILITY", "ⓘ")
        card.addView(makeText(
            "Your wallet tools, security boundaries and availability. Unavailable actions stay disabled until their real transaction flow is verified.",
            13f, muted, false, 8
        ))
        val rows = listOf(
            Triple("◈", "Create, import & recover", "Native BIP-39 recovery is handled on-device. Backup confirmation must succeed; never overwrite existing encrypted wallet or recovery data without explicit confirmation."),
            Triple("▤", "Wallet selector & multiple wallets", "Up to five isolated local wallet profiles can be named and switched; each profile has separate encrypted seed, address, biometric and PIN storage."),
            Triple("◉", "Portfolio balance & privacy", "Actual testnet quantities only, with a local hide/reveal control. No invented fiat valuation or combined spendable balance."),
            Triple("B", "Crypto assets & token details", "tBNB and tFUNDB read-only balances, individual detail panels and non-destructive local hide/restore controls are available."),
            Triple("↓", "Receive", "Your actual public address, copy action and QR code are available. Confirm BSC Testnet before sending from another wallet."),
            Triple("▦", "QR scanner", "Reads and validates a public address only; it never sends, signs or executes scanned transaction data."),
            Triple("◷", "Transaction history", "Confirmed FUNDB and native tBNB activity is paginated and saved in address-scoped atomic snapshots. Full lifetime indexing and background deposit monitoring still require an indexer."),
            Triple("↑", "Send & local signing", "Sponsored tBNB and tFUNDB sends are implemented on staging through NodeReal MegaFuel. Submitted hashes and pending/confirmed/reverted status are saved locally; receipt checks require 12 confirmations. There is no user-paid gas fallback. Full reorg/replacement handling remains pending."),
            Triple("♧", "Password, PIN & biometrics", "Password-encrypted vault, optional biometric/device-credential fallback, six-digit device-bound FundB PIN with lockout, and configurable inactivity lock are available. Signing still requires the wallet password."),
            Triple("☁", "Website wallet connections", "Supported external wallets can link public addresses for read-only access. The website never requests a recovery phrase."),
            Triple("⇄", "Website and APK continuity", "The website uses a restricted native deep-link and one-use authenticated Appwrite JWT handoff. MainActivity intentionally exposes no JavaScript wallet bridge; no recovery phrase, private key or signing method is exposed to the WebView. This is a deliberate security boundary, not a missing bridge method to invent. Cross-platform address and balance parity still needs verification."),
            Triple("⛏", "Mining rewards", "Mining balances, session calculations, claims and withdrawal eligibility belong on the Mine dashboard. They are not wallet assets and are not displayed as spendable on-chain funds here."),
            Triple("⇧", "Claims & sponsored withdrawals", "Disabled until the signer, sponsor-paid gas, funded reserve, limits, duplicate protection, receipt and settlement/refund checks pass."),
            Triple("◎", "Network & mainnet", "BSC Testnet · chain ID 97 only. Mainnet chain 56 remains disabled pending a verified contract, audit and launch authorization."),
            Triple("⌁", "Transaction safety checks", "Before any future send: verify chain, recipient, token contract, decimals, gas, full transaction summary and explicit user approval."),
            Triple("☁", "Appwrite account ownership", "Only authenticated public wallet metadata may be synchronized. The server must enforce ownership; no seed phrase or private key is stored."),
            Triple("▣", "Safe APK updates", "Preserve the existing package, signing identity, encrypted wallet data and recovery continuity. Never uninstall or clear app data as an update step."),
            Triple("✦", "Accessibility & global use", "Plain language, readable type, large touch targets, clear errors and low-end Android performance remain required acceptance criteria.")
        )
        rows.forEach { (icon, title, description) ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(9), 0, dp(9))
            }
            row.addView(makeText(icon, 19f, gold, true), LinearLayout.LayoutParams(dp(34), -2))
            val copy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            copy.addView(makeText(title, 13f, white, true))
            copy.addView(makeText(description, 11f, muted, false, 3))
            row.addView(copy, LinearLayout.LayoutParams(0, -2, 1f))
            card.addView(row)
        }
        card.addView(makeText(
            "BSC Testnet assets have no cash value. Mining rewards are not on-chain tokens. FundB must never receive your recovery phrase, private key, wallet password or decryption key.",
            12f, muted, false, 8
        ))
        card.addView(makeButton("How FundB Wallet Works & Tokenomics") {
            showWalletEducation()
        }, buttonParams(8))
        card.addView(makeButton("Read the complete FundB master directives") {
            showFullMasterDirectives()
        }, buttonParams(8))
        addCard(content, card, 14)
    }

    /** Educational summary only; no ledger values, balances or eligibility are calculated here. */
    private fun showWalletEducation() {
        AlertDialog.Builder(this)
            .setTitle("How FundB Wallet Works")
            .setMessage(
                "SELF-CUSTODY\n" +
                "Your recovery phrase is handled locally. FundB does not receive your seed phrase, private key, wallet password or decryption key. Appwrite is used only for authenticated account and eligible mining-ledger operations.\n\n" +
                "TESTNET ASSETS\n" +
                "The current wallet connects to BNB Smart Chain Testnet (chain ID 97). tBNB is testnet gas; tFUNDB is the FundB test token at the configured testnet contract. Testnet tokens have no cash value. No mainnet asset or price is implied.\n\n" +
                "MINING REWARDS\n" +
                "The programme design is 3.000000 tFUNDB for each completed eligible 24-hour mining session. Withdrawal rules require seven consecutive qualifying days, at least 21 tFUNDB, a maximum of 105 tFUNDB per qualifying weekly window and 168 hours between confirmed withdrawals. The existing backend remains authoritative; this wallet does not calculate or change eligibility.\n\n" +
                "WITHDRAWALS & TRANSACTIONS\n" +
                "Mining rewards are off-chain ledger entries, not tokens already held in this wallet. Claims and sponsored payouts remain unavailable until the authorized signer, sponsor-funded gas, reserve, duplicate protection, on-chain receipt and settlement checks are verified. Sponsored tBNB and tFUNDB Send is available on staging only when MegaFuel approves the exact wallet transaction and the user confirms locally.\n\n" +
                "HISTORY & DEVICE SECURITY\n" +
                "FUNDB token history reads confirmed transfers in bounded 2,000-block pages and native tBNB history scans 32-block pages. Both snapshots persist locally and require 12 confirmations. Full lifetime indexing and continuous background deposit monitoring still need a dedicated indexer. Optional biometric or Android device-credential unlock is available only on supported Android 11+ devices; the existing wallet password remains the fallback. A separate six-digit FundB PIN is protected by an Android Keystore-wrapped verifier and rate-limited; transaction signing still requires the wallet password.\n\n" +
                "PAYOUT SAFETY\n" +
                "Users and the project owner must not be charged network gas, and gas must not be deducted from mining rewards. Payouts remain paused until sponsor signing, gas funding, FUNDB reserves, limits, duplicate protection and on-chain settlement are verified. Do not transfer assets to this preview wallet until the complete wallet flow has been independently tested.\n\n" +
                "MAINNET PREPARATION\n" +
                "BNB Smart Chain Mainnet (chain ID 56) is not enabled. December 2028 is a planning target, not a launch guarantee or promise that testnet rewards will convert. Proposed supply and allocation figures are planning information only, not a user's balance or proof of deployed mainnet tokenomics."
            )
            .setPositiveButton("Close", null)
            .show()
    }

    /** Opens the user's original wallet directives locally, without a network request. */
    private fun showFullMasterDirectives() {
        val directiveText = runCatching {
            resources.openRawResource(R.raw.fundb_wallet_master_directives)
                .bufferedReader(Charsets.UTF_8).use { it.readText() }
        }.getOrElse {
            "The complete FundB wallet master directives could not be opened on this build."
        }
        val body = TextView(this).apply {
            text = directiveText
            textSize = 12f
            setTextColor(white)
            setPadding(dp(16), dp(12), dp(16), dp(12))
            setTextIsSelectable(true)
        }
        val scroll = ScrollView(this).apply {
            addView(body)
            isFillViewport = false
        }
        AlertDialog.Builder(this)
            .setTitle("FundB wallet master directives")
            .setView(scroll)
            .setPositiveButton("Close", null)
            .show()
    }

    /**
     * A compact dashboard introduction. All figures below remain sourced from the
     * existing read-only chain services; this header deliberately shows no invented balance.
     */
    private fun addDashboardHero() {
        val hero = makeCard().apply {
            setPadding(dp(20), dp(20), dp(20), dp(20))
            background = android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.rgb(30, 42, 43), Color.rgb(21, 33, 38), Color.rgb(54, 41, 22))
            ).apply {
                cornerRadius = dp(24).toFloat()
                setStroke(dp(1), Color.rgb(157, 126, 61))
            }
            val dashboardImage = ImageView(this@WalletActivity).apply {
                contentDescription = "FundB wallet dashboard background image"
                scaleType = ImageView.ScaleType.CENTER_CROP
                setImageAlpha(118)
                background = android.graphics.drawable.GradientDrawable(
                    android.graphics.drawable.GradientDrawable.Orientation.TL_BR,
                    intArrayOf(Color.rgb(19, 42, 43), Color.rgb(20, 30, 37), Color.rgb(49, 39, 22))
                ).apply { cornerRadius = dp(17).toFloat() }
                clipToOutline = true
            }
            addView(dashboardImage, LinearLayout.LayoutParams(-1, dp(108)).apply {
                bottomMargin = dp(15)
            })
            loadWalletHeroImage(dashboardImage)
            addView(makeText("FUNDB  ·  PRIVATE  ·  SECURE", 10f, gold, true), LinearLayout.LayoutParams(-1, -2).apply {
                bottomMargin = dp(9)
            })
            val brandArtwork = FrameLayout(this@WalletActivity)
            val logoWatermark = ImageView(this@WalletActivity).apply {
                setImageResource(R.drawable.fundb_brand_logo)
                // Decorative watermark: keep it out of accessibility/test view matching.
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                scaleType = ImageView.ScaleType.FIT_CENTER
                alpha = 0.14f
            }
            brandArtwork.addView(
                logoWatermark,
                FrameLayout.LayoutParams(dp(108), dp(78), Gravity.END or Gravity.CENTER_VERTICAL)
            )
            val brandLogo = ImageView(this@WalletActivity).apply {
                setImageResource(R.drawable.fundb_brand_logo)
                contentDescription = "Official FundB Mining dashboard logo"
                scaleType = ImageView.ScaleType.FIT_CENTER
                setPadding(dp(5), dp(5), dp(5), dp(5))
                background = android.graphics.drawable.GradientDrawable().apply {
                    setColor(Color.rgb(12, 20, 18))
                    cornerRadius = dp(18).toFloat()
                    setStroke(dp(1), Color.rgb(214, 170, 66))
                }
                elevation = dp(5).toFloat()
            }
            brandArtwork.addView(
                brandLogo,
                FrameLayout.LayoutParams(dp(62), dp(62), Gravity.START or Gravity.CENTER_VERTICAL)
            )
            addView(brandArtwork, LinearLayout.LayoutParams(-1, dp(78)).apply { bottomMargin = dp(12) })
            addView(makeText("Wallet", 25f, white, true))
            val headerActions = LinearLayout(this@WalletActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val identity = LinearLayout(this@WalletActivity).apply {
                orientation = LinearLayout.VERTICAL
            }
            val profileStore = WalletProfileStore(this@WalletActivity)
            val activeProfile = profileStore.profiles().firstOrNull { it.id == profileStore.activeId() }
            val activeProfileName = activeProfile?.name ?: "Wallet"
            identity.addView(makeText("$activeProfileName  ▾", 13f, white, true))
            identity.addView(makeText(
                unlockedAddress?.let { "${it.take(8)}…${it.takeLast(6)}" }
                    ?: "Unlock to view your public address",
                10f, muted, false, 3
            ))
            identity.isClickable = true
            identity.isFocusable = true
            identity.contentDescription = "Switch wallet profile. Current profile: $activeProfileName"
            identity.setOnClickListener { showWalletProfileSelector() }
            headerActions.addView(identity, LinearLayout.LayoutParams(0, -2, 1f))
            val copyAddress = makeButton("Copy") {
                val address = unlockedAddress ?: return@makeButton
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                clipboard.setPrimaryClip(android.content.ClipData.newPlainText("FundB public wallet address", address))
                Toast.makeText(this@WalletActivity, "Public address copied", Toast.LENGTH_SHORT).show()
            }
            copyAddress.isEnabled = unlockedAddress != null
            headerActions.addView(copyAddress, LinearLayout.LayoutParams(dp(76), dp(44)))
            val scan = makeButton("QR") {
                val scanStatus = TextView(this@WalletActivity)
                scanPublicAddress(scanStatus)
            }
            headerActions.addView(scan, LinearLayout.LayoutParams(dp(64), dp(44)).apply { leftMargin = dp(5) })
            val settings = makeButton("⚙") { showWalletSettings() }
            settings.contentDescription = "Wallet settings"
            headerActions.addView(settings, LinearLayout.LayoutParams(dp(54), dp(44)).apply { leftMargin = dp(5) })
            addView(headerActions, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) })
            addMiningRewardsDisplay(this)
            addView(makeText(
                "A secure wallet experience with clear asset separation and transparent network information.",
                13f, muted, false, 10
            ))
            addView(makeText(
                "BNB Smart Chain Testnet  ·  Chain ID: 97",
                12f, gold, true, 7
            ))
            val balancePrivacy = makeButton(if (balancesHidden) "◉  Reveal balances" else "◉  Hide balances") {
                toggleBalancePrivacy()
            }
            addView(balancePrivacy, buttonParams(10))
            addView(makeText("tFUNDB · VERIFIED TESTNET BALANCE", 11f, muted, true, 12))
            heroOnchainBalanceView = makeText(
                if (balancesHidden) "••••••" else currentFundbBalance,
                36f, white, true, 4
            )
            addView(heroOnchainBalanceView)
            heroTbnbBalanceView = makeText(
                "tBNB · Testnet gas: ${if (balancesHidden) "••••••" else currentTbnbBalance}",
                14f, muted, false, 6
            )
            addView(heroTbnbBalanceView)
            heroBalanceVerificationView = makeText(
                "Last verification: not yet available",
                11f, muted, false, 6
            )
            addView(heroBalanceVerificationView)
            turnkeyAllocationStatusView = makeText("SafePal allocation: waiting for read-only verification", 11f, muted, false, 6)
            addView(turnkeyAllocationStatusView)
            turnkeyAuthProxyStatusView = makeText("Turnkey Auth Proxy: checking configuration…", 11f, muted, false, 6)
            addView(turnkeyAuthProxyStatusView)
            startTurnkeyAllocationVerification()
            startTurnkeyAuthProxyVerification()
            updateHeroBalanceSummary()
            val status = TextView(this@WalletActivity).apply {
                text = "BNB SMART CHAIN TESTNET  ·  CONDITIONAL SPONSORED SEND"
                textSize = 10f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.rgb(151, 218, 184))
                setPadding(dp(10), dp(7), dp(10), dp(7))
                setBackgroundColor(Color.rgb(24, 55, 45))
            }
            addView(status, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(12) })
            addView(makeText(
                "Chain ID 97 · testnet assets have no cash value. Sponsored Send is conditional on live MegaFuel approval and your explicit confirmation. Mining withdrawals remain in Mine.",
                12f, muted, false, 10
            ))
        }
        addCard(content, hero, 14)
    }

    /**
     * Loads the same wallet-hero photograph used by the FundB mining dashboard.
     * This is a decorative, anonymous image request only; no wallet data is sent.
     * The local gradient and official FundB logo remain available offline.
     */
    private fun loadWalletHeroImage(target: ImageView) {
        heroImageExecutor.execute {
            val bitmap = runCatching {
                val connection = java.net.URL(
                    "https://images.unsplash.com/photo-1563013544-824ae1b704d3?auto=format&fit=crop&w=1000&q=72"
                ).openConnection() as java.net.HttpURLConnection
                connection.connectTimeout = 4500
                connection.readTimeout = 5000
                connection.instanceFollowRedirects = true
                connection.setRequestProperty("Accept", "image/*")
                try {
                    val bytes = connection.inputStream.use { input ->
                        val output = java.io.ByteArrayOutputStream()
                        val buffer = ByteArray(8192)
                        var total = 0
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            if (total > 1_500_000) {
                                throw java.io.IOException("Wallet hero image exceeded the safe download limit")
                            }
                            output.write(buffer, 0, count)
                        }
                        output.toByteArray()
                    }
                    BitmapFactory.decodeByteArray(
                        bytes, 0, bytes.size,
                        BitmapFactory.Options().apply {
                            inSampleSize = 2
                            inPreferredConfig = Bitmap.Config.RGB_565
                        }
                    )
                } finally {
                    connection.disconnect()
                }
            }.getOrNull()
            if (bitmap != null) {
                mainHandler.post {
                    if (!isFinishing && !isDestroyed && target.isAttachedToWindow) {
                        target.setImageBitmap(bitmap)
                    } else {
                        bitmap.recycle()
                    }
                }
            }
        }
    }

    /** Quick navigation keeps the long-form wallet tools easy to reach on phones. */
    private fun addDashboardNavigation() {
        val strip = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
        }
        val items = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(2), dp(4), dp(2))
        }
        val destinations = listOf(
            Triple("◈", "Overview", "NETWORK"),
            Triple("↓", "Receive", "QUICK ACTIONS"),
            Triple("◉", "Balances", "READ-ONLY TESTNET BALANCE"),
            Triple("↗", "Activity", "RECENT FUNDB TOKEN ACTIVITY"),
            Triple("♧", "Security", "WALLET SECURITY")
        )
        destinations.forEach { (icon, label, heading) ->
            val button = TextView(this).apply {
                text = "$icon  $label"
                textSize = 12f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(gold)
                gravity = Gravity.CENTER
                setPadding(dp(15), dp(11), dp(15), dp(11))
                setBackgroundColor(panel)
                isClickable = true
                isFocusable = true
                contentDescription = "Go to $label section"
                setOnClickListener { scrollToDashboardSection(heading) }
            }
            items.addView(button, LinearLayout.LayoutParams(-2, dp(42)).apply {
                rightMargin = dp(8)
            })
        }
        strip.addView(items)
        addCard(content, makeCard().apply {
            setPadding(0, dp(8), 0, dp(8))
            addView(strip, LinearLayout.LayoutParams(-1, dp(44)))
        }, 10)
    }

    private fun scrollToDashboardSection(heading: String) {
        val target = (0 until content.childCount)
            .asSequence()
            .map { content.getChildAt(it) }
            .firstOrNull { view -> containsDashboardHeading(view, heading) }
        if (target != null) walletScroll.post { walletScroll.smoothScrollTo(0, target.top) }
        else Toast.makeText(this, "Unlock your wallet to access this section.", Toast.LENGTH_SHORT).show()
    }

    private fun containsDashboardHeading(view: android.view.View, heading: String): Boolean {
        if (view is TextView && view.text?.toString()?.contains(heading, ignoreCase = true) == true) return true
        if (view is LinearLayout) {
            for (index in 0 until view.childCount) {
                if (containsDashboardHeading(view.getChildAt(index), heading)) return true
            }
        }
        return false
    }

    /** Use Google Play services' privacy-preserving QR scanner; accept public addresses only. */
    private fun scanPublicAddress(resultView: TextView) {
        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(com.google.mlkit.vision.barcode.common.Barcode.FORMAT_QR_CODE)
            .build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { barcode ->
                val value = barcode.rawValue?.trim().orEmpty()
                if (!value.matches(Regex("^0x[0-9a-fA-F]{40}$"))) {
                    resultView.text = "QR rejected. Scan a plain 0x public BNB Smart Chain address only; transaction or payment QR data is not executed."
                    Toast.makeText(this, "This QR does not contain a supported public wallet address.", Toast.LENGTH_LONG).show()
                } else {
                    val address = value.lowercase()
                    resultView.text = "Scanned public address: $address"
                    AlertDialog.Builder(this)
                        .setTitle("Public wallet address scanned")
                        .setMessage("$address\n\nThis scan does not verify ownership or initiate a transfer. Confirm the recipient and network independently.")
                        .setNegativeButton("Close", null)
                        .setPositiveButton("Copy address") { _, _ ->
                            val clipboard = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Scanned BSC public address", address))
                            Toast.makeText(this, "Public address copied", Toast.LENGTH_SHORT).show()
                        }
                        .show()
                }
            }
            .addOnCanceledListener { resultView.text = "QR scan cancelled. No wallet data was changed." }
            .addOnFailureListener { error ->
                resultView.text = "QR scanner unavailable: ${error.message ?: "Please retry."}"
            }
    }

    /** Sync public addresses only; the Appwrite session comes from the FundB WebView cookie jar. */
    private fun addCloudWalletLinkCard(savedAddress: String) {
        val card = makeCard()
        addBrandedSectionHeading(card, "FUNDB ACCOUNT WALLET SYNC", "☁")
        card.addView(makeText(
            "Link this device's public receive address to your signed-in FundB account. The same account can share a separately connected MetaMask, Trust Wallet or WalletConnect address with this app. Only public addresses are synchronized; recovery phrases and private keys never leave this device.",
            13f, muted, false, 8
        ))
        val syncStatus = makeText("Checking your signed-in FundB account…", 12f, muted, false, 8)
        card.addView(syncStatus)
        lateinit var linkButton: Button
        linkButton = makeButton("Link this native wallet to FundB account") {
            linkButtonAction(savedAddress, syncStatus, linkButton)
        }
        card.addView(linkButton, buttonParams())
        lateinit var refreshButton: Button
        refreshButton = makeButton("Refresh linked wallet addresses") {
            refreshCloudWalletLinks(syncStatus, refreshButton)
        }
        card.addView(refreshButton, buttonParams())
        addCard(content, card, 14)
        refreshCloudWalletLinks(syncStatus, refreshButton)
    }

    private fun linkButtonAction(address: String, statusView: TextView, button: Button) {
        button.isEnabled = false
        statusView.text = "Linking your public receive address to your authenticated FundB account…"
        rpcExecutor.execute {
            val outcome = runCatching { AppwriteWalletLinkSync.linkNativeAddress(this, address, appwriteWalletJwt) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { links ->
                    statusView.text = buildCloudWalletLinkStatus(
                        links.nativeAddress, links.externalAddress,
                        "Native wallet public address successfully linked to your FundB account."
                    )
                }.onFailure { error ->
                    statusView.text = error.message ?: "Could not link this public address. No wallet keys were sent."
                }
                button.isEnabled = true
            }
        }
    }

    private fun refreshCloudWalletLinks(statusView: TextView, button: Button) {
        button.isEnabled = false
        statusView.text = "Reading public wallet links from your authenticated FundB account…"
        rpcExecutor.execute {
            val outcome = runCatching { AppwriteWalletLinkSync.readLinks(this, appwriteWalletJwt) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { links ->
                    statusView.text = buildCloudWalletLinkStatus(
                        links.nativeAddress, links.externalAddress,
                        "Public wallet links loaded from your FundB account."
                    )
                }.onFailure { error ->
                    statusView.text = error.message ?: "Could not read FundB wallet links. Sign in inside the app and retry."
                }
                button.isEnabled = true
            }
        }
    }

    private fun buildCloudWalletLinkStatus(nativeAddress: String?, externalAddress: String?, heading: String): String {
        val native = nativeAddress?.let { "Native wallet: $it" } ?: "Native wallet: not linked yet"
        val external = externalAddress?.let { "External wallet: $it" } ?: "External wallet: not linked"
        return "$heading\n$native\n$external\nNetwork: BNB Smart Chain Testnet (chain ID 97)."
    }

    private fun createWallet() {
        val existingWallet = runCatching { NativeWalletCore.hasWallet(this) }
        if (existingWallet.isFailure) {
            Toast.makeText(this, "Existing wallet storage needs attention. No changes were made.", Toast.LENGTH_LONG).show()
            return
        }
        if (existingWallet.getOrThrow()) {
            render()
            return
        }
        try {
            val generated = NativeWalletCore.create(this)
            val phraseGrid = android.widget.GridLayout(this).apply {
                columnCount = 2
                rowCount = 6
                val words = generated.recoveryPhrase.trim().split(Regex("\\s+"))
                require(words.size == 12) { "Generated recovery phrase is not 12 words" }
                words.forEachIndexed { index, word ->
                    addView(TextView(this@WalletActivity).apply {
                        text = "${index + 1}.  $word"
                        textSize = 15f
                        setTextColor(white)
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(12), dp(8), dp(8), dp(8))
                        setBackgroundColor(panel)
                        setTypeface(typeface, Typeface.BOLD)
                        contentDescription = "Recovery word ${index + 1}"
                        isLongClickable = false
                    }, android.widget.GridLayout.LayoutParams().apply {
                        width = 0
                        height = dp(52)
                        columnSpec = android.widget.GridLayout.spec(index % 2, 1f)
                        rowSpec = android.widget.GridLayout.spec(index / 2)
                        setMargins(dp(4), dp(4), dp(4), dp(4))
                    })
                }
            }
            val savedCheck = CheckBox(this).apply {
                text = "I have written down and securely backed up these 12 words."
                setTextColor(white)
            }
            val body = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(20), dp(8), dp(20), dp(8))
                addView(makeText(
                    "Write these words down in order. Anyone with this phrase can control this wallet. FundB will never ask you to send it.",
                    14f, muted, false, 4
                ))
                addView(phraseGrid, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
                addView(savedCheck, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
            }
            val dialog = AlertDialog.Builder(this)
                .setTitle("Back up your recovery phrase")
                .setView(body)
                .setNegativeButton("Cancel") { _, _ -> }
                .setPositiveButton("I backed it up", null)
                .create()
            dialog.setOnDismissListener {
                // Remove the displayed recovery phrase from the view when the backup
                // dialog closes, including when the user cancels.
                phraseGrid.removeAllViews()
                savedCheck.isChecked = false
            }
            dialog.setOnShowListener {
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                savedCheck.setOnCheckedChangeListener { _, checked ->
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = checked
                }
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                    dialog.dismiss()
                    showRecoveryPhraseVerification(generated.recoveryPhrase) {
                        showCreatePasswordDialog { passwordChars ->
                            walletCryptoExecutor.execute {
                                val outcome = runCatching { NativeWalletCore.save(this, generated.recoveryPhrase, passwordChars) }
                                passwordChars.fill(0.toChar())
                                mainHandler.post {
                                    if (isFinishing || isDestroyed) return@post
                                    outcome.onSuccess { address ->
                                        completeLocalUnlock(address)
                                        Toast.makeText(this, "Wallet password set. Wallet encrypted and saved on this device.", Toast.LENGTH_LONG).show()
                                    }.onFailure {
                                        Toast.makeText(this, "Wallet could not be saved securely. Nothing was enabled.", Toast.LENGTH_LONG).show()
                                    }
                                }
                            }
                        }
                    }
                }
            }
            dialog.show()
        } catch (error: Exception) {
            Toast.makeText(this, "Wallet creation is unavailable on this device. Please retry after updating the app.", Toast.LENGTH_LONG).show()
        }
    }

    /** Confirm two randomly selected recovery words before the wallet can be saved. */
    /** Confirm three randomly selected recovery words before the wallet can be saved. */
    private fun showRecoveryPhraseVerification(phrase: String, onVerified: () -> Unit) {
        val words = phrase.trim().lowercase().split(Regex("\\s+"))
        if (words.size != 12) {
            Toast.makeText(this, "Recovery phrase format could not be verified. No wallet was saved.", Toast.LENGTH_LONG).show()
            return
        }
        val positions = (0 until words.size).shuffled(SecureRandom()).take(3).sorted()
        val inputs = positions.map { position ->
            EditText(this).apply {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                setSingleLine(true)
                setTextColor(white)
                setHintTextColor(muted)
                hint = "Word ${position + 1}"
            }
        }
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(8))
            addView(makeText(
                "Enter the three requested words from your backup. Your phrase stays on this device and is never sent to FundB.",
                13f, muted, false, 8
            ))
            inputs.forEach { input ->
                addView(input, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
            }
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Verify your recovery backup")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Verify", null)
            .create()
        dialog.setOnDismissListener { inputs.forEach { it.setText("") } }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val valid = inputs.indices.all { index ->
                    inputs[index].text.toString().trim().lowercase() == words[positions[index]]
                }
                if (valid) {
                    inputs.forEach { it.setText("") }
                    dialog.dismiss()
                    onVerified()
                } else {
                    inputs.forEach { it.setText("") }
                    Toast.makeText(this, "One or more words do not match. Check the requested positions and try again.", Toast.LENGTH_LONG).show()
                }
            }
        }
        dialog.show()
    }

    private fun importWallet() {
        val existingWallet = runCatching { NativeWalletCore.hasWallet(this) }
        if (existingWallet.isFailure || existingWallet.getOrDefault(false)) {
            Toast.makeText(this, "A wallet is already saved or storage needs attention. No changes were made.", Toast.LENGTH_LONG).show()
            render()
            return
        }
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            minLines = 3
            maxLines = 5
            setTextColor(white)
            setHintTextColor(muted)
            hint = "Enter your 12, 15, 18, 21 or 24 recovery words"
        }
        val password = makePasswordInput("Create wallet password (12+ characters)")
        val confirmPassword = makePasswordInput("Confirm wallet password")
        val passwordBody = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(password, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(12) })
            addView(confirmPassword, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
            addView(makePasswordVisibilityToggle(password, confirmPassword))
            addView(makeText("Use at least 12 characters. FundB cannot reset this password; your recovery phrase is the recovery method.", 12f, muted, false, 8))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Restore wallet")
            .setMessage("Your phrase is processed locally on this device. Never paste it into a website or send it to anyone.")
            .setView(passwordBody)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Restore", null)
            .create()
        dialog.setOnDismissListener {
            // Clear recovery words from the input widget on success, cancel or error dismissal.
            input.setText("")
            password.setText("")
            confirmPassword.setText("")
        }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val phrase = BIP39PhraseNormalizer.normalize(input.text.toString())
                try {
                    val pass = password.text.toString()
                    val confirm = confirmPassword.text.toString()
                    if (pass.length < 12 || pass.length > 128 || pass != confirm) {
                        Toast.makeText(this, "Passwords must match and contain 12 to 128 characters.", Toast.LENGTH_LONG).show()
                        return@setOnClickListener
                    }
                    NativeWalletCore.validateAndDeriveAddress(phrase)
                    val passChars = pass.toCharArray()
                    input.setText("")
                    password.setText("")
                    confirmPassword.setText("")
                    dialog.dismiss()
                    walletCryptoExecutor.execute {
                        val outcome = runCatching { NativeWalletCore.save(this, phrase, passChars) }
                        passChars.fill(0.toChar())
                        mainHandler.post {
                            if (isFinishing || isDestroyed) return@post
                            outcome.onSuccess { address ->
                                completeLocalUnlock(address)
                                Toast.makeText(this, "Wallet restored and protected with your password.", Toast.LENGTH_LONG).show()
                            }.onFailure {
                                Toast.makeText(this, "Wallet could not be restored securely. Check the phrase and try again.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                } catch (error: Exception) {
                    // Log only the exception type/message for staging diagnosis; never log the phrase or password.
                    android.util.Log.e("FundBWallet", "Synchronous restore validation failed: ${error.javaClass.simpleName}")
                    Toast.makeText(this, "That recovery phrase is invalid or could not be stored securely.", Toast.LENGTH_LONG).show()
                }
            }
        }
        dialog.show()
    }

    private fun showExportEncryptedBackupPassword() {
        val password = makePasswordInput("Enter your existing wallet password")
        val dialog = AlertDialog.Builder(this)
            .setTitle("Verify wallet password")
            .setMessage("FundB will export only the encrypted wallet backup. Your recovery phrase will not be displayed or sent anywhere.")
            .setView(password)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Export", null)
            .create()
        dialog.setOnDismissListener { password.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val chars = password.text.toString().toCharArray()
                password.setText("")
                if (chars.size < 12) {
                    chars.fill(0.toChar())
                    Toast.makeText(this, "Enter your existing wallet password.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                dialog.dismiss()
                walletCryptoExecutor.execute {
                    val result = runCatching { NativeWalletCore.exportEncryptedBackup(this, chars) }
                    chars.fill(0.toChar())
                    mainHandler.post {
                        if (isFinishing || isDestroyed) {
                            result.getOrNull()?.fill(0)
                            return@post
                        }
                        result.onSuccess { bytes ->
                            pendingEncryptedBackup?.fill(0)
                            pendingEncryptedBackup = bytes
                            exportBackupLauncher.launch("FundB-encrypted-wallet-backup.fundb")
                        }.onFailure {
                            Toast.makeText(this, "Password verification or encrypted backup export failed. Your wallet was not changed.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun promptEncryptedBackupPassword(uri: Uri) {
        val password = makePasswordInput("Enter the original wallet password")
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(password)
            addView(makeText("The backup is decrypted only in memory to verify the original public address, then stored encrypted in this app. The source app is not modified.", 12f, muted, false, 8))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Import encrypted wallet backup")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Verify and import", null)
            .create()
        dialog.setOnDismissListener { password.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val chars = password.text.toString().toCharArray()
                password.setText("")
                if (chars.size < 12) {
                    chars.fill(0.toChar())
                    Toast.makeText(this, "Enter the original wallet password.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                dialog.dismiss()
                walletCryptoExecutor.execute {
                    val outcome = runCatching {
                        val backup = contentResolver.openInputStream(uri)?.use { input ->
                            val out = java.io.ByteArrayOutputStream()
                            val chunk = ByteArray(1024)
                            try {
                                while (true) {
                                    val count = input.read(chunk)
                                    if (count < 0) break
                                    if (count == 0) continue
                                    if (out.size() + count > 8192) throw java.io.IOException("Encrypted backup is too large")
                                    out.write(chunk, 0, count)
                                }
                                out.toByteArray()
                            } finally { chunk.fill(0) }
                        } ?: throw java.io.IOException("Could not read the selected backup")
                        try { NativeWalletCore.importEncryptedBackup(this, backup, chars) }
                        finally { backup.fill(0) }
                    }
                    chars.fill(0.toChar())
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        outcome.onSuccess { address ->
                            completeLocalUnlock(address)
                            Toast.makeText(this, "Wallet imported and original address verified. The old app remains unchanged.", Toast.LENGTH_LONG).show()
                        }.onFailure {
                            Toast.makeText(this, it.message ?: "Encrypted backup import failed. No existing wallet was replaced.", Toast.LENGTH_LONG).show()
                            render()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun makePasswordInput(hintText: String): EditText = EditText(this).apply {
        hint = hintText
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        setTextColor(white)
        setHintTextColor(muted)
        textSize = 15f
        isSingleLine = true
        contentDescription = hintText
        filters = arrayOf(InputFilter.LengthFilter(128))
    }

    private fun makePasswordVisibilityToggle(vararg fields: EditText): CheckBox = CheckBox(this).apply {
        text = "Show password"
        setTextColor(white)
        setOnCheckedChangeListener { _, visible ->
            fields.forEach { field ->
                val cursor = field.selectionStart
                field.inputType = InputType.TYPE_CLASS_TEXT or
                    (if (visible) InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD else InputType.TYPE_TEXT_VARIATION_PASSWORD)
                if (cursor >= 0) field.setSelection(cursor.coerceAtMost(field.text.length))
            }
        }
    }


    private fun biometricPromptInfo(title: String, subtitle: String): BiometricPrompt.PromptInfo =
        BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            .setConfirmationRequired(false)
            .build()

    private fun authenticateBiometricUnlock() {
        val pending = try { NativeWalletCore.prepareBiometricUnlock(this) } catch (error: Exception) {
            Toast.makeText(this, "Biometric unlock is unavailable. Use your wallet password; existing wallet data is unchanged.", Toast.LENGTH_LONG).show()
            return
        }
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val cipher = result.cryptoObject?.cipher
                    if (cipher == null) {
                        pending.clear()
                        Toast.makeText(this@WalletActivity, "Secure biometric operation could not be completed. Use your wallet password.", Toast.LENGTH_LONG).show()
                        return
                    }
                    walletCryptoExecutor.execute {
                        val outcome = runCatching {
                            NativeWalletCore.completeBiometricUnlock(this@WalletActivity, pending, cipher)
                        }
                        mainHandler.post {
                            if (isFinishing || isDestroyed) return@post
                            outcome.onSuccess { address ->
                                completeLocalUnlock(address)
                            }.onFailure {
                                Toast.makeText(this@WalletActivity, "Biometric unlock failed. Use your wallet password; the encrypted wallet was preserved.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    pending.clear()
                    Toast.makeText(this@WalletActivity, "Biometric unlock cancelled or unavailable. Use your wallet password.", Toast.LENGTH_LONG).show()
                }
            }
        )
        prompt.authenticate(
            biometricPromptInfo("Unlock FundB wallet", "Use biometrics or your device screen lock"),
            BiometricPrompt.CryptoObject(pending.cipher)
        )
    }

    private fun showEnableBiometricUnlock() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R ||
            !BiometricSeedVault(this).isAvailable(this)) {
            Toast.makeText(this, "This device does not currently support biometric or secure device-PIN unlock.", Toast.LENGTH_LONG).show()
            return
        }
        val password = makePasswordInput("Confirm wallet password")
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText(
                "Confirm your existing wallet password first. FundB will create an additional Android Keystore-encrypted copy protected by biometrics or your device screen lock. Your password-encrypted recovery copy will not be removed.",
                13f, muted, false, 4
            ))
            addView(password, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(12) })
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Enable secure device unlock")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Continue", null)
            .create()
        dialog.setOnDismissListener { password.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val chars = password.text.toString().toCharArray()
                password.setText("")
                if (chars.size < 12) {
                    chars.fill(0.toChar())
                    Toast.makeText(this, "Enter your existing wallet password.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                dialog.dismiss()
                walletCryptoExecutor.execute {
                    val outcome = runCatching { NativeWalletCore.prepareBiometricEnrollment(this@WalletActivity, chars) }
                    chars.fill(0.toChar())
                    mainHandler.post {
                        if (isFinishing || isDestroyed) {
                            outcome.getOrNull()?.clear()
                            return@post
                        }
                        outcome.onSuccess { pending -> authenticateBiometricEnrollment(pending) }
                            .onFailure {
                                Toast.makeText(this@WalletActivity, "Password verification failed. Your existing wallet remains unchanged.", Toast.LENGTH_LONG).show()
                            }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun authenticateBiometricEnrollment(pending: BiometricSeedVault.Pending) {
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val cipher = result.cryptoObject?.cipher
                    if (cipher == null) {
                        pending.clear()
                        Toast.makeText(this@WalletActivity, "Device authentication did not complete secure enrollment. Password unlock remains available.", Toast.LENGTH_LONG).show()
                        return
                    }
                    walletCryptoExecutor.execute {
                        val outcome = runCatching {
                            NativeWalletCore.completeBiometricEnrollment(this@WalletActivity, pending, cipher)
                        }
                        mainHandler.post {
                            if (isFinishing || isDestroyed) return@post
                            outcome.onSuccess {
                                Toast.makeText(this@WalletActivity, "Biometric / device PIN unlock enabled. Your password recovery copy remains intact.", Toast.LENGTH_LONG).show()
                                render()
                            }.onFailure {
                                Toast.makeText(this@WalletActivity, "Biometric enrollment failed. Your password-encrypted wallet remains unchanged.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    pending.clear()
                    Toast.makeText(this@WalletActivity, "Enrollment cancelled. Your password-encrypted wallet remains unchanged.", Toast.LENGTH_LONG).show()
                }
            }
        )
        prompt.authenticate(
            biometricPromptInfo("Enable FundB wallet unlock", "Confirm with biometrics or your device screen lock"),
            BiometricPrompt.CryptoObject(pending.cipher)
        )
    }

    private fun activeProfilePinVault(): FundbPinVault {
        val profileId = WalletProfileStore(this).activeId()
        // Preserve any existing primary-wallet PIN stored in the original default namespace.
        return FundbPinVault(this, if (profileId == "primary") "default" else profileId)
    }

    /** Require the independent six-digit FundB PIN after wallet-password or biometric authentication. */
    private fun completeLocalUnlock(address: String) {
        passwordGateShown = true
        val pinVault = activeProfilePinVault()
        if (pinVault.isConfigured()) {
            showFundbPinVerification(address)
        } else {
            showFundbPinSetup(address)
        }
    }

    private fun makePinInput(hintText: String): EditText = EditText(this).apply {
        hint = hintText
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        setTextColor(white)
        setHintTextColor(muted)
        textSize = 18f
        isSingleLine = true
        filters = arrayOf(InputFilter.LengthFilter(6))
    }

    private fun showFundbPinSetup(address: String) {
        val first = makePinInput("Create six-digit FundB PIN")
        val second = makePinInput("Confirm six-digit FundB PIN")
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText(
                "Create a separate six-digit PIN for this FundB wallet. It is protected by an Android Keystore key on this device. Your wallet password remains required as a separate recovery and signing credential.",
                13f, muted, false
            ))
            addView(first, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(12) })
            addView(second, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(8) })
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Set your FundB PIN")
            .setView(body)
            .setCancelable(false)
            .setNegativeButton("Return to FundB") { _, _ -> finish() }
            .setPositiveButton("Save PIN", null)
            .create()
        dialog.setOnDismissListener { first.setText(""); second.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val one = first.text.toString()
                val two = second.text.toString()
                if (!one.matches(Regex("^[0-9]{6}$")) || one != two) {
                    first.setText("")
                    second.setText("")
                    Toast.makeText(this, "Enter the same six-digit numeric PIN twice.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                val chars = one.toCharArray()
                first.setText("")
                second.setText("")
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                walletCryptoExecutor.execute {
                    val outcome = runCatching { activeProfilePinVault().setPin(chars) }
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        outcome.onSuccess {
                            dialog.dismiss()
                            unlockedAddress = address
                            passwordGateShown = false
                            Toast.makeText(this, "FundB PIN secured on this device.", Toast.LENGTH_LONG).show()
                            render()
                        }.onFailure {
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                            Toast.makeText(this, "PIN could not be secured by Android Keystore. Your wallet remains locked and unchanged.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showFundbPinVerification(address: String) {
        val pinValue = StringBuilder()
        val pinDisplay = TextView(this).apply {
            text = "○  ○  ○  ○  ○  ○"
            textSize = 25f
            gravity = Gravity.CENTER
            setTextColor(white)
            setPadding(dp(8), dp(18), dp(8), dp(18))
            contentDescription = "Six-digit PIN entry, empty"
        }
        val keypadButtons = mutableListOf<Button>()
        var unlockDialog: AlertDialog? = null
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(8), dp(4), dp(8), dp(8))
            addView(makeText(
                "Enter your separate six-digit FundB PIN to unlock this wallet. Your wallet password remains separate and is still required for sensitive signing operations.",
                13f, muted, false, 4
            ))
            addView(pinDisplay, LinearLayout.LayoutParams(-1, dp(64)).apply { topMargin = dp(8) })
        }
        val keypad = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        fun refreshPinDisplay() {
            pinDisplay.text = (0 until 6).joinToString("  ") { index ->
                if (index < pinValue.length) "●" else "○"
            }
            pinDisplay.contentDescription = "PIN digits entered: ${pinValue.length} of 6"
        }
        fun setKeypadEnabled(enabled: Boolean) {
            keypadButtons.forEach { it.isEnabled = enabled }
        }
        fun verifyCompletedPin() {
            if (pinValue.length != 6) return
            val chars = pinValue.toString().toCharArray()
            pinValue.setLength(0)
            refreshPinDisplay()
            setKeypadEnabled(false)
            walletCryptoExecutor.execute {
                val outcome = runCatching { activeProfilePinVault().verify(chars) }
                chars.fill(0.toChar())
                mainHandler.post {
                    if (isFinishing || isDestroyed) return@post
                    when {
                        outcome.isSuccess && outcome.getOrThrow() -> {
                            unlockDialog?.dismiss()
                            unlockedAddress = address
                            passwordGateShown = false
                            render()
                        }
                        outcome.isSuccess -> {
                            setKeypadEnabled(true)
                            Toast.makeText(this, "Incorrect FundB PIN. Your wallet remains locked.", Toast.LENGTH_LONG).show()
                        }
                        else -> {
                            setKeypadEnabled(true)
                            Toast.makeText(this, outcome.exceptionOrNull()?.message ?: "PIN verification failed. Wallet remains locked.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        val rows = listOf(
            listOf("1", "2", "3"),
            listOf("4", "5", "6"),
            listOf("7", "8", "9"),
            listOf("Clear", "0", "⌫")
        )
        rows.forEach { digits ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER
            }
            digits.forEach { digit ->
                val key = makeButton(digit) {
                    when (digit) {
                        "Clear" -> pinValue.setLength(0)
                        "⌫" -> if (pinValue.isNotEmpty()) pinValue.deleteCharAt(pinValue.length - 1)
                        else -> if (pinValue.length < 6) pinValue.append(digit)
                    }
                    refreshPinDisplay()
                    if (pinValue.length == 6) verifyCompletedPin()
                }.apply {
                    textSize = if (digit.length == 1) 20f else 12f
                    isAllCaps = false
                    contentDescription = when (digit) {
                        "Clear" -> "Clear PIN"
                        "⌫" -> "Delete last PIN digit"
                        else -> "Digit $digit"
                    }
                }
                keypadButtons.add(key)
                row.addView(key, LinearLayout.LayoutParams(0, dp(54), 1f).apply {
                    leftMargin = dp(4); rightMargin = dp(4); topMargin = dp(4); bottomMargin = dp(4)
                })
            }
            keypad.addView(row, LinearLayout.LayoutParams(-1, -2))
        }
        body.addView(keypad, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
        val dialog = AlertDialog.Builder(this)
            .setTitle("Unlock FundB wallet")
            .setView(body)
            .setCancelable(false)
            .setNegativeButton("Return to FundB") { _, _ -> finish() }
            .setNeutralButton("Forgot PIN?") { _, _ -> showFundbPinResetPassword(address) }
            .create()
        unlockDialog = dialog
        dialog.setOnDismissListener { pinValue.setLength(0); refreshPinDisplay() }
        dialog.show()
    }

    private fun showFundbPinResetPassword(address: String) {
        val password = makePasswordInput("Enter your existing wallet password")
        val dialog = AlertDialog.Builder(this)
            .setTitle("Verify wallet ownership")
            .setMessage("A forgotten PIN can be replaced only after your existing wallet password decrypts this exact wallet. Your recovery phrase and wallet address will not change.")
            .setView(password)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Verify", null)
            .create()
        dialog.setOnDismissListener { password.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val chars = password.text.toString().toCharArray()
                password.setText("")
                if (chars.size < 12) {
                    chars.fill(0.toChar())
                    Toast.makeText(this, "Enter your existing wallet password.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                walletCryptoExecutor.execute {
                    val outcome = runCatching { NativeWalletCore.unlock(this, chars) }
                    chars.fill(0.toChar())
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        outcome.onSuccess { verifiedAddress ->
                            if (!verifiedAddress.equals(address, ignoreCase = true)) {
                                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                                Toast.makeText(this, "The password did not verify this wallet identity. PIN unchanged.", Toast.LENGTH_LONG).show()
                            } else {
                                dialog.dismiss()
                                showFundbPinSetup(address)
                            }
                        }.onFailure {
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                            Toast.makeText(this, "Wallet password verification failed. PIN unchanged.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showWalletPasswordGate() {
        val passwordVaultExists = java.io.File(noBackupFilesDir, "fundb-wallet-password-v2.bin").exists()
        val legacyVaultExists = java.io.File(noBackupFilesDir, "fundb-wallet-secret-v1.bin").exists()
        val biometricVaultExists = NativeWalletCore.hasBiometricUnlock(this)
        val legacyOnly = !passwordVaultExists && legacyVaultExists
        val password = makePasswordInput(if (legacyOnly) "Create wallet password (12+ characters)" else "Wallet password")
        val confirm = if (legacyOnly) makePasswordInput("Confirm wallet password") else null
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText(
                if (legacyOnly) "Protect your existing wallet. Its encrypted recovery data will be migrated without changing your address or recovery phrase."
                else "Enter your wallet password to unlock. Password verification and decryption happen locally on this device.",
                13f, muted, false
            ))
            addView(password, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(14) })
            if (confirm != null) {
                addView(confirm, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
                addView(makePasswordVisibilityToggle(password, confirm))
            } else {
                addView(makePasswordVisibilityToggle(password))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && biometricVaultExists) {
                    addView(makeButton("Unlock with biometrics or device PIN") {
                        authenticateBiometricUnlock()
                    }, buttonParams(10))
                }
            }
            addView(makeText("Use at least 12 characters. FundB cannot reset this password. Keep your recovery phrase offline and private.", 12f, muted, false, 8))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle(if (legacyOnly) "Set wallet password" else "Unlock secure wallet")
            .setView(body)
            .setCancelable(false)
            .setPositiveButton(if (legacyOnly) "Protect wallet" else "Unlock", null)
            .setNegativeButton("Return to FundB") { _, _ -> finish() }
            .create()
        if (!legacyOnly) {
            body.addView(makeButton("Forgot password? Restore with recovery phrase") {
                dialog.dismiss()
                passwordGateShown = false
                showRecoveryPasswordReset()
            }, buttonParams(12))
        }
        dialog.setOnDismissListener { password.setText(""); confirm?.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val pass = password.text.toString()
                if (pass.length < 12 || pass.length > 128 || (legacyOnly && pass != confirm?.text?.toString())) {
                    Toast.makeText(this, "Passwords must match and contain 12 to 128 characters.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                val chars = pass.toCharArray()
                password.setText("")
                confirm?.setText("")
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                walletCryptoExecutor.execute {
                    val outcome = runCatching { NativeWalletCore.unlock(this, chars) }
                    chars.fill(0.toChar())
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        outcome.onSuccess { address ->
                            completeLocalUnlock(address)
                            dialog.dismiss()
                        }.onFailure {
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                            Toast.makeText(this, if (legacyOnly) "Could not protect the existing wallet. No wallet data was deleted." else "Incorrect password or wallet data could not be authenticated.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showRecoveryPasswordReset() {
        val phrase = EditText(this).apply {
            hint = "Enter your recovery phrase"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            minLines = 3
            maxLines = 5
            setTextColor(white)
            setHintTextColor(muted)
        }
        val password = makePasswordInput("Create new wallet password (12+ characters)")
        val confirm = makePasswordInput("Confirm new wallet password")
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText("Your recovery phrase must match the public address already saved on this device. The existing encrypted wallet is replaced only after that check succeeds.", 13f, muted, false))
            addView(phrase, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
            addView(password, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(12) })
            addView(confirm, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
            addView(makePasswordVisibilityToggle(password, confirm))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Recover wallet access")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Reset password", null)
            .create()
        dialog.setOnDismissListener {
            phrase.setText("")
            password.setText("")
            confirm.setText("")
            if (unlockedAddress == null && !isFinishing && !isDestroyed) {
                passwordGateShown = true
                showWalletPasswordGate()
            }
        }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val recoveryPhrase = phrase.text.toString().trim().lowercase().replace(Regex("\\s+"), " ")
                val newPassword = password.text.toString()
                if (newPassword.length < 12 || newPassword != confirm.text.toString()) {
                    Toast.makeText(this, "New passwords must match and contain at least 12 characters.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                val chars = newPassword.toCharArray()
                phrase.setText("")
                password.setText("")
                confirm.setText("")
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                walletCryptoExecutor.execute {
                    val outcome = runCatching { NativeWalletCore.resetPassword(this, recoveryPhrase, chars) }
                    chars.fill(0.toChar())
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        outcome.onSuccess { address ->
                            completeLocalUnlock(address)
                            dialog.dismiss()
                            Toast.makeText(this, "Wallet password reset. Your wallet address and recovery phrase are unchanged.", Toast.LENGTH_LONG).show()
                        }.onFailure {
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                            Toast.makeText(this, "Recovery phrase did not match this wallet or secure storage failed. No existing wallet data was intentionally deleted.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showCreatePasswordDialog(onPassword: (CharArray) -> Unit) {
        val password = makePasswordInput("Create wallet password (12+ characters)")
        val confirm = makePasswordInput("Confirm wallet password")
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(makeText("This password is required every time you open this wallet. Use a unique passphrase; it is separate from your FundB sign-in password.", 13f, muted, false))
            addView(password, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(14) })
            addView(confirm, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(8) })
            addView(makePasswordVisibilityToggle(password, confirm))
            addView(makeText("FundB cannot reset this password. Your recovery phrase is the recovery method if you forget it.", 12f, muted, false, 8))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Secure your wallet")
            .setView(body)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Set password", null)
            .create()
        dialog.setOnDismissListener { password.setText(""); confirm.setText("") }
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val first = password.text.toString()
                if (first.length < 12 || first != confirm.text.toString()) {
                    Toast.makeText(this, "Passwords must match and contain at least 12 characters.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                val chars = first.toCharArray()
                password.setText("")
                confirm.setText("")
                dialog.dismiss()
                onPassword(chars)
            }
        }
        dialog.show()
    }

    private fun refreshTbnbBalance(
        address: String,
        balanceView: TextView,
        statusView: TextView,
        button: Button
    ) {
        button.isEnabled = false
        val cached = cachedVerifiedBalance(address, "tbnb")
        tbnbBalanceStale = cached != null
        updateHeroBalanceSummary()
        if (cached != null) {
            currentTbnbBalance = cached.first
            balanceView.text = if (balancesHidden) "••••••" else currentTbnbBalance
            statusView.text = "${staleBalanceLabel(address, "tbnb")} · Checking for a fresh chain result…"
            updateHeroBalanceSummary()
        } else {
            statusView.text = "Verifying the testnet chain and retrieving the public address balance…"
        }
        rpcExecutor.execute {
            val outcome = runCatching { BscTestnetReadOnlyRpc.getTbnbBalance(address) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { amount ->
                    currentTbnbBalance = "$amount tBNB"
                    saveVerifiedBalance(address, "tbnb", currentTbnbBalance)
                    tbnbBalanceStale = false
                    balanceView.text = if (balancesHidden) "••••••" else currentTbnbBalance
                    statusView.text = "Verified from BNB Smart Chain Testnet (chain ID 97). Testnet tokens have no cash value."
                    updateHeroBalanceSummary()
                }.onFailure {
                    val previous = cachedVerifiedBalance(address, "tbnb")
                    tbnbBalanceStale = previous != null
                    currentTbnbBalance = previous?.first ?: "Unavailable"
                    balanceView.text = if (balancesHidden) "••••••" else currentTbnbBalance
                    statusView.text = if (previous != null) {
                        "${staleBalanceLabel(address, "tbnb")}. RPC unavailable; showing the last verified value, not a live balance."
                    } else {
                        "Could not verify the testnet balance. Check your connection and try again; no balance has been assumed."
                    }
                    updateHeroBalanceSummary()
                }
                button.isEnabled = true
            }
        }
    }

    private fun refreshFundbBalance(
        address: String,
        balanceView: TextView,
        statusView: TextView,
        button: Button
    ) {
        button.isEnabled = false
        val cached = cachedVerifiedBalance(address, "fundb")
        fundbBalanceStale = cached != null
        updateHeroBalanceSummary()
        if (cached != null) {
            currentFundbBalance = cached.first
            balanceView.text = if (balancesHidden) "••••••" else currentFundbBalance
            statusView.text = "${staleBalanceLabel(address, "fundb")} · Checking for a fresh chain result…"
            updateHeroBalanceSummary()
        } else {
            statusView.text = "Verifying the selected FUNDB contract and reading balance on BSC Testnet…"
        }
        rpcExecutor.execute {
            val outcome = runCatching { BscTestnetReadOnlyRpc.getFundbBalance(address) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { amount ->
                    currentFundbBalance = "$amount tFUNDB"
                    saveVerifiedBalance(address, "fundb", currentFundbBalance)
                    fundbBalanceStale = false
                    balanceView.text = if (balancesHidden) "••••••" else currentFundbBalance
                    statusView.text = "Contract verified on BNB Smart Chain Testnet (chain ID 97), 18 decimals. Testnet tokens have no cash value."
                    updateHeroBalanceSummary()
                }.onFailure {
                    val previous = cachedVerifiedBalance(address, "fundb")
                    fundbBalanceStale = previous != null
                    currentFundbBalance = previous?.first ?: "Unavailable"
                    balanceView.text = if (balancesHidden) "••••••" else currentFundbBalance
                    statusView.text = if (previous != null) {
                        "${staleBalanceLabel(address, "fundb")}. RPC unavailable; showing the last verified value, not a live balance."
                    } else {
                        "Could not verify the FUNDB token balance. Check your connection and retry; no balance has been assumed."
                    }
                    updateHeroBalanceSummary()
                }
                button.isEnabled = true
            }
        }
    }

    private fun refreshFundbSupply(valueView: TextView, statusView: TextView) {
        statusView.text = "Verifying the configured testnet contract and reading totalSupply()…"
        rpcExecutor.execute {
            val outcome = runCatching { BscTestnetReadOnlyRpc.getFundbTotalSupply() }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { amount ->
                    valueView.text = "Verified BSC Testnet contract supply: $amount tFUNDB"
                    statusView.text = "Read directly from totalSupply() on chain ID 97. This is testnet supply only; community allocation and mainnet supply are not inferred."
                }.onFailure {
                    valueView.text = "Verified testnet contract supply: Unavailable"
                    statusView.text = "Could not verify totalSupply() from the configured testnet contract. No supply value has been assumed."
                }
            }
        }
    }

    private fun refreshTbnbHistory(
        address: String,
        statusView: TextView,
        listView: LinearLayout,
        olderButton: Button,
        refreshButton: Button
    ) {
        tbnbHistoryAddress = address
        tbnbHistoryTransfers.clear()
        tbnbHistoryNextOlderEndBlock = null
        tbnbHistoryStorageHealthy = true
        tbnbHistorySnapshotRestored = false
        listView.removeAllViews()
        runCatching { TbnbHistoryStore(this, address).read(address) }
            .onSuccess { snapshot ->
                if (snapshot != null) {
                    tbnbHistorySnapshotRestored = true
                    tbnbHistoryNextOlderEndBlock = snapshot.nextOlderEndBlock
                    snapshot.transfers.forEach { transfer ->
                        tbnbHistoryTransfers[transfer.transactionHash.lowercase()] = transfer
                    }
                    renderTbnbHistoryRows(listView)
                    statusView.text = "Restored ${tbnbHistoryTransfers.size} previously loaded confirmed tBNB transaction(s) from this device; checking for newer activity…"
                }
            }
            .onFailure {
                // Preserve a corrupt snapshot; never overwrite it automatically.
                tbnbHistoryStorageHealthy = false
                statusView.text = "Saved tBNB history could not be read safely. Live read-only history remains available, but the local snapshot will not be overwritten."
            }
        olderButton.isEnabled = tbnbHistoryNextOlderEndBlock != null
        loadTbnbHistoryPage(address, null, false, statusView, listView, olderButton, refreshButton)
    }

    private fun loadOlderTbnbHistory(
        address: String,
        statusView: TextView,
        listView: LinearLayout,
        olderButton: Button
    ) {
        val cursor = tbnbHistoryNextOlderEndBlock ?: run {
            statusView.text = "No older confirmed tBNB block range is available."
            return
        }
        loadTbnbHistoryPage(address, cursor, true, statusView, listView, olderButton, olderButton)
    }

    private fun loadTbnbHistoryPage(
        address: String,
        cursor: BigInteger?,
        append: Boolean,
        statusView: TextView,
        listView: LinearLayout,
        olderButton: Button,
        actionButton: Button
    ) {
        actionButton.isEnabled = false
        statusView.text = if (append) "Loading older confirmed tBNB activity…" else "Verifying BSC Testnet and scanning recent native tBNB activity…"
        rpcExecutor.execute {
            val outcome = runCatching { TbnbTransactionHistoryRpc.loadPage(address, cursor) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { page ->
                    if (!append && !tbnbHistorySnapshotRestored) tbnbHistoryTransfers.clear()
                    page.transfers.forEach { transfer ->
                        tbnbHistoryTransfers[transfer.transactionHash.lowercase()] = transfer
                    }
                    tbnbHistoryNextOlderEndBlock = page.nextOlderEndBlock
                    tbnbHistorySnapshotRestored = false
                    if (tbnbHistoryStorageHealthy) {
                        runCatching {
                            TbnbHistoryStore(this, address).write(address, tbnbHistoryTransfers.values, tbnbHistoryNextOlderEndBlock)
                        }.onFailure { tbnbHistoryStorageHealthy = false }
                    }
                    renderTbnbHistoryRows(listView)
                    statusView.text = if (tbnbHistoryTransfers.isEmpty()) {
                        "No native tBNB transactions were found in the confirmed block range ${page.fromBlock}–${page.toBlock}."
                    } else {
                        "Showing ${tbnbHistoryTransfers.size} native tBNB transactions. Confirmed activity and the older-page cursor are saved on this device."
                    }
                    if (!tbnbHistoryStorageHealthy) {
                        statusView.text = statusView.text.toString() + " Local history could not be safely saved; existing snapshot was preserved."
                    }
                    olderButton.isEnabled = page.nextOlderEndBlock != null
                }.onFailure { error ->
                    statusView.text = error.message ?: "Native tBNB history could not be verified. No transaction status has been assumed."
                    olderButton.isEnabled = tbnbHistoryNextOlderEndBlock != null
                }
                actionButton.isEnabled = true
            }
        }
    }

    private fun renderTbnbHistoryRows(listView: LinearLayout) {
        listView.removeAllViews()
        tbnbHistoryTransfers.values
            .sortedWith(compareByDescending<TbnbTransfer> { it.blockNumber }
                .thenByDescending { it.transactionHash })
            .forEach { transfer ->
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(10), dp(10), dp(10), dp(10))
                    setBackgroundColor(panel)
                }
                val title = "${transfer.status} · ${transfer.direction} · ${transfer.amount} tBNB"
                row.addView(makeText(title, 13f, if (transfer.status == "CONFIRMED") white else gold, true))
                val date = java.util.Date(transfer.timestampSeconds.toLong() * 1000L)
                row.addView(makeText(
                    "Block ${transfer.blockNumber} · $date · Network fee ${transfer.gasFee} tBNB",
                    11f, muted, false, 5
                ))
                row.addView(makeText(
                    "From ${transfer.fromAddress.take(10)}…${transfer.fromAddress.takeLast(6)} to ${transfer.toAddress.take(10)}…${transfer.toAddress.takeLast(6)}",
                    11f, muted, false, 5
                ))
                row.addView(makeButton("Open verified BscScan transaction") {
                    val intent = android.content.Intent(
                        android.content.Intent.ACTION_VIEW,
                        android.net.Uri.parse("https://testnet.bscscan.com/tx/${transfer.transactionHash}")
                    )
                    startActivity(intent)
                }, buttonParams(6))
                listView.addView(row, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
            }
    }

    private fun refreshFundbTransfers(
        address: String,
        statusView: TextView,
        listView: LinearLayout,
        loadOlderButton: Button
    ) {
        historyAddress = address
        historyNextOlderEndBlock = null
        historyTransfers.clear()
        historyStorageHealthy = true
        historySnapshotRestored = false
        listView.removeAllViews()
        runCatching { FundbHistoryStore(this, address).read(address) }
            .onSuccess { snapshot ->
                if (snapshot != null) {
                    historySnapshotRestored = true
                    historyNextOlderEndBlock = snapshot.nextOlderEndBlock
                    snapshot.transfers.forEach { transfer ->
                        val key = transfer.transactionHash.lowercase() + ":" + transfer.logIndex.toString(16)
                        historyTransfers[key] = transfer
                    }
                    renderFundbHistory(listView)
                    statusView.text = "Restored ${historyTransfers.size} previously loaded confirmed FUNDB transfer(s) from this device; checking for newer activity…"
                } else {
                    statusView.text = "Starting the newest confirmed FUNDB history page…"
                }
            }
            .onFailure {
                // Preserve a corrupt snapshot for diagnosis; do not overwrite it automatically.
                historyStorageHealthy = false
                statusView.text = "Saved FUNDB history could not be read safely. Live read-only history remains available, but local history will not be overwritten."
            }
        loadOlderButton.isEnabled = historyNextOlderEndBlock != null
        loadFundbHistoryPage(address, null, statusView, listView, loadOlderButton)
    }

    private fun loadOlderFundbTransfers(
        address: String,
        statusView: TextView,
        listView: LinearLayout,
        loadOlderButton: Button
    ) {
        if (historyAddress != address) {
            statusView.text = "Refresh history before loading older pages."
            return
        }
        val cursor = historyNextOlderEndBlock
        if (cursor == null) {
            statusView.text = "No older FUNDB history pages remain."
            loadOlderButton.isEnabled = false
            return
        }
        loadFundbHistoryPage(address, cursor, statusView, listView, loadOlderButton)
    }

    private fun loadFundbHistoryPage(
        address: String,
        olderEndBlock: BigInteger?,
        statusView: TextView,
        listView: LinearLayout,
        loadOlderButton: Button
    ) {
        loadOlderButton.isEnabled = false
        statusView.text = if (olderEndBlock == null) {
            "Verifying BSC Testnet and loading the newest confirmed FUNDB page…"
        } else {
            "Loading the next older confirmed FUNDB page…"
        }
        rpcExecutor.execute {
            val outcome = runCatching { FundbTokenHistoryRpc.loadPage(address, olderEndBlock) }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                outcome.onSuccess { page ->
                    val nextCursor = if (olderEndBlock == null && historySnapshotRestored) {
                        historyNextOlderEndBlock
                    } else {
                        page.nextOlderEndBlock
                    }
                    page.transfers.forEach { transfer ->
                        val key = transfer.transactionHash.lowercase() + ":" + transfer.logIndex.toString(16)
                        historyTransfers[key] = transfer
                    }
                    if (historyStorageHealthy) {
                        runCatching {
                            FundbHistoryStore(this, address).write(address, historyTransfers.values, nextCursor)
                        }.onFailure {
                            historyStorageHealthy = false
                        }
                    }
                    historyNextOlderEndBlock = nextCursor
                    renderFundbHistory(listView)
                    statusView.text = "Loaded ${page.transfers.size} transfer(s) from blocks ${page.fromBlock}–${page.toBlock}. Total displayed: ${historyTransfers.size}."
                    if (page.nextOlderEndBlock == null && nextCursor == null) {
                        statusView.text = statusView.text.toString() + " Beginning of available chain history reached."
                    }
                    if (!historyStorageHealthy) {
                        statusView.text = statusView.text.toString() + " Device history could not be safely saved; current results remain temporary."
                    }
                    loadOlderButton.isEnabled = nextCursor != null
                }.onFailure {
                    statusView.text = "FUNDB history page unavailable. The scan cursor was not advanced; retry this page when the RPC is available."
                    loadOlderButton.isEnabled = olderEndBlock != null
                }
            }
        }
    }

    private fun renderFundbHistory(listView: LinearLayout) {
        listView.removeAllViews()
        val ordered = historyTransfers.values.sortedWith(
            compareByDescending<FundbTransfer> { it.blockNumber }
                .thenByDescending { it.logIndex }
        )
        if (ordered.isEmpty()) {
            listView.addView(makeText(
                "No confirmed FUNDB transfers found in the pages loaded so far.",
                13f, muted, false, 6
            ))
        }
        ordered.forEach { transfer ->
            val direction = if (transfer.incoming) "RECEIVED" else "SENT"
            listView.addView(makeText(
                "$direction · ${transfer.amount} FUNDB",
                15f, white, true, 10
            ))
            val shortHash = transfer.transactionHash.take(10) + "…" + transfer.transactionHash.takeLast(8)
            listView.addView(makeText(
                "Tx $shortHash · Block ${transfer.blockNumber} · ${transfer.confirmations} confirmations",
                11f, muted, false, 3
            ))
        }
    }

    private fun makeButton(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        textSize = 14f
        setTextColor(Color.BLACK)
        setBackgroundColor(gold)
        setOnClickListener { action() }
    }

    private fun buttonParams(top: Int = 12) = LinearLayout.LayoutParams(-1, dp(50)).apply {
        topMargin = dp(top)
    }

    private fun makeCard(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(16), dp(16), dp(16))
        background = android.graphics.drawable.GradientDrawable().apply {
            setColor(panel)
            cornerRadius = dp(16).toFloat()
            setStroke(dp(1), Color.rgb(35, 41, 54))
        }
        elevation = dp(2).toFloat()
    }

    private fun addCard(parent: LinearLayout, child: LinearLayout, top: Int) {
        parent.addView(child, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(top) })
    }

    private fun makeText(value: String, size: Float, color: Int, bold: Boolean, top: Int = 0): TextView =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
            if (top > 0) setPadding(0, dp(top), 0, 0)
            gravity = Gravity.START
        }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    override fun onStop() {
        mainHandler.removeCallbacks(inactivityLock)
        // Drop the unlocked address from memory whenever the app leaves the foreground.
        unlockedAddress = null
        passwordGateShown = false
        appwriteWalletJwt = null
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        if (::content.isInitialized && runCatching { NativeWalletCore.hasWallet(this) }.getOrDefault(false) && unlockedAddress == null) {
            render()
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(inactivityLock)
        pendingEncryptedBackup?.fill(0)
        pendingEncryptedBackup = null
        unlockedAddress = null
        appwriteWalletJwt = null
        rpcExecutor.shutdownNow()
        walletCryptoExecutor.shutdownNow()
        heroImageExecutor.shutdownNow()
        super.onDestroy()
    }
}
