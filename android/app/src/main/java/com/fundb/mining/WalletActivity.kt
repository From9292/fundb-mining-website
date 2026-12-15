package com.fundb.mining

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Native FundB wallet area.
 *
 * This first native screen is intentionally read-only. It proves the Android
 * navigation boundary and presents the correct network/security status, but
 * it does not generate, import, store, display, or sign with wallet secrets.
 */
class WalletActivity : Activity() {
    private val screenBackground = Color.rgb(12, 16, 19)
    private val panel = Color.rgb(25, 32, 36)
    private val gold = Color.rgb(240, 198, 111)
    private val muted = Color.rgb(184, 194, 198)
    private val white = Color.rgb(245, 247, 246)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = screenBackground
        window.navigationBarColor = screenBackground

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(24))
            setBackgroundColor(screenBackground)
        }
        val scroll = ScrollView(this).apply {
            addView(content)
            isFillViewport = true
        }

        content.addView(makeText("FUNDB  /  SECURE WALLET", 12f, gold, true))
        content.addView(makeText("Your wallet space", 28f, white, true, 12))
        content.addView(makeText(
            "A native wallet area inside your existing FundB Mining app.",
            15f, muted, false, 8
        ))

        val networkCard = makeCard()
        networkCard.addView(makeText("NETWORK", 11f, gold, true))
        networkCard.addView(makeText("BNB Smart Chain Testnet", 19f, white, true, 10))
        networkCard.addView(makeText("Chain ID: 97", 14f, muted, false, 6))
        networkCard.addView(makeText(
            "Testnet only · no market price or cash value",
            13f, muted, false, 6
        ))
        addCard(content, networkCard, 24)

        val statusCard = makeCard()
        statusCard.addView(makeText("WALLET STATUS", 11f, gold, true))
        statusCard.addView(makeText("Wallet setup is not enabled yet", 18f, white, true, 10))
        statusCard.addView(makeText(
            "The native wallet screen is connected, but key creation, recovery, receive addresses, balances and transactions are still locked pending security review and device testing.",
            14f, muted, false, 8
        ))
        addCard(content, statusCard, 14)

        val actionsCard = makeCard()
        actionsCard.addView(makeText("WALLET SERVICES", 11f, gold, true))
        addDisabledAction(actionsCard, "Create a wallet", "Disabled until key storage and recovery are reviewed")
        addDisabledAction(actionsCard, "Import recovery phrase", "Never enter a recovery phrase into the website")
        addDisabledAction(actionsCard, "Receive FUNDB", "No verified deposit address is available")
        addDisabledAction(actionsCard, "Send assets", "Transaction signing and broadcasting are disabled")
        addDisabledAction(actionsCard, "Transaction activity", "No live transaction service is connected")
        addCard(content, actionsCard, 14)

        val warning = makeCard().apply {
            setBackgroundColor(Color.rgb(43, 35, 23))
        }
        warning.addView(makeText("IMPORTANT SECURITY NOTICE", 11f, gold, true))
        warning.addView(makeText(
            "Do not send BNB, FUNDB or any other asset to an address claiming to belong to this FundB wallet. This screen does not yet create or control a wallet. Your existing Rabby wallet and its recovery phrase are separate; never share its secret phrase with FundB or anyone else.",
            14f, white, false, 9
        ))
        addCard(content, warning, 14)

        val back = Button(this).apply {
            text = "Return to FundB Mining"
            setTextColor(Color.BLACK)
            setBackgroundColor(gold)
            textSize = 15f
            setOnClickListener { finish() }
        }
        content.addView(back, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        ).apply { topMargin = dp(20) })

        setContentView(scroll)
    }

    private fun addDisabledAction(parent: LinearLayout, title: String, detail: String) {
        val item = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            setBackgroundColor(Color.rgb(31, 39, 43))
            alpha = 0.72f
            isEnabled = false
        }
        item.addView(makeText(title, 15f, white, true))
        item.addView(makeText(detail, 12f, muted, false, 4))
        parent.addView(item, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(8) })
    }

    private fun makeCard(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(16), dp(16), dp(16))
        setBackgroundColor(panel)
    }

    private fun addCard(parent: LinearLayout, child: LinearLayout, top: Int) {
        parent.addView(child, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(top) })
    }

    private fun makeText(
        value: String,
        size: Float,
        color: Int,
        bold: Boolean,
        top: Int = 0
    ): TextView = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(color)
        if (bold) setTypeface(typeface, Typeface.BOLD)
        if (top > 0) setPadding(0, dp(top), 0, 0)
        gravity = Gravity.START
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()
}
