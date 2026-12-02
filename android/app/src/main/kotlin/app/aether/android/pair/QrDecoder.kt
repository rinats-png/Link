package app.aether.android.pair

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer

/** Finds a QR code in a greyscale frame (the camera's Y plane). [stride] is the row length in bytes. */
class QrDecoder {
    private val reader = MultiFormatReader().apply {
        setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.TRY_HARDER to true))
    }

    fun decode(luma: ByteArray, width: Int, height: Int, stride: Int = width): String? {
        return try {
            val source = PlanarYUVLuminanceSource(luma, stride, height, 0, 0, width, height, false)
            reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
        } catch (e: Exception) {
            // Not found, unreadable, or ZXing tripping over a damaged frame: wait for the next frame.
            null
        } finally {
            reader.reset()
        }
    }
}
