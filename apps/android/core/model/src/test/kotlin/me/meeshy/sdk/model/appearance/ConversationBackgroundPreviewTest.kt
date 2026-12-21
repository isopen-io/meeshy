package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationBackgroundPreviewTest {

    private val photo = ConversationBackgroundResolution.Photo(attachmentId = "att-1", veil = 0.2, blur = 4)

    @Test
    fun `a photo is previewed with the veil and blur being dragged, before anything is saved`() {
        val previewed = photo.previewing(veilDraft = 0.55, blurDraft = 12.4f)
        assertThat(previewed).isEqualTo(ConversationBackgroundResolution.Photo("att-1", 0.55, 12))
    }

    @Test
    fun `the drafts are clamped to the bounds the saved photo obeys`() {
        val previewed = photo.previewing(veilDraft = 3.0, blurDraft = 99f)
        assertThat(previewed).isEqualTo(
            ConversationBackgroundResolution.Photo("att-1", ConversationBackground.PHOTO_VEIL_MAX, ConversationBackground.PHOTO_BLUR_MAX),
        )
        assertThat(photo.previewing(veilDraft = -1.0, blurDraft = -3f)).isEqualTo(ConversationBackgroundResolution.Photo("att-1", 0.0, 0))
    }

    @Test
    fun `a background without veil or blur is previewed as it is`() {
        val solid = ConversationBackgroundResolution.Solid("#112233")
        assertThat(solid.previewing(veilDraft = 0.5, blurDraft = 10f)).isEqualTo(solid)
        assertThat(ConversationBackgroundResolution.Signature.previewing(0.5, 10f)).isEqualTo(ConversationBackgroundResolution.Signature)
    }
}
