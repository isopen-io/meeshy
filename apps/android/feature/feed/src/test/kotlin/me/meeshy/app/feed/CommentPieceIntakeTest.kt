package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadSource
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.ui.component.composer.ComposerPickedMedia
import org.junit.Test

/** #26812 — la tuile d'une pièce de commentaire paraît au moment du choix, avant sa copie ; une pièce ratée le dit. */
@OptIn(ExperimentalCoroutinesApi::class)
class CommentPieceIntakeTest {

    private val uploader: CommentMediaUploader = mockk()
    private var unusable = 0

    private fun TestScope.intake(): CommentPieceIntake {
        coEvery { uploader.upload(any()) } answers {
            val name = firstArg<MediaUploadItem>().fileName
            NetworkResult.Success(listOf(UploadedMedia("m-$name", "https://x/$name", "image/jpeg", 2, 10, 10, null, null)))
        }
        return CommentPieceIntake(CoroutineScope(backgroundScope.coroutineContext + UnconfinedTestDispatcher(testScheduler)), uploader) { unusable++ }
    }

    private fun photo(name: String) = MediaUploadItem(byteArrayOf(1), name, "image/jpeg")
    private fun picked(name: String, read: suspend () -> MediaUploadItem?) =
        ComposerPickedMedia("content://media/$name", ComposerPickedMedia.Description(name, "image/jpeg"), read = read)

    @Test
    fun `les tuiles paraissent au moment du choix, a l'adresse choisie, avant toute copie`() = runTest {
        val copy = CompletableDeferred<MediaUploadItem?>()
        val intake = intake()

        intake.pick(listOf(picked("a.jpg") { copy.await() }, picked("b.jpg") { copy.await() }))

        val pieces = intake.tray.value.pieces
        assertThat(pieces.map { it.origin }).containsExactly("content://media/a.jpg", "content://media/b.jpg").inOrder()
        assertThat(pieces.map { it.isArriving }).containsExactly(true, true)
        assertThat(intake.tray.value.isUploading).isTrue()
    }

    @Test
    fun `une piece dit ce qu'elle est des que son fournisseur repond, puis se televerse une fois copiee`() = runTest {
        val copy = CompletableDeferred<MediaUploadItem?>()
        val said = CompletableDeferred<ComposerPickedMedia.Description>()
        val intake = intake()
        intake.pick(listOf(ComposerPickedMedia("content://media/1", describe = { said.await() }, read = { copy.await() })))
        assertThat(intake.tray.value.pieces.single().item.mimeType).isEmpty()

        said.complete(ComposerPickedMedia.Description("clip.mp4", "video/mp4"))
        assertThat(intake.tray.value.pieces.single().isVideo).isTrue()
        assertThat(intake.tray.value.attachmentIds).isEmpty()

        copy.complete(photo("clip.mp4"))
        assertThat(intake.tray.value.pieces.single().isArriving).isFalse()
        assertThat(intake.tray.value.attachmentIds).containsExactly("m-clip.mp4")
    }

    @Test
    fun `une piece illisible quitte le bandeau et le dit, les autres partent`() = runTest {
        val intake = intake()

        intake.pick(listOf(picked("a.jpg") { null }, picked("b.jpg") { error("flux ferme") }, picked("c.jpg") { photo("c.jpg") }))

        assertThat(intake.tray.value.attachmentIds).containsExactly("m-c.jpg")
        assertThat(intake.tray.value.pieces).hasSize(1)
        assertThat(unusable).isEqualTo(2)
    }

    @Test
    fun `trois pieces se copient a la fois, jamais plus`() = runTest {
        val copies = List(5) { CompletableDeferred<MediaUploadItem?>() }
        var started = 0
        val intake = intake()

        intake.pick(copies.mapIndexed { i, copy -> picked("p$i.jpg") { started++; copy.await() } })
        assertThat(intake.tray.value.pieces).hasSize(5)
        assertThat(started).isEqualTo(3)

        copies.first().complete(photo("p0.jpg"))
        assertThat(started).isEqualTo(4)
    }

    @Test
    fun `une piece retiree pendant sa copie ne revient pas, et son fichier quitte le disque`() = runTest {
        val file = File(File(Files.createTempDirectory("comments").toFile(), MediaIntake.DIRECTORY).apply { mkdirs() }, "a").apply { writeBytes(byteArrayOf(1)) }
        val copy = CompletableDeferred<MediaUploadItem?>()
        val intake = intake()
        intake.pick(listOf(picked("a.jpg") { copy.await() }))

        intake.remove(intake.tray.value.pieces.single().id)
        copy.complete(MediaUploadItem(MediaUploadSource.OnDisk(file), "a.jpg", "image/jpeg"))

        assertThat(intake.tray.value.pieces).isEmpty()
        assertThat(file.exists()).isFalse()
        assertThat(unusable).isEqualTo(0)
    }

    @Test
    fun `au dela du plafond, les pieces de trop sont refusees avec un avertissement et rendent leur fichier`() = runTest {
        var discarded = 0
        val intake = intake()
        var warnings = 0
        val listening = launch(UnconfinedTestDispatcher(testScheduler)) { intake.refusals.collect { warnings++ } }

        intake.pick(
            List(CommentAttachmentTray.MAX_PIECES + 2) { i ->
                ComposerPickedMedia("content://media/$i", ComposerPickedMedia.Description("p$i.jpg", "image/jpeg"), discard = { discarded++ }, read = { photo("p$i.jpg") })
            },
        )

        assertThat(intake.tray.value.pieces).hasSize(CommentAttachmentTray.MAX_PIECES)
        assertThat(discarded).isEqualTo(2)
        assertThat(warnings).isEqualTo(1)
        assertThat(unusable).isEqualTo(1)
        listening.cancel()
    }
}
