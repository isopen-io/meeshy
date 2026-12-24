package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.e2ee.content.E2eeAttachmentKind
import me.meeshy.core.e2ee.content.E2eeAttachmentPointer
import me.meeshy.core.e2ee.content.E2eeSealedPlace
import org.junit.Test

/** #26305 — ce que l'auteur a écrit et le repli d'un appareil ancien ne se confondent jamais. */
class EndToEndDraftTest {
    private val key = "A".repeat(86) + "=="
    private val pointer = E2eeAttachmentPointer(
        contentType = "image/jpeg", digest = "A".repeat(43) + "=", id = "0123456789abcdef01234567", key = key,
        kind = E2eeAttachmentKind.IMAGE, scheme = "client-v1", size = 3,
    )

    @Test
    fun aText_isItsOwnText() {
        val content = EndToEndDraft("Bonjour", "fr").sealedIn("c1", "cid_1", 0L)
        assertThat(content.text).isEqualTo("Bonjour")
        assertThat(content.caption).isNull()
        assertThat(content.displayText).isEqualTo("Bonjour")
    }

    @Test
    fun aPiece_carriesItsCaption_andTheFallbackOfOlderReaders() {
        val content = EndToEndDraft("Regarde", "fr", attachments = listOf(pointer), fallback = "Pièce chiffrée").sealedIn("c1", "cid_1", 0L)
        assertThat(content.text).isEqualTo("Pièce chiffrée")
        assertThat(content.displayText).isEqualTo("Regarde")
        assertThat(content.encoded()).isNotEmpty()
    }

    @Test
    fun aPlaceAlone_travelsInside_withoutACaptionNobodyWrote() {
        val place = E2eeSealedPlace(latitude = 48.85, longitude = 2.35)
        val content = EndToEndDraft("", "fr", place = place, fallback = "Pièce chiffrée").sealedIn("c1", "cid_1", 0L)
        assertThat(content.location).isEqualTo(place)
        assertThat(content.caption).isNull()
        assertThat(content.encoded()).isNotEmpty()
    }

    @Test
    fun aDraft_neverPrintsItsClear() {
        assertThat(EndToEndDraft("secret", "fr").toString()).doesNotContain("secret")
    }
}
