package me.meeshy.ui.component.qr

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.kit.MeeshyQrModules
import org.junit.Test

/** Ce que la caméra lit d'un QR montré par un autre appareil (#14617). */
class QrLuminanceReaderTest {
    private val payload = "meeshy-device-link:v1:" + "Ab3_-".repeat(19)

    /** Le QR du kit peint comme un capteur le rend : 4 pixels par module, marge claire, et un remplissage de ligne sombre. */
    private fun frame(text: String, padding: Int): Triple<ByteArray, Int, Int> {
        val matrix = requireNotNull(MeeshyQrModules.encode(text))
        val side = (matrix.size + 2 * MARGIN) * SCALE
        val stride = side + padding
        val bytes = ByteArray(stride * side) { at ->
            val x = at % stride
            val dark = x >= side || matrix[x / SCALE - MARGIN, at / stride / SCALE - MARGIN]
            if (dark) DARK else LIGHT
        }
        return Triple(bytes, side, stride)
    }

    @Test
    fun `reads the code another Meeshy screen draws`() {
        val (bytes, side, stride) = frame(payload, padding = 0)

        assertThat(QrLuminanceReader.read(bytes, side, side, stride)).isEqualTo(payload)
    }

    @Test
    fun `a padded sensor row does not shift the image`() {
        val (bytes, side, stride) = frame(payload, padding = 24)

        assertThat(QrLuminanceReader.read(bytes, side, side, stride)).isEqualTo(payload)
    }

    @Test
    fun `the last sensor row may come without its padding`() {
        val (bytes, side, stride) = frame(payload, padding = 24)

        assertThat(QrLuminanceReader.read(bytes.copyOf(bytes.size - 24), side, side, stride)).isEqualTo(payload)
    }

    @Test
    fun `an image without a code reads nothing`() {
        assertThat(QrLuminanceReader.read(ByteArray(64 * 64) { LIGHT }, 64, 64)).isNull()
    }

    @Test
    fun `a buffer smaller than its image reads nothing`() {
        assertThat(QrLuminanceReader.read(ByteArray(10), 64, 64)).isNull()
    }

    private companion object {
        const val SCALE = 4
        const val MARGIN = 4
        const val DARK: Byte = 16
        const val LIGHT: Byte = -21
    }
}
