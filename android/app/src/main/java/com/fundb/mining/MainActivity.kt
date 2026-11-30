package com.fundb.mining

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Bundle
import android.os.CountDownTimer
import android.view.Gravity
import android.widget.FrameLayout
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
 * - Wallet keys and signing are deliberately not implemented in this host.
 */
class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var splashOverlay: LinearLayout
    private lateinit var splashCountdown: TextView
    private var splashTimerFinished = false
    private var appPageLoaded = false
    private var connectionFailed = false
    private var splashTimer: CountDownTimer? = null
    private lateinit var progress: ProgressBar
    private lateinit var status: TextView
    private lateinit var retryButton: Button
    private var rewardedAd: RewardedAd? = null
    private var adStatus: TextView? = null
    private var testAdButton: Button? = null

    // Debug APKs exercise this PR's Cloudflare branch preview; release APKs
    // use the stable production origin. The WebView allowlist uses the same host.
    private val appHost = if (BuildConfig.DEBUG) {
        "fundb-guardian-live-verification.fundb-mining-website.pages.dev"
    } else {
        "fundb-production-hardening.fundb-mining-website.pages.dev"
    }
    private val appUrl = "https://$appHost/" + if (BuildConfig.DEBUG) "?fundb_preview=guardian-gate-2" else ""

    private fun isTrustedFundBUri(uri: android.net.Uri): Boolean =
        uri.scheme == "https" && uri.host == appHost &&
            (uri.port == -1 || uri.port == 443) && uri.userInfo == null

    // Google's official sample rewarded-ad unit. Never replace with a live unit for testing.
    private val testRewardedAdUnitId = "ca-app-pub-3940256099942544/5224354917"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this).apply {
            setBackgroundColor(android.graphics.Color.rgb(12, 12, 12))
        }
        val content = LinearLayout(this).apply {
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
        content.addView(progress, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 4
        ))
        content.addView(status)
        retryButton = Button(this).apply {
            text = "Retry connection"
            visibility = View.GONE
            setOnClickListener {
                visibility = View.GONE
                status.visibility = View.GONE
                progress.visibility = View.VISIBLE
                appPageLoaded = false
                connectionFailed = false
                webView.stopLoading()
                webView.loadUrl(appUrl)
            }
        }
        content.addView(retryButton)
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
            content.addView(testPanel, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ))
        }

        content.addView(webView, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ))




        root.addView(content, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ))

        splashCountdown = TextView(this).apply {
            text = "100"
            textSize = 42f
            gravity = Gravity.CENTER
            setTextColor(android.graphics.Color.rgb(255, 224, 150))
            setPadding(0, 18, 0, 0)
        }
        splashOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(28, 32, 28, 32)
            setBackgroundColor(android.graphics.Color.rgb(12, 12, 12))
            val tagline = TextView(this@MainActivity).apply {
                text = "Earn FundB Together. Powered by BNB Smart Chain."
                textSize = 22f
                gravity = Gravity.CENTER
                setTextColor(android.graphics.Color.rgb(255, 224, 150))
                setTypeface(null, android.graphics.Typeface.BOLD)
            }
            val loading = ProgressBar(this@MainActivity).apply {
                isIndeterminate = true
            }
            val loadingLabel = TextView(this@MainActivity).apply {
                text = "Loading FundB Mining…"
                textSize = 13f
                gravity = Gravity.CENTER
                setTextColor(android.graphics.Color.LTGRAY)
                setPadding(0, 18, 0, 0)
            }
            addView(tagline, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            ))
            addView(loading, LinearLayout.LayoutParams(
                54, 54
            ).apply { gravity = Gravity.CENTER; topMargin = 28 })
            addView(loadingLabel, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            ))
            addView(splashCountdown, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            ))
        }
        root.addView(splashOverlay, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ))
        setContentView(root)
        startSplashCountdown()

        webView.settings.apply {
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
                val uri = request.url
                if (isTrustedFundBUri(uri)) return false
                if (uri.scheme == "https" || uri.scheme == "http") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                }
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                progress.visibility = View.VISIBLE
                status.visibility = View.GONE
            }

            override fun onPageFinished(view: WebView, url: String?) {
                val finishedUri = runCatching { android.net.Uri.parse(url ?: "") }.getOrNull()
                if (finishedUri == null || !isTrustedFundBUri(finishedUri)) return
                progress.visibility = View.GONE
                status.visibility = View.GONE
                retryButton.visibility = View.GONE
                connectionFailed = false
                appPageLoaded = true
                hideSplashWhenReady()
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

    private fun startSplashCountdown() {
        // A short visual countdown only; it is not represented as an identity or security check.
        splashTimer = object : CountDownTimer(10_000L, 100L) {
            override fun onTick(millisUntilFinished: Long) {
                splashCountdown.text = ((millisUntilFinished + 99L) / 100L).coerceIn(0L, 100L).toString()
            }
            override fun onFinish() {
                splashCountdown.text = "0"
                splashTimerFinished = true
                hideSplashWhenReady()
            }
        }.start()
    }

    private fun hideSplashWhenReady() {
        if (splashTimerFinished && (appPageLoaded || connectionFailed) && ::splashOverlay.isInitialized) {
            splashOverlay.visibility = View.GONE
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
        appPageLoaded = false
        connectionFailed = true
        status.text = message
        status.visibility = View.VISIBLE
        retryButton.visibility = View.VISIBLE
        if (splashTimerFinished && ::splashOverlay.isInitialized) splashOverlay.visibility = View.GONE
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
        splashTimer?.cancel()
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }
}
