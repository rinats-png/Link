package app.aether.android

import app.aether.android.net.FingerprintMismatchException
import app.aether.android.net.PinnedTrustManager
import app.aether.android.net.fingerprintOf
import app.aether.android.net.isFingerprintMismatch
import app.aether.android.net.pinnedClient
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Request
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.security.MessageDigest
import java.security.cert.CertificateException

/** Pinning with real self-signed certificates (ECDSA P-256, CN Aether, no addresses – like the server's). */
class PinningTest {
    private val cert = HeldCertificate.Builder().commonName("Aether").ecdsa256().build()
    private val other = HeldCertificate.Builder().commonName("Aether").ecdsa256().build()
    private val fp = fingerprintOf(cert.certificate)
    private lateinit var server: MockWebServer

    @Before
    fun start() {
        server = MockWebServer()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory())
        server.start(InetAddress.getByName("127.0.0.1"), 0)
    }

    @After
    fun stop() = server.close()

    @Test
    fun fingerprintIsSha256OverDerInLowerHex() {
        val expected = MessageDigest.getInstance("SHA-256").digest(cert.certificate.encoded).joinToString("") { "%02x".format(it) }
        assertEquals(expected, fp)
        assertTrue(Regex("^[0-9a-f]{64}$").matches(fp))
    }

    @Test
    fun trustManagerAcceptsOnlyThePinnedCertificate() {
        PinnedTrustManager(fp).checkServerTrusted(arrayOf(cert.certificate), "ECDHE_ECDSA")
        PinnedTrustManager(fp.uppercase()).checkServerTrusted(arrayOf(cert.certificate), "ECDHE_ECDSA")
        assertThrows(FingerprintMismatchException::class.java) { PinnedTrustManager(fp).checkServerTrusted(arrayOf(other.certificate), "ECDHE_ECDSA") }
        assertThrows(CertificateException::class.java) { PinnedTrustManager(fp).checkServerTrusted(arrayOf(), "ECDHE_ECDSA") }
        assertThrows(CertificateException::class.java) { PinnedTrustManager(fp).checkClientTrusted(arrayOf(cert.certificate), "ECDHE_ECDSA") }
        assertEquals(0, PinnedTrustManager(fp).acceptedIssuers.size)
    }

    @Test
    fun clientTalksToThePinnedServerWithoutHostnameCheck() {
        server.enqueue(MockResponse(body = "ok"))
        // The certificate names no address; 127.0.0.1 is accepted because the fingerprint matches.
        val res = pinnedClient(fp).newCall(Request.Builder().url(server.url("/api/remote")).build()).execute()
        assertEquals("ok", res.body.string())
    }

    @Test
    fun clientRefusesAnotherCertificate() {
        server.enqueue(MockResponse(body = "ok"))
        val e = assertThrows(IOException::class.java) {
            pinnedClient(fingerprintOf(other.certificate)).newCall(Request.Builder().url(server.url("/")).build()).execute()
        }
        assertTrue(isFingerprintMismatch(e))
        assertEquals(0, server.requestCount)
    }

    @Test
    fun clientRefusesPlainHttp() {
        val e = assertThrows(IOException::class.java) {
            pinnedClient(fp).newCall(Request.Builder().url("http://127.0.0.1:${server.port}/").build()).execute()
        }
        assertTrue(!isFingerprintMismatch(e))
        assertEquals(0, server.requestCount)
    }
}
