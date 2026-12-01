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
import app.aether.android.net.MaxLearnedHosts
import app.aether.android.net.ResyncHello
import app.aether.android.net.learnedHosts
import app.aether.android.data.MsgUnpairedBoth
import app.aether.android.data.MsgUnpairedHereOnly
import app.aether.android.data.RemoteInfo
import kotlinx.coroutines.CompletableDeferred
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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
        // Several rounds: the connection's own watch on the pairing must never turn "not paired" back (it raced once).
        repeat(5) {
            val (repo, conn, _) = paired(lastHost = "127.0.0.1")
            val e = assertThrows(ApiException::class.java) { runBlocking { repo.activity() } }
            assertTrue(e.unpaired)
            assertNull(repo.laptop.first())
            assertEquals(ConnectionState.NotPaired, conn.state.value)
            delay(50)
            assertEquals(ConnectionState.NotPaired, conn.state.value)
            assertTrue(conn.notice.value!!.contains("neu koppeln"))
        }
    }

    /** `GET /api/remote` as the laptop at this test server would answer it, with [hosts] open for HTTPS. */
    private fun remoteInfoWith(vararg hosts: String, port: Int = server.port, fingerprint: String = fp) =
        """{"enabled":true,"urls":[],"addresses":[],"https":{"port":$port,"urls":[${hosts.joinToString(",") { "\"https://$it:$port\"" }}],"fingerprint":"$fingerprint"}}"""

    @Test
    fun learnsTheLaptopsCurrentAddressesAndKeepsTheQrOnes() = runBlocking {
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfoWith("127.0.0.1", "100.101.102.103", "[fe80::1]"))
                "/api/vault/tree" -> json(contractText("vault-tree"))
                else -> json("""{"error":"?"}""", 404)
            }
        }
        val (repo, _, _) = paired()
        repo.tree()
        // Reported ones first (IPv6 left out), then the QR code's as fallback.
        assertEquals(listOf("127.0.0.1", "100.101.102.103", "127.0.0.2"), repo.laptop.first()!!.hosts)
    }

    @Test
    fun learnedAddressesAreLimitedAndOnlyFromTheSameLaptop() {
        val p = Pairing("Studio", listOf("192.168.1.20"), 4518, fp, key)
        val many = (1..12).map { "10.0.0.$it" }
        fun info(port: Int = 4518, fingerprint: String = fp) = StrictJson.decodeFromString(
            RemoteInfo.serializer(),
            """{"enabled":true,"urls":[],"https":{"port":$port,"urls":[${many.joinToString(",") { "\"https://$it:$port\"" }}],"fingerprint":"$fingerprint"}}""",
        )
        assertEquals(many.take(MaxLearnedHosts) + "192.168.1.20", learnedHosts(p, info()))
        assertEquals(p.hosts, learnedHosts(p, info(port = 4600)))
        assertEquals(p.hosts, learnedHosts(p, info(fingerprint = "ab".repeat(32))))
        assertEquals(p.hosts, learnedHosts(p, StrictJson.decodeFromString(RemoteInfo.serializer(), contractText("remote-info")).copy(https = null)))
    }

    @Test
    fun theDeviceKeyNeverShowsInText() {
        val p = Pairing("Studio", listOf("192.168.1.20"), 4518, fp, key)
        assertFalse(p.toString().contains(key))
        assertTrue(p.toString().contains("Studio"))
    }

    @Test
    fun redirectsAreNotFollowed() = runBlocking {
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfo)
                "/api/vault/tree" -> MockResponse.Builder().code(302).setHeader("Location", "/elsewhere").build()
                else -> json(contractText("vault-tree"))
            }
        }
        val (repo, _, _) = paired(lastHost = "127.0.0.1")
        assertEquals(302, assertThrows(ApiException::class.java) { runBlocking { repo.tree() } }.status)
        assertTrue(requests.none { it.url.encodedPath == "/elsewhere" })
    }

    @Test
    fun unpairSignsOffAtTheLaptopAndClosesTheSocket() = runBlocking {
        val serverSideClosed = CompletableDeferred<Unit>()
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfo)
                "/api/remote/device/self" -> json("{}")
                "/ws" -> MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send(contractText("event-hello")) }
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { serverSideClosed.complete(Unit) }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { serverSideClosed.complete(Unit) }
                }).build()
                else -> json("{}", 404)
            }
        }
        val (repo, conn, socket) = paired(lastHost = "127.0.0.1")
        val got = CopyOnWriteArrayList<ServerEvent>()
        val collector = scope.launchCollect(repo) { got += it }
        delay(100)
        socket.acquire()
        withTimeout(10_000) { while (got.none { it is ServerEvent.Hello }) delay(20) }
        assertTrue(repo.unpair())
        val del = requests.single { it.url.encodedPath == "/api/remote/device/self" }
        assertEquals("DELETE", del.method)
        assertEquals("Bearer $key", del.headers["Authorization"])
        withTimeout(5_000) { serverSideClosed.await() }
        assertNull(repo.laptop.first())
        assertEquals(MsgUnpairedBoth, conn.notice.value)
        socket.release()
        collector.cancel()
    }

    @Test
    fun unpairForgetsLocallyWhenTheLaptopCannotBeAsked() = runBlocking {
        respond = { r -> if (r.url.encodedPath == "/api/remote") json(remoteInfo) else json("""{"error":"Nicht gefunden"}""", 404) }
        val (repo, conn, _) = paired(lastHost = "127.0.0.1")
        assertFalse(repo.unpair())
        assertNull(repo.laptop.first())
        assertEquals(MsgUnpairedHereOnly, conn.notice.value)

        server.close()
        val (offline, conn2, _) = paired()
        assertFalse(offline.unpair())
        assertNull(offline.laptop.first())
        assertEquals(MsgUnpairedHereOnly, conn2.notice.value)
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
    fun socketHandshake401UnpairsOnceTheLaptopSaysSo() = runBlocking {
        var probes = 0
        respond = { r ->
            when (r.url.encodedPath) {
                // The first probe still passes; the one after the refused handshake says "not paired".
                "/api/remote" -> if (++probes == 1) json(remoteInfo) else json(contractText("error-unpaired"), 401)
                else -> MockResponse(code = 401)
            }
        }
        val (repo, conn, socket) = paired(lastHost = "127.0.0.1")
        socket.acquire()
        withTimeout(10_000) { conn.state.first { it == ConnectionState.NotPaired } }
        socket.release()
        assertNull(repo.laptop.first())
    }

    @Test
    fun socket401WithoutPairTrueKeepsThePairing() = runBlocking {
        respond = { r -> if (r.url.encodedPath == "/api/remote") json(remoteInfo) else MockResponse(code = 401) }
        val (repo, _, socket) = paired(lastHost = "127.0.0.1")
        socket.acquire()
        withTimeout(10_000) { while (requests.count { it.url.encodedPath == "/ws" } < 3) delay(20) }
        socket.release()
        assertNotNull(repo.laptop.first())
    }

    @Test
    fun socket401WithPairTrueInTheBodyUnpairs() = runBlocking {
        respond = { r -> if (r.url.encodedPath == "/api/remote") json(remoteInfo) else json(contractText("error-unpaired"), 401) }
        val (repo, conn, socket) = paired(lastHost = "127.0.0.1")
        socket.acquire()
        withTimeout(10_000) { conn.state.first { it == ConnectionState.NotPaired } }
        socket.release()
        assertNull(repo.laptop.first())
    }

    @Test
    fun aFullBufferLeadsToAResync() = runBlocking {
        respond = { r ->
            when (r.url.encodedPath) {
                "/api/remote" -> json(remoteInfo)
                "/ws" -> MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        webSocket.send(contractText("event-hello"))
                        repeat(400) { webSocket.send(contractText("event-chat-delta")) }
                    }
                }).build()
                else -> json("{}", 404)
            }
        }
        val (repo, _, socket) = paired(lastHost = "127.0.0.1")
        val gate = CompletableDeferred<Unit>()
        val got = CopyOnWriteArrayList<ServerEvent>()
        // A collector that is stuck for a while: the buffer (256) overflows and deltas are lost.
        val collector = scope.launchCollect(repo) { got += it; if (!gate.isCompleted) runBlocking { gate.await() } }
        delay(100)
        socket.acquire()
        delay(1_500)
        gate.complete(Unit)
        withTimeout(10_000) { while (got.count { it is ServerEvent.Hello } < 2) delay(20) }
        assertEquals(ResyncHello, got.last { it is ServerEvent.Hello })
        socket.release()
        collector.cancel()
    }
}

private fun CoroutineScope.launchCollect(repo: RemoteRepository, block: (ServerEvent) -> Unit) =
    launch { repo.events.collect { block(it) } }
