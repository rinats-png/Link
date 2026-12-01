package app.aether.android

import app.aether.android.data.AgentAnswer
import app.aether.android.data.Pairing
import app.aether.android.data.RemoteRepository
import app.aether.android.data.ServerEvent
import app.aether.android.net.ApiException
import app.aether.android.net.Connection
import app.aether.android.net.ConnectionState
import app.aether.android.net.EventSocket
import app.aether.android.net.Route
import app.aether.android.net.fingerprintOf
import app.aether.android.pair.MsgCodeExpired
import app.aether.android.pair.MsgFingerprint
import app.aether.android.pair.MsgNotReachable
import app.aether.android.pair.PairException
import app.aether.android.pair.PairInfo
import app.aether.android.pair.Pairer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList

/** Pairing, address choice, Bearer, error handling and the event socket against MockWebServer over TLS. */
class RepositoryTest {
    private val cert = HeldCertificate.Builder().commonName("Aether").ecdsa256().build()
    private val fp = fingerprintOf(cert.certificate)
    private val key = "0123456789abcdef".repeat(4)
    private lateinit var server: MockWebServer
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val requests = CopyOnWriteArrayList<RecordedRequest>()
    private var respond: (RecordedRequest) -> MockResponse = { MockResponse(code = 404) }

    @Before
    fun start() {
        server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory())
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request
                return respond(request)
            }
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
    }

    @After
    fun stop() {
        scope.cancel()
        server.close()
    }

    private val remoteInfo = contractText("remote-info")
    private fun json(body: String, code: Int = 200) = MockResponse.Builder().code(code).body(body).setHeader("content-type", "application/json").build()

    /** 127.0.0.2 is on loopback but nothing listens there: an unreachable first address. */
    private fun info(hosts: List<String> = listOf("127.0.0.2", "127.0.0.1"), fingerprint: String = fp) =
        PairInfo("Studio", hosts, server.port, fingerprint, "123456")

    @Test
    fun pairsOverTheSecondAddressAndKeepsTheKeySealed() = runBlocking {
        respond = { json("""{"ok":true,"key":"$key"}""") }
        val cipher = TestCipher()
        val store = tempStore(scope, cipher)
        Pairer(store).pair(info())
        val req = requests.single()
        assertEquals("/api/remote/pair", req.url.encodedPath)
        assertEquals("""{"code":"123456","client":"android"}""", req.body?.utf8())
        assertNull(req.headers["Authorization"])
        val saved = store.current()!!
        assertEquals(key, saved.key)
        assertEquals("127.0.0.1", saved.lastHost)
        assertEquals(listOf("127.0.0.1", "127.0.0.2"), saved.tryOrder)
        store.clear()
        assertNull(store.current())
        assertTrue(cipher.destroyed)
    }

    @Test
    fun pairingErrorsAreClearGerman() = runBlocking {
        val store = tempStore(scope)
        respond = { json("""{"error":"Code falsch"}""", 401) }
        assertEquals(MsgCodeExpired, assertThrows(PairException::class.java) { runBlocking { Pairer(store).pair(info()) } }.message)
        respond = { json("""{"error":"Der Fernzugriff ist aus."}""", 403) }
        assertEquals("Der Fernzugriff ist aus.", assertThrows(PairException::class.java) { runBlocking { Pairer(store).pair(info()) } }.message)
        val wrong = fingerprintOf(HeldCertificate.Builder().ecdsa256().build().certificate)
        assertEquals(MsgFingerprint, assertThrows(PairException::class.java) { runBlocking { Pairer(store).pair(info(fingerprint = wrong)) } }.message)
        assertEquals(MsgNotReachable, assertThrows(PairException::class.java) { runBlocking { Pairer(store).pair(info(hosts = listOf("127.0.0.2"))) } }.message)
        assertNull(store.current())
    }

    private suspend fun paired(lastHost: String? = null): Triple<RemoteRepository, Connection, EventSocket> {
        val store = tempStore(scope)
        store.save(Pairing("Studio", listOf("127.0.0.2", "127.0.0.1"), server.port, fp, key, lastHost))
        val conn = Connection(store, scope, probeTimeoutMs = 1_000)
        val socket = EventSocket(conn, scope, minDelayMs = 50, maxDelayMs = 200)
        return Triple(RemoteRepository(store, conn, socket), conn, socket)
    }

    @Test
    fun findsTheWorkingAddressSendsBearerAndRemembersIt() = runBlocking {
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfo)
                "/api/vault/tree" -> json(contractText("vault-tree"))
                "/api/chats/answer" -> json("{}")
                else -> json("""{"error":"?"}""", 404)
            }
        }
        val (repo, conn, _) = paired()
        val tree = repo.tree()
        assertEquals("Vault", tree.name)
        assertEquals(ConnectionState.Online("127.0.0.1", Route.Wlan), conn.state.value)
        assertTrue(requests.all { it.headers["Authorization"] == "Bearer $key" })
        assertTrue(requests.none { it.headers["Origin"] != null })
        assertEquals("127.0.0.1", repo.laptop.first()!!.hosts.last())
        repo.answer("Vom Handy.chat", "id-7", AgentAnswer.Question(listOf(listOf("Schlicht"))))
        assertEquals(
            """{"path":"Vom Handy.chat","requestId":"id-7","answer":{"kind":"question","answers":[["Schlicht"]]}}""",
            requests.last().body?.utf8(),
        )
    }

    @Test
    fun queuedSendIsNoErrorAndServerErrorsCarryTheirText() = runBlocking {
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfo)
                "/api/chats/send" -> json("""{"queued":true,"id":"q-1"}""", 409)
                "/api/chats/meta" -> json(contractText("error-forbidden"), 403)
                else -> json(contractText("error-forbidden"), 403)
            }
        }
        val (repo, _, _) = paired(lastHost = "127.0.0.1")
        assertEquals(true, repo.send("Vom Handy.chat", "Hallo").queued)
        val e = assertThrows(ApiException::class.java) { runBlocking { repo.stop("Vom Handy.chat") } }
        assertEquals(403, e.status)
        assertEquals("Die Rechte eines Chats lassen sich vom Handy aus nur verringern.", e.message)
    }

    @Test
    fun unpairedAnswerForgetsTheLaptop() = runBlocking {
        respond = { json(contractText("error-unpaired"), 401) }
        val (repo, conn, _) = paired(lastHost = "127.0.0.1")
        val e = assertThrows(ApiException::class.java) { runBlocking { repo.activity() } }
        assertTrue(e.unpaired)
        assertNull(repo.laptop.first())
        assertEquals(ConnectionState.NotPaired, conn.state.value)
        assertTrue(conn.notice.value!!.contains("neu koppeln"))
    }

    @Test
    fun unreachableLaptopIsReportedAsOffline() = runBlocking {
        server.close()
        val (repo, conn, _) = paired()
        val e = assertThrows(ApiException::class.java) { runBlocking { repo.activity() } }
        assertEquals(0, e.status)
        assertTrue(conn.state.value is ConnectionState.Offline)
    }

    @Test
    fun socketDeliversEventsWithBearerAndReconnects() = runBlocking {
        var upgrades = 0
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfo)
                "/ws" -> {
                    upgrades++
                    val first = upgrades == 1
                    MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            webSocket.send(contractText("event-hello"))
                            webSocket.send("""{"type":"flow.hop","canvas":"a","groupId":"b","edgeId":"c","runId":"d"}""")
                            webSocket.send(contractText("event-chat-delta"))
                            if (first) webSocket.close(1001, "weg")
                        }
                    }).build()
                }
                else -> json("{}", 404)
            }
        }
        val (repo, conn, socket) = paired(lastHost = "127.0.0.1")
        val got = CopyOnWriteArrayList<ServerEvent>()
        val collector = scope.launchCollect(repo) { got += it }
        delay(200)
        socket.acquire()
        withTimeout(10_000) { while (got.count { it is ServerEvent.Hello } < 2) delay(20) }
        socket.release()
        collector.cancel()
        assertTrue(got.any { it is ServerEvent.ChatDelta })
        assertTrue(requests.filter { it.url.encodedPath == "/ws" }.all { it.headers["Authorization"] == "Bearer $key" })
        assertTrue(upgrades >= 2)
        assertTrue(conn.state.value is ConnectionState.Online || conn.state.value is ConnectionState.Offline)
    }

    @Test
    fun socketHandshake401Unpairs() = runBlocking {
        respond = { r -> if (r.url.encodedPath == "/api/remote") json(remoteInfo) else MockResponse(code = 401) }
        val (repo, conn, socket) = paired(lastHost = "127.0.0.1")
        socket.acquire()
        withTimeout(10_000) { conn.state.first { it == ConnectionState.NotPaired } }
        socket.release()
        assertNull(repo.laptop.first())
    }
}

private fun CoroutineScope.launchCollect(repo: RemoteRepository, block: (ServerEvent) -> Unit) =
    launch { repo.events.collect { block(it) } }
