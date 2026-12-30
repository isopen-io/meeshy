package me.meeshy.ui.component.composer

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.AudioKind
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** #21810 — une prise du micro part comme un vocal ; un fichier produit ailleurs ne déclare rien. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerPickedVoiceTest {

    private val context get() = RuntimeEnvironment.getApplication()

    private fun take(): File = File.createTempFile("take", ".m4a", context.cacheDir).apply { writeBytes(byteArrayOf(1, 2, 3)) }

    @Test
    fun `la prise du micro se declare un vocal`() = runBlocking {
        val item = ComposerPickedMedia.voice(context, take()).read()

        assertThat(item?.audioKind).isEqualTo(AudioKind.VOICE)
        assertThat(item?.mimeType).isEqualTo("audio/mp4")
        assertThat(item?.sizeBytes).isEqualTo(3L)
    }

    @Test
    fun `un fichier que l'application vient de produire ne declare aucune nature`() = runBlocking {
        assertThat(ComposerPickedMedia.produced(context, take(), "son.m4a", "audio/mp4").read()?.audioKind).isNull()
    }
}
