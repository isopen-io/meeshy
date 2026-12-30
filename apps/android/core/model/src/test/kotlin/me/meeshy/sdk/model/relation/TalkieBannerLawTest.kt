package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le bandeau du talkie reçu (#18821, iso `TalkieBannerLaw` iOS, #18820) : couper, répondre, et qui il montre. */
class TalkieBannerLawTest {

    private val alice = TalkieSpeaker("t1", "alice", openedAtMs = 0, maxDurationMs = 30_000, name = "Alice")
    private val bob = TalkieSpeaker("t2", "bob", openedAtMs = 0, maxDurationMs = 30_000, name = "Bob")

    @Test
    fun `le bandeau montre la voix qui sonne, sinon celui a qui l'on repond, sinon rien`() {
        assertThat(TalkieBannerLaw.speaker(active = alice, replyingTo = bob)).isEqualTo(alice)
        assertThat(TalkieBannerLaw.speaker(active = null, replyingTo = bob)).isEqualTo(bob)
        assertThat(TalkieBannerLaw.speaker(active = null, replyingTo = null)).isNull()
    }

    @Test
    fun `Couper tant que la voix sonne, Parler seulement si l'emission est ouverte, rien de grise`() {
        assertThat(TalkieBannerLaw.actions(speakerIsLive = true, offered = true))
            .containsExactly(TalkieBannerAction.MUTE, TalkieBannerAction.TALK).inOrder()
        assertThat(TalkieBannerLaw.actions(speakerIsLive = true, offered = false)).containsExactly(TalkieBannerAction.MUTE)
        assertThat(TalkieBannerLaw.actions(speakerIsLive = false, offered = true)).containsExactly(TalkieBannerAction.TALK)
        assertThat(TalkieBannerLaw.actions(speakerIsLive = false, offered = false)).isEmpty()
    }

    @Test
    fun `maintenir Parler repond a la voix qui sonne, et le bandeau reste tant que la reponse part`() {
        val pressed = TalkieBannerLaw.replyingTo(pressed = true, live = alice, current = null, sending = false)
        assertThat(pressed).isEqualTo(alice)

        val voiceEnded = TalkieBannerLaw.replyingTo(pressed = true, live = null, current = pressed, sending = true)
        assertThat(voiceEnded).isEqualTo(alice)

        val released = TalkieBannerLaw.replyingTo(pressed = false, live = null, current = voiceEnded, sending = true)
        assertThat(released).isEqualTo(alice)

        val gone = TalkieBannerLaw.replyingTo(pressed = false, live = null, current = released, sending = false)
        assertThat(gone).isNull()
    }

    @Test
    fun `un doigt leve sans reponse en cours ne garde personne`() {
        assertThat(TalkieBannerLaw.replyingTo(pressed = false, live = alice, current = null, sending = false)).isNull()
    }

    @Test
    fun `repondre a une voix qui sonne la laisse a l'ecran, avec Couper et Parler`() {
        val replyingTo = TalkieBannerLaw.replyingTo(pressed = true, live = alice, current = null, sending = true)
        val shown = TalkieBannerLaw.speaker(active = alice, replyingTo = replyingTo)

        assertThat(shown).isEqualTo(alice)
        assertThat(TalkieBannerLaw.actions(speakerIsLive = shown == alice, offered = true))
            .containsExactly(TalkieBannerAction.MUTE, TalkieBannerAction.TALK).inOrder()
    }
}
