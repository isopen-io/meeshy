package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class IncomingCallFullScreenLawTest {

    private fun decide(sdkInt: Int, can: Boolean, invited: Boolean = false) =
        IncomingCallFullScreenLaw.decide(sdkInt, can, invited)

    @Test
    fun `API 33 plein ecran sans question meme si le droit se lit refuse`() {
        assertThat(decide(33, can = false)).isEqualTo(IncomingCallFullScreenOutcome.FullScreen)
        assertThat(decide(26, can = false)).isEqualTo(IncomingCallFullScreenOutcome.FullScreen)
    }

    @Test
    fun `API 34 droit accorde plein ecran`() {
        assertThat(decide(34, can = true)).isEqualTo(IncomingCallFullScreenOutcome.FullScreen)
        assertThat(decide(36, can = true, invited = true)).isEqualTo(IncomingCallFullScreenOutcome.FullScreen)
    }

    @Test
    fun `API 34 droit refuse notification et invitation due`() {
        assertThat(decide(34, can = false)).isEqualTo(IncomingCallFullScreenOutcome.NotificationAndInvite)
        assertThat(decide(36, can = false)).isEqualTo(IncomingCallFullScreenOutcome.NotificationAndInvite)
    }

    @Test
    fun `invitation deja faite pas de seconde`() {
        assertThat(decide(34, can = false, invited = true)).isEqualTo(IncomingCallFullScreenOutcome.NotificationOnly)
    }
}
