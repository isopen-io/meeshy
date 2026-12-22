package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallEndedChoicesTest {
    @Test
    fun `la messagerie prime sur Reessayer, meme quand les deux valent`() {
        listOf(false, true).forEach { canRetry ->
            assertThat(CallEndedChoices.resolve(canRetry = canRetry, offersVoicemail = true))
                .containsExactly(CallEndedChoice.LeaveMessage, CallEndedChoice.Close).inOrder()
        }
    }

    @Test
    fun `un echec passager sans messagerie offre Reessayer puis Fermer`() {
        assertThat(CallEndedChoices.resolve(canRetry = true, offersVoicemail = false))
            .containsExactly(CallEndedChoice.Retry, CallEndedChoice.Close).inOrder()
    }

    @Test
    fun `une fin ordinaire ne propose rien`() {
        assertThat(CallEndedChoices.resolve(canRetry = false, offersVoicemail = false)).isEmpty()
    }

    @Test
    fun `jamais trois actions ensemble et Fermer est toujours a droite`() {
        for (retry in listOf(false, true)) for (mail in listOf(false, true)) {
            val choices = CallEndedChoices.resolve(retry, mail)
            assertThat(choices.size).isAtMost(2)
            if (choices.isNotEmpty()) assertThat(choices.last()).isEqualTo(CallEndedChoice.Close)
        }
    }
}
