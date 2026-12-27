package me.meeshy.app.navigation.graph

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.security.SecureRandom
import kotlinx.coroutines.runBlocking
import me.meeshy.app.composer.inbound.ComposerSeedStore
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** « Publier » et « Garder » depuis l'espace Meeshy en plein écran (#24442) : ce que l'application fournit à l'écran. */
@RunWith(RobolectricTestRunner::class)
class MeeshySpaceStudioTest {

    @get:Rule val folder = TemporaryFolder()

    private val seeds by lazy { ComposerSeedStore(File(folder.root, "inbound").apply { mkdirs() }, { 1_000_000L }, SecureRandom()) }
    private val photo = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte()) + ByteArray(40) { 7 }

    private fun route(bytes: ByteArray, mime: String) = runBlocking {
        val chosen = File(folder.root, "chosen").apply { writeBytes(bytes) }
        MeeshySpaceStudioViewModel(seeds).route(MediaUploadItem.onDisk(chosen, "plage.jpg", mime))
    }

    @Test
    fun `publier ouvre le studio sur une copie à lui, qui survit à l'écran`() {
        val route = checkNotNull(route(photo, "image/jpeg"))
        File(folder.root, "chosen").delete()
        assertThat(route).startsWith("composer?origin=share&seed=")
        val seeded = seeds.take(route.substringAfter("seed=")).single()
        assertThat(seeded.mimeType).isEqualTo("image/jpeg")
        assertThat(seeded.bytes).isEqualTo(photo)
    }

    @Test
    fun `un média que le studio ne prend pas n'ouvre rien`() {
        assertThat(route("un son".toByteArray(), "audio/mpeg")).isNull()
        assertThat(File(folder.root, "inbound").listFiles()).isEmpty()
    }

    @Test
    fun `l'application donne au Kernel une adresse pour les médias choisis`() {
        val android = generateSequence(File(".").canonicalFile) { it.parentFile }.first { File(it, "gradle/libs.versions.toml").isFile }
        assertThat(File(android, "app/src/main/res/xml/file_paths.xml").readText()).contains("path=\"${MediaIntake.DIRECTORY}/\"")
    }
}
