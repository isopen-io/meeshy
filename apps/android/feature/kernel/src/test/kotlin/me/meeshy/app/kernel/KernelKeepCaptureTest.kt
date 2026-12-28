package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.Color
import android.media.ExifInterface
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Une photo sans nom porte la date de sa prise de vue, lue dans les octets que la garde tient déjà (#24594). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelKeepCaptureTest {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = appScope.cancel()

    private fun photo(takenAt: String?): ByteArray {
        val file = File.createTempFile("prise", ".jpg")
        try {
            val bitmap = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
            if (takenAt != null) {
                ExifInterface(file.path).apply {
                    setAttribute(ExifInterface.TAG_DATETIME_ORIGINAL, takenAt)
                    saveAttributes()
                }
            }
            return file.readBytes()
        } finally {
            file.delete()
        }
    }

    private fun keptName(bytes: ByteArray, name: String? = null): String = runBlocking {
        val url = "https://cdn.meeshy.me/6f1c2a"
        val parts = KeepParts(HostGateway(), appScope, fetcher = MapFetcher(mapOf(url to KernelKeepFetch.Read(bytes))))
        withTimeout(5_000) { parts.coordinator.isAvailable.first { it } }
        parts.coordinator.keep(listOf(keepRequest(url, name = name, mimeType = "image/jpeg")))
        withTimeout(5_000) { parts.navigator.navigation.first { it != null } }
        checkNotNull(parts.coordinator.take()).items.single().name
    }

    @Test
    fun `une photo sans nom prend la date de sa prise de vue`() {
        assertThat(keptName(photo("2024:07:14 18:32:05"))).isEqualTo("Photo 2024-07-14 18.32.05.jpg")
    }

    @Test
    fun `sans date de prise de vue, l'instant de l'ajout sert`() {
        assertThat(keptName(photo(null))).isEqualTo("Photo 2026-12-18 09.41.07.jpg")
    }

    @Test
    fun `une photo nommee garde son nom`() {
        assertThat(keptName(photo("2024:07:14 18:32:05"), name = "plage.jpg")).isEqualTo("plage.jpg")
    }

    /** #26578 : un nom fabriqué par une app ne nomme rien, la prise de vue si. */
    @Test
    fun `une photo au nom fabrique prend la date de sa prise de vue`() {
        val made = listOf("3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.jpg", "image_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.jpg")

        assertThat(made.map { keptName(photo("2024:07:14 18:32:05"), name = it) }.toSet()).containsExactly("Photo 2024-07-14 18.32.05.jpg")
    }

    @Test
    fun `une date impossible ne nomme rien`() {
        listOf("0000:00:00 00:00:00", "2024:02:31 10:00:00", "    :  :     :  :  ", "hier", "2024:07:14 18:32:05/../a").forEach {
            assertThat(KernelKeepStamp.ofCapture(it)).isNull()
        }
        assertThat(KernelKeepStamp.ofCapture("2024:07:14 18:32:05")).isEqualTo("2024-07-14 18.32.05")
    }
}
