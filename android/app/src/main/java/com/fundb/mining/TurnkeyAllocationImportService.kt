package com.fundb.mining

import com.turnkey.crypto.encryptWalletToBundle
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Imports only the designated SafePal allocation wallet into the existing Turnkey
 * organization. Recovery words are encrypted locally with Turnkey's signed import
 * bundle; Cloudflare receives only the encrypted bundle and the FundB session JWT.
 */
internal object TurnkeyAllocationImportService {
    private const val BASE_URL = "https://fundbturnkeystaging.luckyutu9.workers.dev"
    private const val ORIGIN = "https://fundb-secure-mining-staging.fundb-mining-website.pages.dev"
    private const val CHECK = "fundb-staging-turnkey-allocation-import"
    private const val MAX_RESPONSE_BYTES = 32 * 1024

    data class RegistrationResult(
        val registered: Boolean,
        val alreadyRegistered: Boolean,
        val address: String,
        val status: String
    )

    fun register(appwriteJwt: String, recoveryPhrase: String): RegistrationResult {
        require(appwriteJwt.length in 20..4096) { "FundB sign-in session is unavailable. Sign in again and retry." }

        val challenge = post("/__allocation-import-init", appwriteJwt, JSONObject().put("check", CHECK))
        if (challenge.optBoolean("registered") || challenge.optBoolean("alreadyRegistered")) {
            val address = challenge.optString("address")
            check(address.equals(FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT, ignoreCase = true)) {
                "Turnkey reported a different allocation address. No payout was enabled."
            }
            return RegistrationResult(true, true, address, "Already registered")
        }

        val organizationId = challenge.optString("organizationId").trim()
        val userId = challenge.optString("userId").trim()
        val importBundle = challenge.optString("importBundle")
        check(organizationId.isNotBlank() && userId.isNotBlank() && importBundle.isNotBlank()) {
            challenge.optString("error").ifBlank { "Turnkey did not prepare a secure import challenge." }
        }

        // HPKE encryption verifies the signed Turnkey enclave bundle before encrypting.
        // No recovery phrase or plaintext private key is included in any HTTP request.
        val encryptedBundle = encryptWalletToBundle(
            mnemonic = recoveryPhrase,
            importBundle = importBundle,
            userId = userId,
            organizationId = organizationId,
            dangerouslyOverrideSignerPublicKey = null
        )

        val completion = post(
            "/__allocation-import-complete",
            appwriteJwt,
            JSONObject()
                .put("check", CHECK)
                .put("encryptedBundle", encryptedBundle)
        )
        val address = completion.optString("address")
        check(completion.optBoolean("registered") &&
            address.equals(FundBWalletRoles.SAFEPAL_ALLOCATION_PAYOUT, ignoreCase = true)) {
            completion.optString("error").ifBlank {
                "Turnkey did not independently confirm the SafePal allocation address."
            }
        }
        check(!completion.optBoolean("payoutsEnabled") && !completion.optBoolean("signingEnabled", true)) {
            "Unexpected payout state. Payouts remain locked pending separate verification."
        }
        return RegistrationResult(true, false, address, "Registered and independently matched")
    }

    private fun post(path: String, appwriteJwt: String, body: JSONObject): JSONObject {
        val connection = (URL(BASE_URL + path).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 35_000
            instanceFollowRedirects = false
            doOutput = true
            setRequestProperty("Origin", ORIGIN)
            setRequestProperty("Authorization", "Bearer $appwriteJwt")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
        }
        val requestBytes = body.toString().toByteArray(Charsets.UTF_8)
        try {
            connection.outputStream.use { it.write(requestBytes) }
        } finally {
            requestBytes.fill(0)
        }

        return try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val responseBytes = stream?.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (output.size() + count > MAX_RESPONSE_BYTES) {
                            throw IllegalStateException("Turnkey import response exceeded the safety limit.")
                        }
                        output.write(buffer, 0, count)
                    }
                    output.toByteArray()
                } finally {
                    buffer.fill(0)
                }
            } ?: throw IllegalStateException("Turnkey import service returned no response.")

            try {
                val response = JSONObject(responseBytes.toString(Charsets.UTF_8))
                if (status !in 200..299 || !response.optBoolean("ok")) {
                    val message = response.optString("error").ifBlank {
                        "SafePal allocation registration was not completed (HTTP $status)."
                    }
                    val activityStatus = response.optString("status")
                    val approvalNote = if (response.optBoolean("pending")) {
                        " Turnkey approval is still required" +
                            activityStatus.takeIf { it.isNotBlank() }?.let { " ($it)." }.orEmpty()
                    } else ""
                    throw IllegalStateException(message + approvalNote)
                }
                response
            } finally {
                responseBytes.fill(0)
            }
        } finally {
            connection.disconnect()
        }
    }
}
