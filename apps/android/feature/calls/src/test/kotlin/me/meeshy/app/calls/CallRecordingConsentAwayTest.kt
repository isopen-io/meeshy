package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingPhase
import org.junit.Test

/**
 * #24265 — la demande d'enregistrement quand l'écran d'appel n'est pas en grand, miroir de iOS `CallRecordingConsentAway`
 * (#24226) : une feuille sur toute l'app quand l'appel est réduit, et les actions de la notification d'arrière-plan. Fail-closed :
 * fermer ne répond rien, une action ne répond qu'à la demande en cours, et sans réponse rien ne s'enregistre.
 */
class CallRecordingConsentAwayTest {

    private fun pending(recordingId: String = "r1", mustAnswer: Boolean = true) =
        CallRecordingPhase.Pending("c1", recordingId, "u-awa", mine = false, mustAnswer = mustAnswer)

    private fun question(
        phase: CallRecordingPhase = pending(),
        callReduced: Boolean = true,
        dismissed: String? = null,
    ) = CallRecordingConsentAway.question(phase, CallRecordingKind.AUDIO, "Awa", callReduced, dismissed)

    @Test
    fun `appel reduit, la demande devient une feuille qui nomme celui qui demande`() {
        val asked = question()

        assertThat(asked?.recordingId).isEqualTo("r1")
        assertThat(asked?.requesterName).isEqualTo("Awa")
        assertThat(asked?.kind).isEqualTo(CallRecordingKind.AUDIO)
    }

    @Test
    fun `appel en grand, la carte de l'ecran d'appel suffit, aucune feuille`() {
        assertThat(question(callReduced = false)).isNull()
    }

    @Test
    fun `fermer la feuille ne repond rien et ne la rouvre pas pour la meme demande`() {
        assertThat(question(dismissed = "r1")).isNull()
    }

    @Test
    fun `une autre demande rouvre la feuille meme apres une fermeture`() {
        assertThat(question(phase = pending("r2"), dismissed = "r1")?.recordingId).isEqualTo("r2")
    }

    @Test
    fun `pas de feuille pour qui n'a pas a repondre ni hors d'une demande`() {
        assertThat(question(phase = pending(mustAnswer = false))).isNull()
        assertThat(question(phase = CallRecordingPhase.Idle)).isNull()
        assertThat(question(phase = CallRecordingPhase.Recording("c1", "r1", "u-awa", mine = false))).isNull()
    }

    @Test
    fun `une action repond a la demande en cours, Accepter oui, Refuser non`() {
        val accept = CallRecordingConsentNotification.answer(CallRecordingConsentNotification.ACTION_ACCEPT, "r1", pending())
        val refuse = CallRecordingConsentNotification.answer(CallRecordingConsentNotification.ACTION_REFUSE, "r1", pending())

        assertThat(accept).isTrue()
        assertThat(refuse).isFalse()
    }

    @Test
    fun `une action sur une demande close ou autre ne repond rien (fail-closed)`() {
        val accept = CallRecordingConsentNotification.ACTION_ACCEPT
        assertThat(CallRecordingConsentNotification.answer(accept, "r1", CallRecordingPhase.Idle)).isNull()
        assertThat(CallRecordingConsentNotification.answer(accept, "r1", pending("r2"))).isNull()
        assertThat(CallRecordingConsentNotification.answer(accept, "r1", pending(mustAnswer = false))).isNull()
        assertThat(CallRecordingConsentNotification.answer(accept, "r1", CallRecordingPhase.Recording("c1", "r1", "u", false))).isNull()
        assertThat(CallRecordingConsentNotification.answer(accept, "", pending(""))).isNull()
        assertThat(CallRecordingConsentNotification.answer("autre", "r1", pending())).isNull()
    }
}
