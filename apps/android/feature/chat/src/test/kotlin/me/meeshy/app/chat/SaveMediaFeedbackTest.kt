package me.meeshy.app.chat

import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.Assert.assertEquals
import org.junit.Test

class SaveMediaFeedbackTest {

    @Test
    fun `un enregistrement reussi se dit par un toast de succes du kit, comme iOS`() {
        assertEquals(SaveMediaFeedback(R.string.image_saved_to_gallery, FeedbackToastKind.SUCCESS), SaveMediaFeedback.of(saved = true))
    }

    @Test
    fun `un echec se dit par un toast d'erreur du kit`() {
        assertEquals(SaveMediaFeedback(R.string.image_save_failed, FeedbackToastKind.ERROR), SaveMediaFeedback.of(saved = false))
    }
}
