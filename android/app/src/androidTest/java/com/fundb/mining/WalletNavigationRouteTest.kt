package com.fundb.mining

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Regression coverage for the website-to-native-wallet hand-off on device. */
@RunWith(AndroidJUnit4::class)
class WalletNavigationRouteTest {
    private val appHost = "fundb-secure-mining-staging.fundb-mining-website.pages.dev"

    @Test
    fun acceptsDedicatedWalletScheme() {
        assertTrue(isNativeWalletUri(Uri.parse("fundb-wallet://open"), appHost))
    }

    @Test
    fun acceptsLegacyStagingHttpsRouteDuringRollout() {
        assertTrue(isNativeWalletUri(
            Uri.parse("https://$appHost/?fundb_native_wallet=1"),
            appHost
        ))
    }

    @Test
    fun rejectsUntrustedHostsAndSchemes() {
        assertFalse(isNativeWalletUri(Uri.parse("https://example.com/?fundb_native_wallet=1"), appHost))
        assertFalse(isNativeWalletUri(Uri.parse("http://$appHost/?fundb_native_wallet=1"), appHost))
        assertFalse(isNativeWalletUri(Uri.parse("fundb-wallet://other"), appHost))
    }

    @Test
    fun normalStagingPageRemainsInWebView() {
        assertFalse(isNativeWalletUri(Uri.parse("https://$appHost/"), appHost))
    }
}
