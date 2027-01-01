package com.fundb.mining

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Public, read-only Turnkey Auth Proxy configuration check. Contains no credentials. */
internal object TurnkeyAuthProxyConfigService {
    private const val ENDPOINT = "https://authproxy.turnkey.com/v1/wallet_kit_config"
    private const val CONFIG_ID = "a53dc75c-9bce-46f7-bb39-116945366b0f"
    private const val MAX_RESPONSE_BYTES = 16 * 1024

    fun verifyConfiguration(): String {
        val connection = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 20_000
            instanceFollowRedirects = false
            doOutput = true
            setRequestProperty("X-Auth-Proxy-Config-Id", CONFIG_ID)
            setRequestProperty("Origin", "https://fundb-secure-mining-staging.fundb-mining-website.pages.dev")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
        }
        return try {
            val request = "{}".toByteArray(Charsets.UTF_8)
            try { connection.outputStream.use { it.write(request) } }
            finally { request.fill(0) }
            val status = connection.responseCode
            if (status !in 200..299) throw IllegalStateException("Turnkey Auth Proxy rejected the configuration (HTTP " + status + ")")
            val bytes = connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) throw IllegalStateException("Turnkey configuration response is too large")
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally { buffer.fill(0) }
            }
            try {
                val response = JSONObject(bytes.toString(Charsets.UTF_8))
                val organizationId = response.optString("organizationId").trim()
                check(organizationId.isNotBlank()) { "Turnkey returned no organization ID" }
                val providers = response.optJSONArray("enabledProviders") ?: throw IllegalStateException("Turnkey returned no enabled authentication providers")
                val enabled = (0 until providers.length()).map { providers.optString(it) }.filter { it.isNotBlank() }
                check(enabled.isNotEmpty()) { "No authentication providers are enabled in this Auth Proxy configuration" }
                "CONFIGURATION VALID · organization " + organizationId + " · providers " + enabled.joinToString() + ". Wallet import and payouts are not enabled by this check."
            } finally { bytes.fill(0) }
        } finally { connection.disconnect() }
    }
}
