package app.aether.android.pair

import java.net.URLDecoder

/** Contents of the pairing QR code `aether://pair?v=2&n=…&h=…&p=…&fp=…&c=…` (docs/ANDROID-API.md, "Kopplung"). */
data class PairInfo(val name: String, val hosts: List<String>, val port: Int, val fingerprint: String, val code: String)

class PairUriException(message: String) : Exception(message)

private val ipv4 = Regex("""^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$""")
fun isIpv4(text: String): Boolean = ipv4.matches(text)

private val hex64 = Regex("^[0-9a-f]{64}$")
private val sixDigits = Regex("^\\d{6}$")

/** The QR code's computer name is shown and stored; anything longer is cut. */
const val MaxNameLength = 64

/** Parses the pairing address; every refusal carries a German message for the screen. */
fun parsePairUri(input: String): PairInfo {
    val text = input.trim()
    val bad = "Das ist keine Kopplungsadresse von Aether. Sie beginnt mit aether://pair?"
    if (!text.startsWith("aether://pair?", ignoreCase = true)) throw PairUriException(bad)
    val query = text.substringAfter('?').substringBefore('#')
    val params = HashMap<String, String>()
    for (part in query.split('&')) {
        if (part.isEmpty()) continue
        val k = part.substringBefore('=')
        val v = if ('=' in part) part.substringAfter('=') else ""
        val decoded = runCatching { URLDecoder.decode(v, "UTF-8") }.getOrElse { throw PairUriException(bad) }
        params.putIfAbsent(k, decoded)
    }
    if (params["v"] != "2") throw PairUriException("Diese Kopplungsadresse ist für eine andere Version von Aether. Aktualisiere Aether am Laptop oder die App.")

    val hosts = params["h"].orEmpty().split(',').map { it.trim() }.filter { it.isNotEmpty() }
    if (hosts.isEmpty() || hosts.any { !ipv4.matches(it) }) throw PairUriException("Die Kopplungsadresse nennt keine gültige Adresse des Laptops.")
    val port = params["p"]?.toIntOrNull()?.takeIf { it in 1..65535 } ?: throw PairUriException("Die Kopplungsadresse nennt keinen gültigen Port.")
    val fp = params["fp"].orEmpty().lowercase()
    if (!hex64.matches(fp)) throw PairUriException("Der Fingerabdruck in der Kopplungsadresse ist unvollständig.")
    val code = params["c"].orEmpty()
    if (!sixDigits.matches(code)) throw PairUriException("Der Kopplungscode fehlt oder hat nicht sechs Ziffern.")
    val name = params["n"].orEmpty().filterNot { it.isISOControl() }.trim().take(MaxNameLength).trim().ifEmpty { "Laptop" }
    return PairInfo(name, hosts.distinct(), port, fp, code)
}

/** Tailscale hands out addresses from 100.64.0.0/10; everything else counts as the home network (WLAN). */
fun isTailscale(ip: String): Boolean {
    val parts = ip.split('.')
    return parts.size == 4 && parts[0] == "100" && (parts[1].toIntOrNull() ?: -1) in 64..127
}
