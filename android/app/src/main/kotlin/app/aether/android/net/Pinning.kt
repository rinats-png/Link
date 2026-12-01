package app.aether.android.net

import okhttp3.ConnectionSpec
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

/** SHA-256 over the certificate's DER, lower-case hex without separators (the `fp` of the pairing QR code). */
fun fingerprintOf(cert: X509Certificate): String =
    MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02x".format(it) }

/** The server presented another certificate than the one the QR code named. */
class FingerprintMismatchException(val actual: String) : CertificateException("Fingerabdruck passt nicht")

/**
 * Trusts exactly one certificate: the leaf whose fingerprint equals [fingerprint]. No system CAs, no chain building;
 * expiry and names do not matter, the fingerprint is the identity (docs/ANDROID-API.md, "Zertifikat").
 */
class PinnedTrustManager(fingerprint: String) : X509TrustManager {
    private val expected = fingerprint.lowercase()

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        val leaf = chain?.firstOrNull() ?: throw CertificateException("Kein Zertifikat")
        val actual = fingerprintOf(leaf)
        if (!MessageDigest.isEqual(actual.toByteArray(), expected.toByteArray())) throw FingerprintMismatchException(actual)
    }

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) =
        throw CertificateException("Keine Client-Zertifikate")

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

/**
 * The certificate carries no addresses, so the host name is not checked; instead the session's peer certificate must
 * be the pinned one (again – the trust manager already refused any other).
 */
class PinnedHostnameVerifier(private val fingerprint: String) : HostnameVerifier {
    override fun verify(hostname: String?, session: javax.net.ssl.SSLSession?): Boolean {
        val leaf = runCatching { session?.peerCertificates?.firstOrNull() as? X509Certificate }.getOrNull() ?: return false
        return fingerprintOf(leaf) == fingerprint.lowercase()
    }
}

/** HTTPS client that only talks to the laptop with [fingerprint]. Plain http is refused before anything is sent. */
fun pinnedClient(fingerprint: String, base: OkHttpClient = OkHttpClient()): OkHttpClient {
    val trust = PinnedTrustManager(fingerprint)
    val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
    return base.newBuilder()
        .sslSocketFactory(ssl.socketFactory, trust)
        .hostnameVerifier(PinnedHostnameVerifier(fingerprint))
        .connectionSpecs(listOf(ConnectionSpec.MODERN_TLS))
        // The contract has no redirects; never follow one somewhere else.
        .followRedirects(false)
        .followSslRedirects(false)
        .addInterceptor(Interceptor { chain ->
            if (!chain.request().url.isHttps) throw java.io.IOException("Nur verschlüsselte Verbindungen")
            chain.proceed(chain.request())
        })
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
}

/** True when [error] (or one of its causes) is a pinning refusal. */
fun isFingerprintMismatch(error: Throwable): Boolean {
    var e: Throwable? = error
    val seen = HashSet<Throwable>()
    while (e != null && seen.add(e)) {
        if (e is FingerprintMismatchException) return true
        e.suppressed.forEach { if (isFingerprintMismatch(it)) return true }
        e = e.cause
    }
    return false
}
