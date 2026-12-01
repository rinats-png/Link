package app.aether.android.net

import app.aether.android.data.AetherJson
import app.aether.android.data.ApiError
import app.aether.android.data.ServerEvent
import app.aether.android.data.parseEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import kotlin.coroutines.resume
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.random.Random

/** Stands in for the server's `hello` after lost events: everyone reloads, as after a reconnect. */
val ResyncHello = ServerEvent.Hello("resync")

/**
 * The `/ws` event stream. Runs while someone holds it ([acquire]: the visible app, the keep-alive service), reconnects
 * with exponential backoff (1 s doubling to 30 s, with jitter) and searches the addresses again after each loss.
 * After every (re)connect the server sends `hello`; screens reload on it, so nothing missed in between stays missing.
 * When a slow collector lets the buffer overflow, events are lost too: then a [ResyncHello] follows as soon as there is
 * room again, with the same effect.
 */
class EventSocket(
    private val connection: Connection,
    private val scope: CoroutineScope,
    private val minDelayMs: Long = 1_000,
    private val maxDelayMs: Long = 30_000,
) {
    private val _events = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 256)
    val events: SharedFlow<ServerEvent> = _events

    private val poke = Channel<Unit>(Channel.CONFLATED)
    private var users = 0
    private var job: Job? = null
    private val resyncPending = AtomicBoolean(false)
    @Volatile private var current: WebSocket? = null

    @Synchronized
    fun acquire() {
        users++
        if (job == null) job = scope.launch { loop() }
    }

    @Synchronized
    fun release() {
        users = (users - 1).coerceAtLeast(0)
        if (users == 0) {
            job?.cancel()
            job = null
        }
    }

    /** Skip the current wait and try again now (e.g. "Erneut versuchen", network came back). */
    fun reconnectNow() {
        poke.trySend(Unit)
    }

    /** Closes the open connection now (unpairing); the loop then waits until there is a pairing again. */
    fun disconnect() {
        current?.cancel()
    }

    private fun deliver(event: ServerEvent) {
        if (_events.tryEmit(event)) return
        if (resyncPending.compareAndSet(false, true)) {
            scope.launch {
                try {
                    _events.emit(ResyncHello)
                } finally {
                    resyncPending.set(false)
                }
            }
        }
    }

    private enum class End { Closed, Unpaired }

    private suspend fun loop() {
        var wait = minDelayMs
        while (currentCoroutineContext().isActive) {
            if (connection.state.value == ConnectionState.NotPaired) {
                connection.state.first { it != ConnectionState.NotPaired }
                wait = minDelayMs
            }
            val ep = runCatching { connection.endpoint() }.getOrNull()
            if (ep != null) {
                var opened = false
                val end = runOnce(ep) { opened = true; connection.online(ep) }
                if (end == End.Unpaired) connection.forget() else connection.lost(ep)
                if (opened) wait = minDelayMs
            }
            val jitter = (wait * 0.2 * Random.nextDouble()).toLong()
            withTimeoutOrNull(wait + jitter) { poke.receive() }
            wait = (wait * 2).coerceAtMost(maxDelayMs)
        }
    }

    private fun unpairedBody(response: Response): Boolean = runCatching {
        AetherJson.decodeFromString(ApiError.serializer(), response.peekBody(4096).string()).pair == true
    }.getOrDefault(false)

    private suspend fun runOnce(ep: Endpoint, onOpen: () -> Unit): End = suspendCancellableCoroutine { cont ->
        val request = Request.Builder().url(ep.wsUrl).header("Authorization", "Bearer ${ep.pairing.key}").build()
        val ws = ep.client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = onOpen()

            override fun onMessage(webSocket: WebSocket, text: String) {
                parseEvent(text)?.let(::deliver)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (cont.isActive) cont.resume(End.Closed)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                // A 401 without `pair: true` only drops this address: the next search asks over REST, which says it clearly.
                val end = if (response?.code == 401 && unpairedBody(response)) End.Unpaired else End.Closed
                if (cont.isActive) cont.resume(end)
            }
        })
        current = ws
        cont.invokeOnCancellation { ws.cancel() }
    }
}
