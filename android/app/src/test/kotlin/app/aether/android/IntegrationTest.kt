package app.aether.android

import app.aether.android.data.AgentAnswer
import app.aether.android.data.AgentRequest
import app.aether.android.data.RemoteRepository
import app.aether.android.data.ServerEvent
import app.aether.android.net.Connection
import app.aether.android.net.ConnectionState
import app.aether.android.net.EventSocket
import app.aether.android.pair.Pairer
import app.aether.android.pair.parsePairUri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import okhttp3.OkHttpClient
import java.net.Proxy
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Against a real Aether server from this repository (tests/android-server.ts: fresh vault, own AETHER_DATA_DIR, remote
 * access on, demo KI): pair with the code from the QR address, then over HTTPS + Bearer create a chat, send a message,
 * answer the demo agent's question and receive the answer over the WebSocket. The server is ended by its own PID.
 */
class IntegrationTest {
    private val root = System.getProperty("aether.repoRoot")?.let(::File)

    @Test
    fun pairsAndChatsWithARealServer() {
        val tsx = root?.resolve("node_modules/.bin/tsx")
        assumeTrue("Repository mit node_modules nötig", tsx != null && tsx.canExecute())
        val process = ProcessBuilder(tsx!!.path, "tests/android-server.ts").directory(root).redirectErrorStream(true).start()
        val lines = LinkedBlockingQueue<String>()
        Thread { process.inputStream.bufferedReader().forEachLine { lines.put(it) } }.apply { isDaemon = true }.start()
        var pid = -1L
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        try {
            var ready: String? = null
            val end = System.currentTimeMillis() + 60_000
            while (ready == null && System.currentTimeMillis() < end) {
                val line = lines.poll(1, TimeUnit.SECONDS) ?: continue
                if (line.startsWith("{\"pid\"")) ready = line else println("[server] $line")
            }
            requireNotNull(ready) { "Server meldet sich nicht" }
            val hello = Json.parseToJsonElement(ready).jsonObject
            pid = hello["pid"]!!.jsonPrimitive.int.toLong()
            val info = parsePairUri(hello["pairUrl"]!!.jsonPrimitive.content)

            runBlocking {
                // Direct connections only: the build machine's JVM proxy settings must not apply (the phone has none).
                val http = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).build()
                val store = tempStore(scope)
                Pairer(store, http).pair(info)
                val pairing = store.current()!!
                assertEquals(64, pairing.key.length)
                assertEquals(info.fingerprint, pairing.fingerprint)

                val conn = Connection(store, scope, http)
                val socket = EventSocket(conn, scope)
                val repo = RemoteRepository(store, conn, socket)
                val events = CopyOnWriteArrayList<ServerEvent>()
                scope.launch { repo.events.collect { events += it } }
                delay(100)
                socket.acquire()

                val info2 = repo.remoteInfo()
                assertEquals(info.fingerprint, info2.https!!.fingerprint)
                assertTrue(conn.state.value is ConnectionState.Online)
                withTimeout(15_000) { while (events.none { it is ServerEvent.Hello }) delay(25) }

                val chat = repo.create("", "chat")
                assertTrue(chat.path.endsWith(".chat"))
                assertEquals("demo", repo.chat(chat.path).provider)

                val messageId = repo.send(chat.path, "Eine frage bitte").messageId!!
                withTimeout(30_000) { while (repo.chat(chat.path).pending.isNullOrEmpty()) delay(50) }
                val question = repo.chat(chat.path).pending!!.single() as AgentRequest.Question
                assertTrue(events.any { it is ServerEvent.ChatStatus && it.path == chat.path && it.status == "waiting" })
                repo.answer(chat.path, question.id, AgentAnswer.Question(listOf(listOf("Schlicht"))))

                withTimeout(30_000) {
                    while (events.none { it is ServerEvent.ChatStatus && it.path == chat.path && it.status == "done" }) delay(50)
                }
                val streamed = events.filterIsInstance<ServerEvent.ChatDelta>().filter { it.path == chat.path && it.messageId == messageId }
                    .joinToString("") { it.text }
                val final = repo.chat(chat.path).messages.last()
                assertEquals("done", final.status)
                assertTrue(final.text, final.text.contains("Schlicht"))
                assertEquals(final.text, streamed)

                // What the vault and note screens will use: tree, read, write with the (fractional) mtime.
                val note = repo.create("", "note", "Vom Handy")
                val before = repo.readFile(note.path)
                repo.writeFile(note.path, "# Vom Handy\n", before.mtime)
                assertEquals("# Vom Handy\n", repo.readFile(note.path).content)
                assertTrue(repo.tree().children!!.any { it.path == note.path })
                socket.release()
            }
        } finally {
            scope.cancel()
            if (pid > 0) ProcessHandle.of(pid).ifPresent { it.destroy() }
            if (!process.waitFor(15, TimeUnit.SECONDS)) process.destroyForcibly()
            if (pid > 0) assertTrue("Server läuft noch", ProcessHandle.of(pid).map { !it.isAlive }.orElse(true))
        }
    }
}
