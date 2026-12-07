package me.meeshy.app.chat

import me.meeshy.feature.chat.R
import me.meeshy.sdk.feedback.HapticKind
import me.meeshy.sdk.model.MediaSaveOutcome
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.Assert.assertEquals
import org.junit.Test

/** iOS `MediaSaveFlowHost` : Enregistré, Déjà dans la photothèque, ou l'erreur — chacun son toast et son haptique (#22596). */
class SaveMediaFeedbackTest {

    @Test
    fun `un enregistrement reussi se dit par un toast de succes du kit, comme iOS`() {
        assertEquals(
            SaveMediaFeedback(R.string.image_saved_to_gallery, FeedbackToastKind.SUCCESS, HapticKind.SUCCESS),
            SaveMediaFeedback.of(MediaSaveOutcome.SAVED),
        )
    }

    @Test
    fun `un media deja dans la galerie le dit, toast de succes et haptique legere, comme iOS`() {
        assertEquals(
            SaveMediaFeedback(R.string.image_already_in_gallery, FeedbackToastKind.SUCCESS, HapticKind.LIGHT),
            SaveMediaFeedback.of(MediaSaveOutcome.ALREADY_PRESENT),
        )
    }

    @Test
    fun `un echec se dit par un toast d'erreur du kit`() {
        assertEquals(
            SaveMediaFeedback(R.string.image_save_failed, FeedbackToastKind.ERROR, HapticKind.ERROR),
            SaveMediaFeedback.of(MediaSaveOutcome.FAILED),
        )
    }
}
