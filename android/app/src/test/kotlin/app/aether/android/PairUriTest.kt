package app.aether.android

import app.aether.android.pair.MaxNameLength
import app.aether.android.pair.PairUriException
import app.aether.android.pair.isTailscale
import app.aether.android.pair.parsePairUri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PairUriTest {
    private val fp = "ab".repeat(32)
    private val good = "aether://pair?v=2&n=Mein%20Laptop&h=192.168.1.20,100.101.2.3&p=4518&fp=$fp&c=123456"

    @Test
    fun readsAllFields() {
        val info = parsePairUri(good)
        assertEquals("Mein Laptop", info.name)
        assertEquals(listOf("192.168.1.20", "100.101.2.3"), info.hosts)
        assertEquals(4518, info.port)
        assertEquals(fp, info.fingerprint)
        assertEquals("123456", info.code)
    }

    @Test
    fun toleratesWhitespaceUpperCaseFingerprintAndFieldOrder() {
        val info = parsePairUri("  aether://pair?c=000042&fp=${fp.uppercase()}&p=1&h=10.0.0.5&v=2  \n")
        assertEquals(fp, info.fingerprint)
        assertEquals("000042", info.code)
        assertEquals("Laptop", info.name)
    }

    private fun refused(text: String): String = assertThrows(PairUriException::class.java) { parsePairUri(text) }.message!!

    @Test
    fun refusesBrokenInput() {
        assertTrue(refused("").contains("keine Kopplungsadresse"))
        assertTrue(refused("https://192.168.1.20:4518").contains("keine Kopplungsadresse"))
        assertTrue(refused("aether://pair").contains("keine Kopplungsadresse"))
        assertTrue(refused(good.replace("v=2", "v=1")).contains("andere Version"))
        assertTrue(refused(good.replace("v=2&", "")).contains("andere Version"))
        assertTrue(refused(good.replace("h=192.168.1.20,100.101.2.3", "h=")).contains("Adresse"))
        assertTrue(refused(good.replace("192.168.1.20", "laptop.local")).contains("Adresse"))
        assertTrue(refused(good.replace("192.168.1.20", "192.168.1.256")).contains("Adresse"))
        assertTrue(refused(good.replace("p=4518", "p=0")).contains("Port"))
        assertTrue(refused(good.replace("p=4518", "p=70000")).contains("Port"))
        assertTrue(refused(good.replace("p=4518", "p=abc")).contains("Port"))
        assertTrue(refused(good.replace(fp, fp.dropLast(2))).contains("Fingerabdruck"))
        assertTrue(refused(good.replace(fp, fp.dropLast(1) + "g")).contains("Fingerabdruck"))
        assertTrue(refused(good.replace("c=123456", "c=12345")).contains("sechs Ziffern"))
        assertTrue(refused(good.replace("c=123456", "c=12a456")).contains("sechs Ziffern"))
        assertTrue(refused(good.replace("&c=123456", "")).contains("sechs Ziffern"))
        assertTrue(refused(good.replace("n=Mein%20Laptop", "n=%ZZ")).contains("keine Kopplungsadresse"))
    }

    @Test
    fun theComputerNameIsCutAndFreeOfControlCharacters() {
        val long = parsePairUri("aether://pair?v=2&n=${"A".repeat(100_000)}&h=10.0.0.5&p=1&fp=$fp&c=000042")
        assertEquals(MaxNameLength, long.name.length)
        val sneaky = parsePairUri("aether://pair?v=2&n=Studio%0A%1B%5B31mFremd%00&h=10.0.0.5&p=1&fp=$fp&c=000042")
        assertEquals("Studio[31mFremd", sneaky.name)
        assertEquals("Laptop", parsePairUri("aether://pair?v=2&n=%0A%0D&h=10.0.0.5&p=1&fp=$fp&c=000042").name)
    }

    @Test
    fun tellsTailscaleFromHomeNetwork() {
        assertTrue(isTailscale("100.64.0.1"))
        assertTrue(isTailscale("100.127.255.254"))
        assertFalse(isTailscale("100.63.0.1"))
        assertFalse(isTailscale("100.128.0.1"))
        assertFalse(isTailscale("192.168.1.20"))
    }
}
