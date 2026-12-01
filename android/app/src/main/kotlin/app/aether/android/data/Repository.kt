package app.aether.android.data

import app.aether.android.net.AetherApi
import app.aether.android.net.ApiException
import app.aether.android.net.Connection
import app.aether.android.net.ConnectionState
import app.aether.android.net.EventSocket
import app.aether.android.net.MsgUnreachable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.JsonObject
import java.io.IOException

/** The paired laptop as screens show it (no key). */
data class Laptop(val name: String, val hosts: List<String>, val port: Int, val fingerprint: String)

/**
 * Everything the screens need from the laptop. Errors: [ApiException] with a German message to show
 * (status 0 = not reachable). A `pair: true` answer unpairs on the spot ([connection] turns to NotPaired).
 */
interface AetherRepository {
    val connection: StateFlow<ConnectionState>
    val events: Flow<ServerEvent>
    val laptop: Flow<Laptop?>
    val keepAlive: Flow<Boolean>

    /** Search the addresses again now (button "Erneut versuchen"). */
    suspend fun reconnect()

    suspend fun tree(): VaultEntry
    suspend fun readFile(path: String): FileContent
    /** Returns the new mtime. With [ifMtime] a 409 ([ApiException.mtime] = the file's) means someone else wrote first. */
    suspend fun writeFile(path: String, content: String, ifMtime: Double? = null): Double
    suspend fun create(folder: String, kind: String, name: String? = null): VaultEntry
    suspend fun move(from: String, to: String): String
    suspend fun delete(path: String): String
    suspend fun search(query: String, limit: Int = 30): List<SearchHit>

    suspend fun chat(path: String): ChatFile
    suspend fun send(path: String, text: String, model: String? = null): SendResult
    suspend fun stop(path: String)
    suspend fun answer(path: String, requestId: String, answer: AgentAnswer)

    suspend fun activity(): List<ActivityItem>
    suspend fun waitingFlows(): List<WaitingFlow>
    suspend fun providers(): List<ProviderInfo>
    suspend fun settings(): Settings
    suspend fun putSettings(patch: JsonObject): Settings
    suspend fun remoteInfo(): RemoteInfo

    /**
     * Unpairs: asks the laptop to forget this device (`DELETE /api/remote/device/self`), then forgets the laptop here,
     * closes the event socket and drops the pairing either way. True when the laptop confirmed (or no longer knew the
     * device); false when it was not reachable or does not offer the route – then it lists the phone until it expires
     * or is removed there.
     */
    suspend fun unpair(): Boolean
    /** "Verbunden bleiben": the app starts or stops the service on this flag. */
    suspend fun setKeepAlive(on: Boolean)
}

private const val UnpairTimeoutMs = 8_000L

const val MsgUnpairedBoth = "Entkoppelt. Der Laptop hat dieses Handy aus seiner Geräteliste entfernt."
const val MsgUnpairedHereOnly = "Auf diesem Handy entkoppelt. Der Laptop war nicht erreichbar oder kennt die Abmeldung nicht: " +
    "Entferne das Handy dort unter Einstellungen → Fernzugriff → Geräte."

class RemoteRepository(
    private val store: PairingStore,
    private val conn: Connection,
    private val socket: EventSocket,
) : AetherRepository {
    override val connection: StateFlow<ConnectionState> = conn.state
    override val events: Flow<ServerEvent> = socket.events
    override val laptop: Flow<Laptop?> = store.pairing.map { p -> p?.let { Laptop(it.name, it.hosts, it.port, it.fingerprint) } }
    override val keepAlive: Flow<Boolean> = store.keepAlive

    /** Reads may be retried once on another address; writes are not repeated (they may have arrived). */
    private suspend fun <T> call(retry: Boolean, block: suspend AetherApi.() -> T): T {
        val ep = try {
            conn.endpoint()
        } catch (e: ApiException) {
            throw e
        } catch (e: IOException) {
            throw ApiException(0, e.message ?: MsgUnreachable)
        }
        try {
            return ep.api.block()
        } catch (e: ApiException) {
            if (e.unpaired) conn.forget()
            throw e
        } catch (e: IOException) {
            currentCoroutineContext().ensureActive()
            conn.lost(ep)
            socket.reconnectNow()
            if (retry) return call(false, block)
            throw ApiException(0, "$MsgUnreachable.")
        }
    }

    private suspend fun <T> read(block: suspend AetherApi.() -> T) = call(true, block)
    private suspend fun <T> write(block: suspend AetherApi.() -> T) = call(false, block)

    override suspend fun reconnect() {
        conn.lost(null)
        socket.reconnectNow()
        runCatching { conn.endpoint() }
    }

    override suspend fun tree() = read { tree() }
    override suspend fun readFile(path: String) = read { readFile(path) }
    override suspend fun writeFile(path: String, content: String, ifMtime: Double?) = write { writeFile(path, content, ifMtime) }
    override suspend fun create(folder: String, kind: String, name: String?) = write { create(folder, kind, name) }
    override suspend fun move(from: String, to: String) = write { move(from, to) }
    override suspend fun delete(path: String) = write { delete(path) }
    override suspend fun search(query: String, limit: Int) = read { search(query, limit) }

    override suspend fun chat(path: String) = read { chat(path) }
    override suspend fun send(path: String, text: String, model: String?) = write { send(path, text, model) }
    override suspend fun stop(path: String) = write { stop(path) }
    override suspend fun answer(path: String, requestId: String, answer: AgentAnswer) = write { answer(path, requestId, answer) }

    override suspend fun activity() = read { activity() }
    override suspend fun waitingFlows() = read { waitingFlows() }
    override suspend fun providers() = read { providers() }
    override suspend fun settings() = read { settings() }
    override suspend fun putSettings(patch: JsonObject) = write { putSettings(patch) }
    override suspend fun remoteInfo() = read { remoteInfo() }

    override suspend fun unpair(): Boolean {
        val removed = try {
            withTimeout(UnpairTimeoutMs) { conn.endpoint().api.unpairSelf() }
            true
        } catch (e: ApiException) {
            e.unpaired
        } catch (e: TimeoutCancellationException) {
            false
        } catch (e: IOException) {
            false
        }
        socket.disconnect()
        store.clear()
        conn.lost(null)
        conn.notice.value = if (removed) MsgUnpairedBoth else MsgUnpairedHereOnly
        return removed
    }

    override suspend fun setKeepAlive(on: Boolean) = store.setKeepAlive(on)
}
