package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.call.CallAudioRouteKind
import org.junit.Test

/** #20583 — en talkie croisé sur haut-parleur, la voix de l'autre ne lui revient pas en écho (iso `TalkieDuplexTests`). */
class TalkieMicSessionLawTest {

    @Test
    fun `micro ouvert, la voix recue se tait sur ce que le micro entend`() {
        listOf(CallAudioRouteKind.Speaker, CallAudioRouteKind.Earpiece, CallAudioRouteKind.Other).forEach {
            assertWithMessage(it.name).that(TalkieMicSessionLaw.incomingAudible(micOpen = true, output = it)).isFalse()
        }
    }

    @Test
    fun `une route inconnue ne prouve aucune sortie personnelle`() {
        assertThat(TalkieMicSessionLaw.incomingAudible(micOpen = true, output = null)).isFalse()
    }

    @Test
    fun `avec des ecouteurs, on s'entend a deux`() {
        listOf(CallAudioRouteKind.Wired, CallAudioRouteKind.Bluetooth, CallAudioRouteKind.Usb, CallAudioRouteKind.HearingAid).forEach {
            assertWithMessage(it.name).that(TalkieMicSessionLaw.incomingAudible(micOpen = true, output = it)).isTrue()
        }
    }

    @Test
    fun `micro ferme, la voix s'entend partout`() {
        (CallAudioRouteKind.entries + null).forEach {
            assertThat(TalkieMicSessionLaw.incomingAudible(micOpen = false, output = it)).isTrue()
        }
    }
}
