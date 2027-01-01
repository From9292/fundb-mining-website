package com.fundb.mining

import android.content.Context
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.action.ViewActions.closeSoftKeyboard
import androidx.test.espresso.action.ViewActions.scrollTo
import androidx.test.espresso.action.ViewActions.replaceText
import androidx.test.espresso.action.ViewActions.typeText
import androidx.test.espresso.ViewAction
import androidx.test.espresso.UiController
import android.view.View
import android.widget.EditText
import org.hamcrest.Matcher
import org.hamcrest.Matchers.not
import androidx.test.espresso.assertion.ViewAssertions.matches
import androidx.test.espresso.assertion.ViewAssertions.doesNotExist
import androidx.test.espresso.matcher.ViewMatchers.isDisplayed
import androidx.test.espresso.matcher.ViewMatchers.withHint
import androidx.test.espresso.matcher.ViewMatchers.withContentDescription
import androidx.test.espresso.matcher.ViewMatchers.withText
import androidx.test.espresso.matcher.RootMatchers.isDialog
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * End-to-end native wallet UI test. Uses a public synthetic BIP-39 fixture only;
 * never uses or requests a real user's recovery phrase.
 */
@RunWith(AndroidJUnit4::class)
class WalletActivityUiInstrumentedTest {
    private val TEST_WALLET_PIN = "246810"
    private lateinit var context: Context
    private var scenario: ActivityScenario<WalletActivity>? = null

    @Before
    fun cleanWalletState() {
        context = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext
        PasswordProtectedSeedVault(context).delete()
        EncryptedSeedVault(context).delete()
        WalletAddressStore(context).delete()
        context.getSharedPreferences("fundb_wallet_ui_preferences_v1", Context.MODE_PRIVATE).edit().clear().commit()
        // Profile selection persists across emulator tests; always reset to the primary PIN namespace.
        WalletProfileStore(context).select("primary")
        clearPrimaryPinStateForInstrumentation()
        assertEquals("primary", WalletProfileStore(context).activeId())
        assertEquals(false, FundbPinVault(context, "default").isConfigured())
    }

    @After
    fun cleanUp() {
        scenario?.close()
        scenario = null
        PasswordProtectedSeedVault(context).delete()
        EncryptedSeedVault(context).delete()
        WalletAddressStore(context).delete()
        context.getSharedPreferences("fundb_wallet_ui_preferences_v1", Context.MODE_PRIVATE).edit().clear().commit()
        // Profile selection persists across emulator tests; always reset to the primary PIN namespace.
        WalletProfileStore(context).select("primary")
        clearPrimaryPinStateForInstrumentation()
    }

    /**
     * Emulator-only test isolation: wallet tests share the primary PIN namespace.
     * Clear its verifier and Keystore key between synthetic-wallet tests so test
     * order cannot make a fresh restore unexpectedly enter the PIN-verification path.
     */
    private fun clearPrimaryPinStateForInstrumentation() {
        // Instrumentation runs against the target app process. Clear every synthetic
        // profile namespace so a prior profile-switch test cannot leave a verifier
        // that changes the next restore from PIN setup to PIN verification.
        val namespaces = WalletProfileStore(context).profiles().map { profile ->
            if (profile.id == "primary") "default" else profile.id
        }.toSet() + "default"
        val keyStore = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        namespaces.forEach { namespace ->
            context.getSharedPreferences("fundb_wallet_pin_v1_$namespace", Context.MODE_PRIVATE)
                .edit().clear().commit()
            val alias = "fundb_wallet_pin_hmac_v1_$namespace"
            if (keyStore.containsAlias(alias)) keyStore.deleteEntry(alias)
        }
        WalletProfileStore(context).select("primary")
    }

    @Test
    fun walletBalancePrivacyAndManageCryptoAreLocalAndNonDestructive() {
        val phrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val password = "test-only-wallet-passphrase-2026"
        val expectedAddress = NativeWalletCore.validateAndDeriveAddress(phrase)

        scenario = ActivityScenario.launch(WalletActivity::class.java)
        restoreSyntheticWallet(phrase, password, expectedAddress)

        onView(withText("◉  Hide balances")).perform(scrollTo(), click())
        onView(withText("◉  Reveal balances")).perform(scrollTo()).check(matches(isDisplayed()))

        onView(withText("Manage Crypto")).perform(scrollTo(), click())
        onView(withText("Show tBNB testnet gas asset")).perform(click())
        onView(withText("Show tFUNDB testnet token")).perform(click())
        onView(withText("Save")).perform(click())

        onView(withText("Both supported assets are hidden. Use Manage Crypto to restore them."))
            .perform(scrollTo())
            .check(matches(isDisplayed()))

        onView(withText("Manage Crypto")).perform(scrollTo(), click())
        onView(withText("Show tBNB testnet gas asset")).perform(click())
        onView(withText("Show tFUNDB testnet token")).perform(click())
        onView(withText("Save")).perform(click())
        onView(withText(org.hamcrest.Matchers.containsString("B  tBNB · Testnet gas"))).perform(scrollTo()).check(matches(isDisplayed()))
        onView(withText(org.hamcrest.Matchers.containsString("F  tFUNDB · FundB token"))).perform(scrollTo()).check(matches(isDisplayed()))
    }

    @Test
    fun customerWalletSurfaceDoesNotExposeInternalFeatureOrTokenomicsPanels() {
        scenario = ActivityScenario.launch(WalletActivity::class.java)

        onView(withText("How FundB Wallet Works & Tokenomics")).check(doesNotExist())
        onView(withText("FUNDB WALLET · FEATURE GUIDE & AVAILABILITY")).check(doesNotExist())
        onView(withContentDescription("Wallet settings")).check(doesNotExist())
        onView(withText("Private and secure")).check(matches(isDisplayed()))
        onView(withText("Create a new wallet")).check(matches(isDisplayed()))
        onView(withText("I already have a wallet")).check(matches(isDisplayed()))
        onView(withText("Import recovery phrase")).check(doesNotExist())
    }

    @Test
    fun inactivityLockTimeoutCanBeConfiguredWithoutChangingWalletData() {
        scenario = ActivityScenario.launch(WalletActivity::class.java)
        restoreSyntheticWallet(
            "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal",
            "test-only-wallet-passphrase-2026",
            NativeWalletCore.validateAndDeriveAddress("ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal")
        )

        onView(withContentDescription("Wallet settings")).perform(scrollTo(), click())
        onView(withText("Automatic lock timeout")).perform(click())
        onView(withText("1 minute")).inRoot(isDialog()).perform(click())

        val preferences = context.getSharedPreferences("fundb_wallet_ui_preferences_v1", Context.MODE_PRIVATE)
        val deadline = SystemClock.uptimeMillis() + 5_000
        while (preferences.getInt("inactivity_lock_minutes", 5) != 1 && SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(50)
        }
        assertEquals(1, preferences.getInt("inactivity_lock_minutes", 5))
    }

    @Test
    fun historyQuickActionOpensUnifiedHistoryWithAssetFilters() {
        val phrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val password = "test-only-wallet-passphrase-2026"
        val expectedAddress = NativeWalletCore.validateAndDeriveAddress(phrase)

        scenario = ActivityScenario.launch(WalletActivity::class.java)
        restoreSyntheticWallet(phrase, password, expectedAddress)

        onView(withContentDescription("Wallet history")).perform(scrollTo(), click())
        onView(withText("TRANSACTION HISTORY")).perform(scrollTo()).check(matches(isDisplayed()))
        onView(withContentDescription("All assets, selected filter")).perform(scrollTo()).check(matches(isDisplayed()))
        onView(withContentDescription("tBNB, filter")).perform(scrollTo(), click())
        onView(withText("NATIVE tBNB ACTIVITY")).perform(scrollTo()).check(matches(isDisplayed()))
        onView(withText("tFUNDB TOKEN ACTIVITY")).check(matches(not(isDisplayed())))
        onView(withContentDescription("All assets, filter")).perform(scrollTo(), click())
        onView(withText("NATIVE tBNB ACTIVITY")).perform(scrollTo()).check(matches(isDisplayed()))
        onView(withText("tFUNDB TOKEN ACTIVITY")).perform(scrollTo()).check(matches(isDisplayed()))
    }

    @Test
    fun sponsoredSendEntryUnlocksOnlyWithWalletAndOpensTestnetAssetForm() {
        val phrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val password = "test-only-wallet-passphrase-2026"
        val expectedAddress = NativeWalletCore.validateAndDeriveAddress(phrase)

        scenario = ActivityScenario.launch(WalletActivity::class.java)
        onView(withContentDescription("Send on BNB Smart Chain Testnet")).check(doesNotExist())

        restoreSyntheticWallet(phrase, password, expectedAddress)
        onView(withContentDescription("Send on BNB Smart Chain Testnet")).perform(scrollTo()).check(matches(androidx.test.espresso.matcher.ViewMatchers.isEnabled())).perform(click())

        onView(withText("Choose asset to send")).inRoot(isDialog()).check(matches(isDisplayed()))
        onView(withText("tFUNDB · FundB token")).inRoot(isDialog()).perform(click())
        onView(withText("Send tFUNDB · Sponsored")).inRoot(isDialog()).check(matches(isDisplayed()))
        onView(withHint("Recipient BNB Smart Chain address")).inRoot(isDialog()).check(matches(isDisplayed()))
        onView(withHint("Amount in tFUNDB")).inRoot(isDialog()).check(matches(isDisplayed()))
        onView(withHint("Wallet password (12+ characters)")).inRoot(isDialog()).check(matches(isDisplayed()))
        onView(withText("Cancel")).inRoot(isDialog()).perform(click())
    }

    @Test
    fun restoreWalletThroughScreenThenLockAndUnlockWithPassword() {
        val phrase = "ripple scissors kick mammal hire column oak again sun offer wealth tomorrow wagon turn fatal"
        val password = "test-only-wallet-passphrase-2026"
        val expectedAddress = NativeWalletCore.validateAndDeriveAddress(phrase)

        scenario = ActivityScenario.launch(WalletActivity::class.java)
        onView(withText("Private and secure")).check(matches(isDisplayed()))
        restoreSyntheticWallet(phrase, password, expectedAddress)

        onView(withContentDescription("Receive")).perform(scrollTo(), click())
        onView(withText("Receive on BNB Smart Chain")).check(matches(isDisplayed()))
        onView(withText(expectedAddress)).inRoot(isDialog()).check(matches(isDisplayed()))
        onView(withText("Close")).inRoot(isDialog()).perform(click())
        onView(withText("Lock wallet now")).perform(scrollTo(), click())

        onView(withText("Unlock secure wallet")).check(matches(isDisplayed()))
        onView(withHint("Wallet password")).perform(typeText(password))
        onView(withText("Unlock")).perform(click())

        // Password unlock is followed by the separate six-digit FundB PIN gate.
        waitForDialogTitle("Unlock FundB wallet")
        TEST_WALLET_PIN.forEach { digit ->
            onView(withContentDescription("Digit $digit")).inRoot(isDialog()).perform(click())
        }
        waitForWalletReady(expectedAddress)
        onView(withText("${expectedAddress.take(8)}…${expectedAddress.takeLast(6)}")).check(matches(isDisplayed()))
        assertEquals(expectedAddress.lowercase(), NativeWalletCore.unlock(context, password.toCharArray()).lowercase())
    }

    private fun restoreSyntheticWallet(phrase: String, password: String, expectedAddress: String) {
        // Reassert the synthetic test profile at the point of restore; other UI tests may persist a profile switch.
        WalletProfileStore(context).select("primary")
        clearPrimaryPinStateForInstrumentation()
        onView(withText("I already have a wallet")).perform(scrollTo(), click())
        onView(withHint("Enter your 12, 15, 18, 21 or 24 recovery words"))
            .perform(object : ViewAction {
                override fun getConstraints(): Matcher<View> = org.hamcrest.Matchers.instanceOf(EditText::class.java)
                override fun getDescription(): String = "set synthetic recovery phrase without invoking keyboard autocorrection"
                override fun perform(uiController: UiController, view: View) {
                    (view as EditText).setText(phrase)
                }
            })
        onView(withHint("Create wallet password (12+ characters)"))
            .perform(typeText(password))
        onView(withHint("Confirm wallet password"))
            .perform(typeText(password))
        onView(withText("Restore")).perform(closeSoftKeyboard(), click())

        // Restore completes on the wallet crypto executor; wait for its PIN dialog instead
        // of racing the asynchronous callback with Espresso's next view lookup.
        waitForDialogHint("Create six-digit FundB PIN")
        // First-time wallet unlock requires creating the device-bound FundB PIN.
        onView(withHint("Create six-digit FundB PIN")).inRoot(isDialog()).perform(typeText(TEST_WALLET_PIN))
        onView(withHint("Confirm six-digit FundB PIN")).inRoot(isDialog()).perform(typeText(TEST_WALLET_PIN))
        onView(withText("Save PIN")).inRoot(isDialog()).perform(closeSoftKeyboard(), click())
        waitForWalletReady(expectedAddress)
    }

    private fun waitForDialogTitle(title: String) {
        val deadline = SystemClock.uptimeMillis() + 30_000
        var lastError: Throwable? = null
        while (SystemClock.uptimeMillis() < deadline) {
            try {
                onView(withText(title)).inRoot(isDialog()).check(matches(isDisplayed()))
                return
            } catch (error: Throwable) {
                lastError = error
                SystemClock.sleep(200)
            }
        }
        throw AssertionError("Timed out waiting for wallet dialog title: $title", lastError)
    }

    private fun waitForDialogHint(hint: String) {
        val deadline = SystemClock.uptimeMillis() + 30_000
        var lastError: Throwable? = null
        while (SystemClock.uptimeMillis() < deadline) {
            try {
                onView(withHint(hint)).inRoot(isDialog()).check(matches(isDisplayed()))
                return
            } catch (error: Throwable) {
                lastError = error
                SystemClock.sleep(200)
            }
        }
        throw AssertionError("Timed out waiting for wallet dialog hint: $hint", lastError)
    }

    private fun waitForWalletReady(address: String) {
        val deadline = SystemClock.uptimeMillis() + 30_000
        var lastError: Throwable? = null
        while (SystemClock.uptimeMillis() < deadline) {
            try {
                onView(withText("Wallet")).perform(scrollTo()).check(matches(isDisplayed()))
                onView(withText("${address.take(8)}…${address.takeLast(6)}")).perform(scrollTo()).check(matches(isDisplayed()))
                onView(withContentDescription("Official FundB Mining dashboard logo"))
                    .perform(scrollTo()).check(matches(isDisplayed()))
                onView(withContentDescription("FundB wallet dashboard background image"))
                    .perform(scrollTo()).check(matches(isDisplayed()))
                return
            } catch (error: Throwable) {
                lastError = error
                SystemClock.sleep(250)
            }
        }
        throw AssertionError("Wallet UI did not reach the ready state within 30 seconds", lastError)
    }
}
