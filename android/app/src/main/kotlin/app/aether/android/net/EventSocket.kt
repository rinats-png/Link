package app.aether.android.net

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
import kotlin.random.Random

/**
 * The `/ws` event stream. Runs while someone holds it ([acquire]: the visible app, the keep-alive service), reconnects
 * with exponential backoff (1 s doubling to 30 s, with jitter) and searches the addresses again after each loss.
 * After every (re)connect the server sends `hello`; screens reload on it, so nothing missed in between stays missing.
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
                if (end == End.Unpaired) {
                    connection.forget()
                } else {
                    connection.lost(ep)
                }
                if (opened) wait = minDelayMs
            }
            val jitter = (wait * 0.2 * Random.nextDouble()).toLong()
            withTimeoutOrNull(wait + jitter) { poke.receive() }
            wait = (wait * 2).coerceAtMost(maxDelayMs)
        }
    }

    private suspend fun runOnce(ep: Endpoint, onOpen: () -> Unit): End = suspendCancellableCoroutine { cont ->
        val request = Request.Builder().url(ep.wsUrl).header("Authorization", "Bearer ${ep.pairing.key}").build()
        val ws = ep.client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = onOpen()

            override fun onMessage(webSocket: WebSocket, text: String) {
                parseEvent(text)?.let { _events.tryEmit(it) }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (cont.isActive) cont.resume(End.Closed)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (cont.isActive) cont.resume(if (response?.code == 401) End.Unpaired else End.Closed)
            }
        })
        cont.invokeOnCancellation { ws.cancel() }
    }
}
