package com.fundb.mining

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Bundle
import android.net.Uri
import android.view.View
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.google.android.gms.ads.FullScreenContentCallback
import org.json.JSONTokener

/**
 * Thin Android host for the existing FundB PWA.
 *
 * The preview build includes a native Google test rewarded-ad control only.
 * It deliberately does not credit points or start mining. A production reward
 * flow requires server-side verification and an approved, policy-compliant
 * reward programme before any user balance can be changed.
 *
 * Security boundaries:
 * - Only the configured HTTPS FundB Pages host is rendered in this WebView.
 * - No JavaScript bridge is exposed to the web page.
 * - External links are handed to Android's browser.
 * - SSL certificate errors are always cancelled.
 * - Wallet keys stay in the separate native WalletActivity; no JavaScript bridge is exposed.
 */
class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var progress: ProgressBar
    private lateinit var status: TextView
    private var rewardedAd: RewardedAd? = null
    private var adStatus: TextView? = null
    private var testAdButton: Button? = null
    private var pendingWalletOpen = false

    private val appHost = "fundb-secure-mining-staging.fundb-mining-website.pages.dev"
    private val appUrl = "https://$appHost/"

    // Google's official sample rewarded-ad unit. Never replace with a live unit for testing.
    private val testRewardedAdUnitId = "ca-app-pub-3940256099942544/5224354917"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(android.graphics.Color.rgb(12, 12, 12))
        }
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal)
        status = TextView(this).apply {
            text = "Connecting securely to FundB Mining…"
            setTextColor(android.graphics.Color.WHITE)
            setPadding(24, 18, 24, 18)
            visibility = View.GONE
        }
        webView = WebView(this)
        root.addView(progress, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 4
        ))
        root.addView(status)
        // Keep native wallet onboarding one tap away; recovery material never enters the WebView.
        val walletShortcut = Button(this).apply {
            text = "Open secure wallet · create / restore"
            isAllCaps = false
            setTextColor(android.graphics.Color.WHITE)
            backgroundTintList = android.content.res.ColorStateList.valueOf(android.graphics.Color.rgb(35, 88, 67))
            setOnClickListener {
                webView.evaluateJavascript("typeof window.__fundbPrepareNativeWalletOpen === 'function'") { available ->
                    if (available == "true") {
                        webView.evaluateJavascript("window.__fundbPrepareNativeWalletOpen()") { }
                    } else {
                        AppwriteWalletJwtHandoff.store(null)
                        startActivity(Intent(this@MainActivity, WalletActivity::class.java))
                    }
                }
            }
        }
        root.addView(walletShortcut, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            leftMargin = 16
            rightMargin = 16
            topMargin = 6
            bottomMargin = 8
        })
        // Test-only UI is present in debug APKs, never in release builds.
        if (BuildConfig.DEBUG) {
            val testPanel = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(16, 8, 16, 10)
                setBackgroundColor(android.graphics.Color.rgb(24, 24, 24))
            }
            adStatus = TextView(this).apply {
                text = "FUNDB ADMOB TEST — DEBUG BUILD"
                setTextColor(android.graphics.Color.LTGRAY)
                textSize = 12f
                setPadding(4, 2, 4, 8)
            }
            testAdButton = Button(this).apply {
                text = "Load Google test rewarded ad"
                isEnabled = false
                setOnClickListener { showTestRewardedAd() }
            }
            testPanel.addView(adStatus)
            testPanel.addView(testAdButton)
            root.addView(testPanel, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ))
        }

        root.addView(webView, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ))




        setContentView(root)

        webView.settings.apply {
            userAgentString = "$userAgentString FundBAndroidApp"
            javaScriptEnabled = true // Required by the existing PWA UI.
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                return handleWebNavigation(request.url)
            }

            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                return handleWebNavigation(Uri.parse(url))
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                progress.visibility = View.VISIBLE
                status.visibility = View.GONE
            }

            override fun onPageFinished(view: WebView, url: String?) {
                progress.visibility = View.GONE
                if (pendingWalletOpen) {
                    pendingWalletOpen = false
                    view.evaluateJavascript("window.__fundbPrepareNativeWalletOpen?.()") { }
                }
            }

            override fun onReceivedSslError(
                view: WebView,
                handler: SslErrorHandler,
                error: android.net.http.SslError
            ) {
                handler.cancel()
                showConnectionError("Secure connection could not be verified. Please try again later.")
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (request.isForMainFrame) {
                    showConnectionError("FundB could not load. Check your internet connection and retry.")
                }
            }
        }

        if (savedInstanceState == null) {
            webView.loadUrl(appUrl)
            // The website's public custom-scheme link carries routing only.
            // Never accept recovery material or signing data through a deep link.
            intent?.data?.let { uri ->
                if (isNativeWalletUri(uri, appHost)) pendingWalletOpen = true
            }
        } else {
            webView.restoreState(savedInstanceState)
        }

        MobileAds.initialize(this) {
            if (BuildConfig.DEBUG) {
                runOnUiThread {
                    adStatus?.text = "AdMob SDK initialized. Loading Google's test rewarded ad…"
                    loadTestRewardedAd()
                }
            }
        }
    }


    private fun handleWebNavigation(uri: Uri): Boolean {
        if (isNativeWalletUri(uri, appHost)) {
            // Website cards and menu items can use the native deep link directly.
            // If the PWA has not prepared its one-use Appwrite JWT yet, ask the
            // existing authenticated PWA helper to prepare it before routing.
            // The helper then navigates to this same URI a second time; at that
            // point the JWT is ready and is consumed exactly once below.
            webView.evaluateJavascript(
                "(function(){if(typeof window.__fundbWalletLinkJwt==='string'&&window.__fundbWalletLinkJwt.length>=20)return 'ready';if(typeof window.__fundbPrepareNativeWalletOpen==='function')return 'prepare';return 'unavailable';})()"
            ) { state ->
                when (state) {
                    "\"ready\"" -> launchNativeWalletWithSession()
                    "\"prepare\"" -> webView.evaluateJavascript(
                        "window.__fundbPrepareNativeWalletOpen()"
                    ) { }
                    else -> launchNativeWalletWithSession()
                }
            }
            return true
        }
        val isTrustedAppHttps = uri.scheme == "https" && uri.host == appHost
        if (isTrustedAppHttps) return false
        if (uri.scheme == "https" || uri.scheme == "http") {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        }
        return true
    }

    /** Read and immediately clear the short-lived JWT prepared by the signed-in PWA. */
    private fun launchNativeWalletWithSession() {
        webView.evaluateJavascript(
            "(function(){var jwt=window.__fundbWalletLinkJwt||null;window.__fundbWalletLinkJwt=null;return jwt;})()"
        ) { encoded ->
            val jwt = runCatching { JSONTokener(encoded).nextValue() as? String }.getOrNull()
            AppwriteWalletJwtHandoff.store(jwt)
            startActivity(Intent(this, WalletActivity::class.java))
        }
    }

    private fun loadTestRewardedAd() {
        if (!BuildConfig.DEBUG) return
        testAdButton?.isEnabled = false
        adStatus?.text = "Loading Google's test rewarded ad…"
        RewardedAd.load(
            this,
            testRewardedAdUnitId,
            AdRequest.Builder().build(),
            object : RewardedAdLoadCallback() {
                override fun onAdLoaded(ad: RewardedAd) {
                    rewardedAd = ad
                    adStatus?.text = "Test ad ready. Watching it will NOT add FundB points."
                    testAdButton?.text = "Show test rewarded ad"
                    testAdButton?.isEnabled = true
                    ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                        override fun onAdDismissedFullScreenContent() {
                            rewardedAd = null
                            testAdButton?.isEnabled = false
                            testAdButton?.text = "Load test rewarded ad"
                            loadTestRewardedAd()
                        }

                        override fun onAdFailedToShowFullScreenContent(error: com.google.android.gms.ads.AdError) {
                            rewardedAd = null
                            adStatus?.text = "Test ad could not be shown: ${error.message}"
                            testAdButton?.isEnabled = false
                            testAdButton?.text = "Retry test rewarded ad"
                            testAdButton?.setOnClickListener { loadTestRewardedAd() }
                        }
                    }
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    rewardedAd = null
                    adStatus?.text = "Test ad not ready: ${error.message}. Check internet and retry."
                    testAdButton?.text = "Retry loading test ad"
                    testAdButton?.isEnabled = true
                    testAdButton?.setOnClickListener { loadTestRewardedAd() }
                }
            }
        )
    }

    private fun showTestRewardedAd() {
        val ad = rewardedAd
        if (ad == null) {
            loadTestRewardedAd()
            return
        }
        testAdButton?.isEnabled = false
        ad.show(this) {
            // Intentionally no points, wallet balance, or mining credit in preview.
            adStatus?.text = "Google test reward callback received. No FundB points were credited."
        }
    }

    private fun showConnectionError(message: String) {
        progress.visibility = View.GONE
        status.text = "$message\n\nReopen FundB Mining to retry."
        status.visibility = View.VISIBLE
    }

    @Deprecated("Use system back navigation when migrating to AndroidX")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }
}


/** One-use, in-process handoff for the short-lived Appwrite user JWT. */
internal object AppwriteWalletJwtHandoff {
    @Volatile private var pending: String? = null

    @Synchronized fun store(value: String?) {
        pending = value
    }

    @Synchronized fun consume(): String? {
        val value = pending
        pending = null
        return value
    }
}

/**
 * Accept only the explicit native-wallet route or the staging HTTPS
 * compatibility route. Arbitrary external URLs cannot launch WalletActivity.
 */
internal fun isNativeWalletUri(uri: Uri, appHost: String): Boolean {
    val scheme = uri.scheme ?: return false
    val host = uri.host ?: return false
    return (scheme.equals("fundb-wallet", ignoreCase = true) &&
        host.equals("open", ignoreCase = true) &&
        uri.path.isNullOrEmpty()) ||
        (scheme.equals("https", ignoreCase = true) &&
            host.equals(appHost, ignoreCase = true) &&
            uri.getQueryParameter("fundb_native_wallet") == "1")
}
