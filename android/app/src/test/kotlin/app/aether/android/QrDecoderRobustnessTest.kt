package app.aether.android

import app.aether.android.pair.QrDecoder
import org.junit.Assert.assertNull
import org.junit.Test

/** A damaged camera frame is skipped, never thrown on a camera thread. */
class QrDecoderRobustnessTest {
    @Test
    fun framesThatDoNotFitTheirSizeGiveNothing() {
        val decoder = QrDecoder()
        assertNull(decoder.decode(ByteArray(10), 640, 480, 640))
        assertNull(decoder.decode(ByteArray(640 * 480), 640, 480, 100))
        assertNull(decoder.decode(ByteArray(0), 0, 0, 0))
    }
}
