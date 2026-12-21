package com.fundb.mining

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Authenticates the staging Turnkey service through FundB's existing Appwrite
 * user session. The request contains only the short-lived Appwrite JWT and a
 * fixed read-only check identifier; wallet addresses and key material are never sent.
 */
internal object TurnkeyReadOnlyService {
    private const val ENDPOINT = "https://fundbturnkeystaging.luckyutu9.workers.dev/turnkey/verify-native"
    private const val REQUEST_BODY = """{"check":"fundb-staging-turnkey-readonly"}"""
    private const val MAX_RESPONSE_BYTES = 8 * 1024

    fun verify(appwriteJwt: String) {
        require(appwriteJwt.length in 20..4096) { "A valid FundB sign-in session is required" }

        val connection = (URL(ENDPOINT).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 12_000
            instanceFollowRedirects = false
            doOutput = true
            setRequestProperty("Authorization", "Bearer $appwriteJwt")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
        }

        try {
            val requestBytes = REQUEST_BODY.toByteArray(Charsets.UTF_8)
            try {
                connection.outputStream.use { it.write(requestBytes) }
            } finally {
                requestBytes.fill(0)
            }

            val status = connection.responseCode
            if (status !in 200..299) {
                throw IllegalStateException(
                    if (status == 401) "FundB sign-in session is invalid or expired"
                    else "Read-only service verification failed"
                )
            }

            val responseBytes = connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("Read-only service response is too large")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally {
                    buffer.fill(0)
                }
            }

            try {
                val response = JSONObject(responseBytes.toString(Charsets.UTF_8))
                check(
                    response.optBoolean("ok") &&
                        response.optBoolean("authenticated") &&
                        response.optBoolean("readOnly")
                ) { "Turnkey read-only authentication was not confirmed" }
            } finally {
                responseBytes.fill(0)
            }
        } finally {
            connection.disconnect()
        }
    }
}
