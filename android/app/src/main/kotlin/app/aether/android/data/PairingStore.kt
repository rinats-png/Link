package app.aether.android.data

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.Base64

/**
 * The paired laptop. [key] is the device key in clear text; it only ever lives in memory (and never in [toString]).
 * [hosts] are the addresses to try: those the laptop reported last, then the QR code's ([qrHosts]) as fallback.
 */
data class Pairing(
    val name: String,
    val hosts: List<String>,
    val port: Int,
    val fingerprint: String,
    val key: String,
    val lastHost: String? = null,
    val qrHosts: List<String> = hosts,
) {
    /** Addresses to try: the last one that worked first, then [hosts] in order (home network before Tailscale). */
    val tryOrder: List<String> get() = listOfNotNull(lastHost?.takeIf { it in hosts }) + hosts.filter { it != lastHost }

    override fun toString() = "Pairing(name=$name, hosts=$hosts, port=$port, fingerprint=$fingerprint, lastHost=$lastHost)"
}

/** Encrypts the device key at rest. On the phone: AES-GCM with a key from the Android Keystore ([KeystoreCipher]). */
interface KeyCipher {
    fun encrypt(plain: ByteArray): ByteArray
    fun decrypt(sealed: ByteArray): ByteArray
    /** Forgets the wrapping key, so any copy of the sealed bytes is useless. */
    fun destroy()
}

/**
 * Pairing data in DataStore: fingerprint, addresses, port, name in clear, the device key only sealed by [cipher].
 * A key that cannot be opened any more (Keystore reset, restored backup) reads as "not paired".
 */
class PairingStore(private val store: DataStore<Preferences>, private val cipher: KeyCipher) {
    private object K {
        val name = stringPreferencesKey("name")
        val hosts = stringPreferencesKey("hosts")
        val qrHosts = stringPreferencesKey("qrHosts")
        val port = intPreferencesKey("port")
        val fingerprint = stringPreferencesKey("fingerprint")
        val sealedKey = stringPreferencesKey("key")
        val lastHost = stringPreferencesKey("lastHost")
        val keepAlive = booleanPreferencesKey("keepAlive")
    }

    val pairing: Flow<Pairing?> = store.data.map { p -> read(p) }.distinctUntilChanged()
    val keepAlive: Flow<Boolean> = store.data.map { it[K.keepAlive] ?: false }.distinctUntilChanged()

    suspend fun current(): Pairing? = pairing.first()

    private fun read(p: Preferences): Pairing? {
        val sealed = p[K.sealedKey] ?: return null
        val key = runCatching { String(cipher.decrypt(Base64.getDecoder().decode(sealed)), Charsets.UTF_8) }.getOrNull() ?: return null
        val hosts = p[K.hosts].orEmpty().split(',').filter { it.isNotEmpty() }
        return Pairing(
            name = p[K.name] ?: "Laptop",
            hosts = hosts,
            port = p[K.port] ?: return null,
            fingerprint = p[K.fingerprint] ?: return null,
            key = key,
            lastHost = p[K.lastHost],
            qrHosts = p[K.qrHosts]?.split(',')?.filter { it.isNotEmpty() } ?: hosts,
        )
    }

    suspend fun save(pairing: Pairing) {
        val sealed = Base64.getEncoder().encodeToString(cipher.encrypt(pairing.key.toByteArray(Charsets.UTF_8)))
        store.edit {
            it[K.name] = pairing.name
            it[K.hosts] = pairing.hosts.joinToString(",")
            it[K.qrHosts] = pairing.qrHosts.joinToString(",")
            it[K.port] = pairing.port
            it[K.fingerprint] = pairing.fingerprint
            it[K.sealedKey] = sealed
            if (pairing.lastHost != null) it[K.lastHost] = pairing.lastHost else it.remove(K.lastHost)
        }
    }

    suspend fun setLastHost(host: String) {
        store.edit { it[K.lastHost] = host }
    }

    suspend fun setHosts(hosts: List<String>) {
        store.edit { it[K.hosts] = hosts.joinToString(",") }
    }

    suspend fun setKeepAlive(on: Boolean) {
        store.edit { it[K.keepAlive] = on }
    }

    /** Unpairing: everything goes, the wrapping key included. */
    suspend fun clear() {
        store.edit { it.clear() }
        runCatching { cipher.destroy() }
    }
}
