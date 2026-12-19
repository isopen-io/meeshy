package me.meeshy.sdk.model.push

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #21303 : la bannière d'un autre compte enregistré informe ; elle ne sonne pas, ne retire rien, n'agit pour personne. */
class OtherAccountBannerTest {

    @Test
    fun `un message d'un autre compte s'affiche`() {
        assertThat(OtherAccountBanner.shows(mapOf("type" to "new_message", "conversationId" to "c1", "body" to "Salut"))).isTrue()
    }

    @Test
    fun `un appel d'un autre compte ne sonne pas sous le compte actif`() {
        val ring = mapOf("type" to "call", "callId" to "call-1", "callerUserId" to "x", "conversationId" to "c1")

        assertThat(OtherAccountBanner.shows(ring)).isFalse()
        assertThat(OtherAccountBanner.shows(mapOf("type" to "call_cancel", "callId" to "call-1"))).isFalse()
    }

    @Test
    fun `une revocation d'un autre compte ne retire rien`() {
        assertThat(OtherAccountBanner.shows(mapOf("type" to "notification_revoked", "notificationIds" to "n1"))).isFalse()
    }

    @Test
    fun `une banniere qui ne mene nulle part ne s'affiche pas pour un autre compte`() {
        assertThat(OtherAccountBanner.shows(mapOf("type" to "battery_pull"))).isFalse()
    }
}
