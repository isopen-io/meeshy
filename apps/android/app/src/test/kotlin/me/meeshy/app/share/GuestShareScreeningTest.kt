package me.meeshy.app.share

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance
import me.meeshy.sdk.model.guest.GuestAttachmentKind
import me.meeshy.sdk.model.guest.GuestAttachmentRefusal
import me.meeshy.sdk.model.guest.GuestAttachmentScreening
import org.junit.Test

/** #13531 — le partage entrant d'un invité restreint passe la même loi que son composeur, avant toute feuille. */
class GuestShareScreeningTest {

    private fun file(name: String, mime: String): MediaUploadItem = MediaUploadItem(byteArrayOf(1), name, mime)

    private val textAndAudio = GuestAttachmentAllowance(listOf(GuestAttachmentKind.TEXT, GuestAttachmentKind.AUDIO))

    @Test
    fun a_photo_shared_by_a_text_and_audio_guest_is_held_back_and_named_while_the_voice_note_goes_on() {
        val outcome = GuestShareScreening.screen(listOf(file("IMG_1.jpg", "image/jpeg"), file("note.m4a", "audio/mp4")), textAndAudio)

        assertThat(outcome.items.map { it.fileName }).containsExactly("note.m4a")
        assertThat(outcome.refusals).containsExactly(
            GuestAttachmentScreening.Refusal("IMG_1.jpg", GuestAttachmentRefusal.Reason.KIND_NOT_ALLOWED),
        )
    }

    @Test
    fun a_member_or_an_unrestricted_guest_shares_everything() {
        val items = listOf(file("IMG_1.jpg", "image/jpeg"), file("c.pdf", "application/pdf"))

        assertThat(GuestShareScreening.screen(items, null).items).isEqualTo(items)
        assertThat(GuestShareScreening.screen(items, GuestAttachmentAllowance.UNRESTRICTED).items).isEqualTo(items)
        assertThat(GuestShareScreening.screen(items, null).refusals).isEmpty()
    }

    @Test
    fun a_guest_whose_link_closes_every_family_shares_no_file() {
        val outcome = GuestShareScreening.screen(listOf(file("note.txt", "text/plain")), GuestAttachmentAllowance.CLOSED)

        assertThat(outcome.items).isEmpty()
        assertThat(outcome.refusals.single().fileName).isEqualTo("note.txt")
    }
}
