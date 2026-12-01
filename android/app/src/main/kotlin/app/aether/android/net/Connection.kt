package app.aether.android.net

import app.aether.android.data.Pairing
import app.aether.android.data.PairingStore
import app.aether.android.data.RemoteInfo
import app.aether.android.pair.isIpv4
import app.aether.android.pair.isTailscale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.OkHttpClient
import java.io.IOException
import java.util.concurrent.TimeUnit

/** How the phone reaches the laptop. */
enum class Route(val label: String) { Wlan("WLAN"), Tailscale("Tailscale") }

sealed interface ConnectionState {
    data object NotPaired : ConnectionState
    data object Connecting : ConnectionState
    data class Online(val host: String, val route: Route) : ConnectionState
    data class Offline(val message: String) : ConnectionState
}

const val MsgUnreachable = "Laptop nicht erreichbar"
const val MsgUnpaired = "Der Laptop kennt dieses Handy nicht mehr. Bitte neu koppeln."
const val MsgCertChanged = "Der Laptop zeigt ein anderes Zertifikat als beim Koppeln. Bitte neu koppeln."

/** How many addresses reported by the laptop the app keeps (the QR code's come on top, as fallback). */
const val MaxLearnedHosts = 8

/**
 * The addresses to try after the laptop answered with [info]: its current HTTPS addresses (IPv4 only, at most
 * [MaxLearnedHosts], in the server's order), then the QR code's. Unchanged when [info] is about another port or
 * certificate. Safe to take over: every address is still checked against the pinned fingerprint.
 */
fun learnedHosts(pairing: Pairing, info: RemoteInfo): List<String> {
    val https = info.https ?: return pairing.hosts
    if (https.port != pairing.port || !https.fingerprint.equals(pairing.fingerprint, ignoreCase = true)) return pairing.hosts
    val reported = https.urls.mapNotNull { runCatching { java.net.URI(it).host }.getOrNull() }.filter(::isIpv4)
    return (reported.distinct().take(MaxLearnedHosts) + pairing.qrHosts).distinct()
}

class NotPairedException : IOException("Kein Laptop gekoppelt")

/** One reachable address of the paired laptop, with the pinned client for it. */
class Endpoint(val host: String, val pairing: Pairing, val client: OkHttpClient) {
    val baseUrl = "https://$host:${pairing.port}"
    val api = AetherApi(client, baseUrl, pairing.key)
    val wsUrl = "wss://$host:${pairing.port}/ws"
}

/**
 * Finds a working address of the paired laptop: the last successful one first, then the others in the QR code's
 * order (home network before Tailscale). Remembers the winner and publishes the state with its route.
 */
class Connection(
    private val store: PairingStore,
    scope: CoroutineScope,
    private val baseClient: OkHttpClient = OkHttpClient(),
    private val probeTimeoutMs: Long = 3_000,
) {
    private val _state = MutableStateFlow<ConnectionState>(ConnectionState.Connecting)
    val state: StateFlow<ConnectionState> = _state.asStateFlow()

    /** A message for the pairing screen after the laptop dropped this phone. */
    val notice = MutableStateFlow<String?>(null)

    private val mutex = Mutex()
    @Volatile private var endpoint: Endpoint? = null
    private var client: Pair<String, OkHttpClient>? = null

    init {
        scope.launch {
            store.pairing.collect {
                mutex.withLock {
                    // Not the emitted value: it may be older than a forget() that ran in between.
                    val p = store.current()
                    if (endpoint?.pairing?.key != p?.key) endpoint = null
                    if (p == null) _state.value = ConnectionState.NotPaired
                    else if (_state.value == ConnectionState.NotPaired) _state.value = ConnectionState.Connecting
                }
            }
        }
    }

    private fun clientFor(fp: String): OkHttpClient =
        client?.takeIf { it.first == fp }?.second ?: pinnedClient(fp, baseClient).also { client = fp to it }

    /** The current endpoint, or the first address that answers. Throws [IOException] when none does. */
    suspend fun endpoint(): Endpoint = mutex.withLock {
        endpoint?.let { return it }
        val p = store.current() ?: run {
            _state.value = ConnectionState.NotPaired
            throw NotPairedException()
        }
        if (_state.value !is ConnectionState.Offline) _state.value = ConnectionState.Connecting
        val client = clientFor(p.fingerprint)
        val probe = client.newBuilder()
            .connectTimeout(probeTimeoutMs, TimeUnit.MILLISECONDS)
            .readTimeout(probeTimeoutMs * 2, TimeUnit.MILLISECONDS)
            .build()
        var certChanged = false
        for (host in p.tryOrder) {
            try {
                val info = AetherApi(probe, "https://$host:${p.port}", p.key).remoteInfo()
                val ep = Endpoint(host, p, client)
                endpoint = ep
                _state.value = ConnectionState.Online(host, routeOf(host))
                if (host != p.lastHost) store.setLastHost(host)
                val hosts = learnedHosts(p, info)
                if (hosts != p.hosts) store.setHosts(hosts)
                return ep
            } catch (e: ApiException) {
                if (e.unpaired) {
                    forgetLocked()
                    throw e
                }
                // Reachable, but this answer is odd (an older server?): the address works, so take it.
                val ep = Endpoint(host, p, client)
                endpoint = ep
                _state.value = ConnectionState.Online(host, routeOf(host))
                return ep
            } catch (e: IOException) {
                if (isFingerprintMismatch(e)) certChanged = true
            }
        }
        val message = if (certChanged) MsgCertChanged else MsgUnreachable
        _state.value = ConnectionState.Offline(message)
        throw IOException(message)
    }

    /** A call or the socket over [ep] failed: forget it, the next call searches again. */
    fun lost(ep: Endpoint?) {
        if (ep == null || endpoint === ep) {
            endpoint = null
            if (_state.value !is ConnectionState.NotPaired) _state.value = ConnectionState.Offline(MsgUnreachable)
        }
    }

    fun online(ep: Endpoint) {
        if (endpoint === ep) _state.value = ConnectionState.Online(ep.host, routeOf(ep.host))
    }

    /** The server answered `pair: true`: the device key is void, pairing data goes. */
    suspend fun forget() = mutex.withLock { forgetLocked() }

    private suspend fun forgetLocked() {
        endpoint = null
        store.clear()
        notice.value = MsgUnpaired
        _state.value = ConnectionState.NotPaired
    }

    companion object {
        fun routeOf(host: String) = if (isTailscale(host)) Route.Tailscale else Route.Wlan
    }
}
