package com.fundb.mining

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Synchronizes public wallet addresses through the already-authenticated FundB
 * Appwrite WebView session. Session cookies and public addresses stay in memory;
 * no seed phrase, private key, password or signing request is sent.
 */
internal object AppwriteWalletLinkSync {
    private const val ENDPOINT = "https://nyc.cloud.appwrite.io/v1/account/prefs"
    private const val APPWRITE_HOST = "https://nyc.cloud.appwrite.io"
    private const val PROJECT_ID = "6aedc1580001af2161b0"
    private const val MAX_RESPONSE_BYTES = 64 * 1024

    data class Links(
        val nativeAddress: String?,
        val externalAddress: String?
    )

    fun readLinks(context: Context, jwt: String? = null): Links {
        val prefs = requestPrefs(context, null, jwt)
        return Links(
            nativeAddress = readAddress(prefs.optJSONObject("fundbNativeWallet")),
            externalAddress = readAddress(prefs.optJSONObject("fundbExternalWallet"))
        )
    }

    fun linkNativeAddress(context: Context, address: String, jwt: String? = null): Links {
        require(isAddress(address)) { "Invalid public wallet address" }
        val prefs = requestPrefs(context, null, jwt)
        val native = JSONObject()
            .put("address", address.lowercase())
            .put("chainId", 97)
            .put("network", "BNB Smart Chain Testnet")
            .put("linkedAt", System.currentTimeMillis())
        prefs.put("fundbNativeWallet", native)
        requestPrefs(context, prefs, jwt)

        // Do not report a successful cross-platform link based only on the
        // PATCH response. Read the authenticated preference back and verify
        // that Appwrite persisted the exact public address on the expected chain.
        val verifiedPrefs = requestPrefs(context, null, jwt)
        val verifiedNative = verifiedPrefs.optJSONObject("fundbNativeWallet")
        val verifiedAddress = readAddress(verifiedNative)
        check(verifiedAddress.equals(address.lowercase(), ignoreCase = true)) {
            "FundB accepted the wallet-link update but could not verify the saved address. Retry the sync; no wallet keys were sent."
        }
        return Links(
            nativeAddress = verifiedAddress,
            externalAddress = readAddress(verifiedPrefs.optJSONObject("fundbExternalWallet"))
        )
    }

    private fun requestPrefs(context: Context, update: JSONObject?, jwt: String?): JSONObject {
        val cookies = if (jwt.isNullOrBlank()) {
            CookieManager.getInstance().getCookie(APPWRITE_HOST)
                ?: throw IllegalStateException("No active FundB Appwrite session. Sign in to FundB inside the app, then retry.")
        } else null
        if (jwt.isNullOrBlank() && cookies.orEmpty().split(';').none { it.trim().startsWith("a_session_$PROJECT_ID=") }) {
            throw IllegalStateException("Your FundB sign-in session is not available to the wallet. Return to FundB, sign in, and retry.")
        }

        val connection = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = if (update == null) "GET" else "PATCH"
            connectTimeout = 12_000
            readTimeout = 12_000
            setRequestProperty("X-Appwrite-Project", PROJECT_ID)
            setRequestProperty("Accept", "application/json")
            if (!jwt.isNullOrBlank()) setRequestProperty("X-Appwrite-JWT", jwt)
            else setRequestProperty("Cookie", cookies)
            if (update != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (update != null) {
                val body = JSONObject().put("prefs", update).toString().toByteArray(Charsets.UTF_8)
                connection.outputStream.use { it.write(body) }
                body.fill(0)
            }
            val code = connection.responseCode
            if (code !in 200..299) {
                val message = if (code == 401) "FundB sign-in has expired. Sign in again and retry."
                    else "FundB could not synchronize wallet links (Appwrite HTTP $code). No wallet keys were sent."
                throw IllegalStateException(message)
            }
            // The PATCH response is not needed; do not read or retain the full account payload.
            if (update != null) return JSONObject()
            val response = connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("Appwrite wallet preferences response is too large")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray().toString(Charsets.UTF_8)
                } finally { buffer.fill(0) }
            }
            return if (response.isBlank()) JSONObject() else JSONObject(response)
        } finally {
            connection.disconnect()
        }
    }

    private fun readAddress(value: JSONObject?): String? {
        // A syntactically valid address linked on another network must never
        // be presented as a supported FundB BNB Smart Chain Testnet wallet.
        if (value?.optInt("chainId", -1) != 97) return null
        val address = value.optString("address")?.takeIf { isAddress(it) } ?: return null
        return address.lowercase()
    }

    private fun isAddress(value: String): Boolean =
        value.matches(Regex("^0x[0-9a-fA-F]{40}$"))
}
