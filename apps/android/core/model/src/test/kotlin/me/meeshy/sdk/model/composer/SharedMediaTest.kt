package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import org.junit.Test

/** Les pièces de mes conversations que sert le serveur (#23090), miroir de `ConversationSourceQuery` et `MeeshySpaceFilter`. */
class SharedMediaTest {

    private val item = SharedMediaItem(
        id = "p1", messageId = "m1", conversationId = "c1", originalName = "Plage.jpg", mimeType = "image/jpeg", fileSize = 12,
        fileUrl = "/f/p1", thumbnailUrl = "/t/p1", uploadedBy = "lea", createdAt = "2026-12-03T10:00:00.000Z",
        senderName = "Léa", conversationTitle = "Vacances",
    )

    @Test
    fun `une pièce servie devient un fichier à joindre, avec sa conversation et sa miniature`() {
        assertThat(item.asShareableFile()).isEqualTo(
            ShareableFile(
                "p1", "c1", "lea", "Léa", "Plage.jpg", "image/jpeg", "/f/p1", 12, ConversationMediaKind.VISUAL,
                Instant.parse("2026-12-03T10:00:00Z").toEpochMilli(), "Vacances", "/t/p1",
            ),
        )
    }

    @Test
    fun `sans conversation, son verrou ne se juge pas et elle ne se montre pas`() {
        assertThat(item.copy(conversationId = null).asShareableFile()).isNull()
        assertThat(item.copy(conversationId = "").asShareableFile()).isNull()
    }

    @Test
    fun `sans adresse elle ne se montre pas`() = assertThat(item.copy(fileUrl = "").asShareableFile()).isNull()

    @Test
    fun `chaque famille garde les siennes, Conversations les garde toutes`() {
        val files = listOf("image/png", "video/mp4", "audio/mpeg", "application/pdf", "text/vcard").map { mime ->
            item.copy(id = mime, mimeType = mime).asShareableFile()!!
        }
        fun kept(filter: ComposerFilesFilter) = files.filter(filter::admits).map { it.attachmentId }
        assertThat(kept(ComposerFilesFilter.MEDIA)).containsExactly("image/png", "video/mp4")
        assertThat(kept(ComposerFilesFilter.AUDIOS)).containsExactly("audio/mpeg")
        assertThat(kept(ComposerFilesFilter.DOCUMENTS)).containsExactly("application/pdf", "text/vcard")
        assertThat(kept(ComposerFilesFilter.CONVERSATIONS)).hasSize(5)
    }

    @Test
    fun `une famille se demande sans frappe, Conversations attend un nom, les puces de l'appareil ne demandent rien`() {
        assertThat(SharedMediaAsk.of(ComposerFilesFilter.MEDIA, "  ")!!.asks).isTrue()
        assertThat(SharedMediaAsk.of(ComposerFilesFilter.CONVERSATIONS, "  ")!!.asks).isFalse()
        assertThat(SharedMediaAsk.of(ComposerFilesFilter.CONVERSATIONS, " plage ")!!.text).isEqualTo("plage")
        assertThat(ComposerFilesFilter.entries.filter { SharedMediaAsk.of(it, "a") == null })
            .containsExactly(
                ComposerFilesFilter.RECENTS, ComposerFilesFilter.PDF, ComposerFilesFilter.ARCHIVES,
                ComposerFilesFilter.SCENES, ComposerFilesFilter.STORIES, ComposerFilesFilter.REELS, ComposerFilesFilter.POSTS,
            )
    }

    @Test
    fun `une puce de scènes ne garde aucun fichier d'une conversation`() {
        val scenes = ComposerFilesFilter.entries.filter { it.scenes.isNotEmpty() }
        assertThat(scenes).containsExactly(
            ComposerFilesFilter.SCENES, ComposerFilesFilter.STORIES, ComposerFilesFilter.REELS, ComposerFilesFilter.POSTS,
        )
        assertThat(scenes.filter { it.admits(item.asShareableFile()!!) }).isEmpty()
        assertThat(item.asShareableFile()!!.isPublished).isFalse()
    }
}
