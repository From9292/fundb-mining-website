package com.fundb.mining

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal data class WalletProfile(val id: String, val name: String)

/** Stores only profile identifiers and labels; each profile's seed remains in its own encrypted vault. */
internal class WalletProfileStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Synchronized
    fun profiles(): List<WalletProfile> {
        val storedIds = prefs.getStringSet(PROFILES, null)?.toList().orEmpty()
        val ids = (storedIds + PRIMARY_ID).distinct()
        if (storedIds.isEmpty() || PRIMARY_ID !in storedIds) {
            prefs.edit().putStringSet(PROFILES, ids.toSet()).putString(NAME_PREFIX + PRIMARY_ID, "Primary wallet").apply()
        }
        return ids.sortedWith(compareBy<String> { if (it == PRIMARY_ID) 0 else 1 }.thenBy { it })
            .map { id -> WalletProfile(id, prefs.getString(NAME_PREFIX + id, null) ?: if (id == PRIMARY_ID) "Primary wallet" else "Wallet") }
    }

    @Synchronized
    fun activeId(): String {
        val available = profiles().map { it.id }.toSet()
        val selected = prefs.getString(ACTIVE, PRIMARY_ID)
        return if (selected != null && selected in available) selected else PRIMARY_ID.also {
            prefs.edit().putString(ACTIVE, it).apply()
        }
    }

    @Synchronized
    fun select(id: String) {
        require(profiles().any { it.id == id }) { "Wallet profile does not exist" }
        check(prefs.edit().putString(ACTIVE, id).commit()) { "Wallet selection could not be saved" }
    }

    @Synchronized
    fun create(name: String): WalletProfile {
        val current = profiles()
        require(current.size < MAX_PROFILES) { "FundB supports up to five local wallet profiles on this device" }
        val cleanName = name.trim().take(MAX_NAME_LENGTH)
        require(cleanName.isNotBlank()) { "Wallet name cannot be empty" }
        val id = UUID.randomUUID().toString().replace("-", "")
        val updated = current.map { it.id }.toMutableSet().apply { add(id) }
        check(prefs.edit().putStringSet(PROFILES, updated).putString(NAME_PREFIX + id, cleanName).putString(ACTIVE, id).commit()) {
            "New wallet profile could not be saved"
        }
        return WalletProfile(id, cleanName)
    }

    @Synchronized
    fun rename(id: String, name: String) {
        require(profiles().any { it.id == id }) { "Wallet profile does not exist" }
        val cleanName = name.trim().take(MAX_NAME_LENGTH)
        require(cleanName.isNotBlank()) { "Wallet name cannot be empty" }
        check(prefs.edit().putString(NAME_PREFIX + id, cleanName).commit()) { "Wallet name could not be saved" }
    }

    private companion object {
        const val PREFS = "fundb_wallet_profiles_v1"
        const val PROFILES = "profile_ids"
        const val ACTIVE = "active_profile"
        const val NAME_PREFIX = "profile_name_"
        const val PRIMARY_ID = "primary"
        const val MAX_PROFILES = 5
        const val MAX_NAME_LENGTH = 32
    }
}
