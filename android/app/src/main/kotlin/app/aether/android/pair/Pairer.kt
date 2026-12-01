package app.aether.android.pair

import app.aether.android.data.Pairing
import app.aether.android.data.PairingStore
import app.aether.android.net.AetherApi
import app.aether.android.net.ApiException
import app.aether.android.net.isFingerprintMismatch
import app.aether.android.net.pinnedClient
import okhttp3.OkHttpClient
import java.io.IOException
import java.util.concurrent.TimeUnit

/** A pairing attempt failed; the message is meant for the screen. */
class PairException(message: String) : Exception(message)

fun interface PairingService {
    suspend fun pair(info: PairInfo)
}

const val MsgCodeExpired = "Der Kopplungscode ist abgelaufen oder falsch. Zeig am Laptop einen neuen QR-Code an und scanne ihn."
const val MsgFingerprint = "Der Fingerabdruck des Laptops passt nicht zum QR-Code. Aus Sicherheit wurde nicht gekoppelt."
const val MsgNotReachable = "Laptop nicht erreichbar. Sind Handy und Laptop im selben WLAN oder in Tailscale, und läuft Aether?"

private val hexKey = Regex("^[0-9a-f]{64}$")

/**
 * Tries the QR code's addresses in order over the pinned HTTPS client, sends the code (`client: "android"`) and keeps
 * the device key. A fingerprint mismatch on any address wins over "not reachable": it may mean someone is in between.
 */
class Pairer(private val store: PairingStore, private val baseClient: OkHttpClient = OkHttpClient()) : PairingService {
    override suspend fun pair(info: PairInfo) {
        val client = pinnedClient(info.fingerprint, baseClient).newBuilder().connectTimeout(4, TimeUnit.SECONDS).build()
        var mismatch = false
        for (host in info.hosts) {
            try {
                val result = AetherApi(client, "https://$host:${info.port}", null).pair(info.code)
                val key = result.key?.takeIf { hexKey.matches(it) }
                    ?: throw PairException("Der Laptop hat keinen Geräte-Schlüssel geschickt. Aktualisiere Aether am Laptop.")
                store.save(Pairing(info.name, info.hosts, info.port, info.fingerprint, key, lastHost = host))
                return
            } catch (e: ApiException) {
                throw PairException(if (e.status == 401) MsgCodeExpired else e.message ?: MsgNotReachable)
            } catch (e: IOException) {
                if (isFingerprintMismatch(e)) mismatch = true
            }
        }
        throw PairException(if (mismatch) MsgFingerprint else MsgNotReachable)
    }
}
