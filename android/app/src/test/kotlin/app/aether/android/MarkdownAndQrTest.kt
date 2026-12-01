package app.aether.android

import app.aether.android.data.Pairing
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import app.aether.android.pair.QrDecoder
import app.aether.android.ui.components.MdBlock
import app.aether.android.ui.components.inlineMarkdown
import app.aether.android.ui.components.parseMarkdown
import androidx.compose.ui.text.font.FontWeight
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class MarkdownAndQrTest {
    @Test
    fun parsesTheBlocksAgentsWrite() {
        val blocks = parseMarkdown(
            """
            # Titel
            Ein Absatz
            über zwei Zeilen.

            - eins
              - zwei
            1. erst
            - [x] erledigt
            > Zitat
            ```
            val x = 1
            ```
            """.trimIndent(),
        )
        assertEquals(
            listOf(
                MdBlock.Heading(1, "Titel"),
                MdBlock.Paragraph("Ein Absatz über zwei Zeilen."),
                MdBlock.Item("•", "eins", 0),
                MdBlock.Item("•", "zwei", 1),
                MdBlock.Item("1.", "erst", 0),
                MdBlock.Item("•", "erledigt", 0, task = true),
                MdBlock.Quote("Zitat"),
                MdBlock.Code("val x = 1"),
            ),
            blocks,
        )
    }

    @Test
    fun inlineMarksBecomeStylesAndLinksKeepTheirText() {
        val s = inlineMarkdown("Das ist **fett**, *schräg*, `code` und [ein Link](https://x.y).")
        assertEquals("Das ist fett, schräg, code und ein Link.", s.text)
        assertTrue(s.spanStyles.any { it.item.fontWeight == FontWeight.SemiBold && s.text.substring(it.start, it.end) == "fett" })
        assertEquals("2 * 3 * 4", inlineMarkdown("2 * 3 * 4").text)
        assertEquals("ohne `Ende", inlineMarkdown("ohne `Ende").text)
    }

    @Test
    fun decodesAQrCodeFromALumaFrame() {
        val text = "aether://pair?v=2&n=Studio&h=192.168.1.20&p=4518&fp=${"ab".repeat(32)}&c=123456"
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 320, 320)
        val stride = 352 // rows padded like a camera's Y plane
        val luma = ByteArray(stride * matrix.height) { 0xFF.toByte() }
        for (y in 0 until matrix.height) for (x in 0 until matrix.width) if (matrix[x, y]) luma[y * stride + x] = 0
        assertEquals(text, QrDecoder().decode(luma, matrix.width, matrix.height, stride))
        assertNull(QrDecoder().decode(ByteArray(100 * 100) { 0x80.toByte() }, 100, 100))
    }

    @Test
    fun storeSealsTheKeyAndAnUnreadableKeyMeansNotPaired() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dir = tempDir()
        val cipher = TestCipher()
        val store = tempStore(scope, cipher, dir)
        store.save(Pairing("Studio", listOf("192.168.1.20", "100.64.1.2"), 4518, "ab".repeat(32), "0123456789abcdef".repeat(4)))
        val raw = File(dir, "pairing.preferences_pb").readBytes().toString(Charsets.ISO_8859_1)
        assertTrue(raw.contains("192.168.1.20"))
        assertTrue("key stored in clear", !raw.contains("0123456789abcdef"))
        assertEquals("0123456789abcdef".repeat(4), store.current()!!.key)
        // A new wrapping key (Keystore reset): the sealed bytes no longer open.
        cipher.destroy()
        assertNull(store.current())
        store.setKeepAlive(true)
        assertEquals(true, store.keepAlive.first())
        store.clear()
        assertEquals(false, store.keepAlive.first())
        scope.cancel()
    }
}
