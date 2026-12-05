package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.poll.PollCreateOutcome
import org.junit.Test

/** #21277 — ce que la feuille de création dit sous le formulaire : le doublon, sinon ce qui a manqué à l'envoi. */
class PollComposeNoticeTest {

    @Test
    fun `sans doublon ni échec la feuille ne dit rien`() {
        assertThat(composeNotice(duplicate = false, failure = null)).isNull()
    }

    @Test
    fun `un refus et une coupure ont chacun leur phrase`() {
        assertThat(composeNotice(duplicate = false, failure = PollCreateOutcome.REFUSED)).isEqualTo(R.string.poll_compose_refused)
        assertThat(composeNotice(duplicate = false, failure = PollCreateOutcome.OFFLINE)).isEqualTo(R.string.poll_compose_offline)
    }

    @Test
    fun `le doublon se dit d'abord, puisqu'il empêche l'envoi`() {
        assertThat(composeNotice(duplicate = true, failure = PollCreateOutcome.OFFLINE)).isEqualTo(R.string.poll_compose_duplicate)
    }
}
