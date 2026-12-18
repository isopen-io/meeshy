package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallAddressPrivacyTest {
    private val stun = SocketIceServer(urls = listOf("stun:stun.example:3478"))
    private val turn = SocketIceServer(urls = listOf("turn:relay.example:3478", "stun:relay.example:3478"), username = "u", credential = "p")
    private val turns = SocketIceServer(urls = listOf("TURNS:relay.example:443"), username = "u", credential = "p")

    @Test
    fun `le reglage coupe laisse toutes les routes et l'actif ne laisse que le relais`() {
        assertThat(CallAddressPrivacy.transport(hidesAddress = false)).isEqualTo(CallIceTransport.All)
        assertThat(CallAddressPrivacy.transport(hidesAddress = true)).isEqualTo(CallIceTransport.RelayOnly)
    }

    @Test
    fun `tous transports gardent les serveurs tels que servis`() {
        assertThat(CallAddressPrivacy.usable(listOf(stun, turn), CallIceTransport.All)).containsExactly(stun, turn).inOrder()
        assertThat(CallAddressPrivacy.isRefused(listOf(stun), CallIceTransport.All)).isFalse()
        assertThat(CallAddressPrivacy.isRefused(emptyList(), CallIceTransport.All)).isFalse()
    }

    @Test
    fun `le relais seul ecarte chaque adresse stun, meme dans un serveur qui porte aussi un turn`() {
        val usable = CallAddressPrivacy.usable(listOf(stun, turn, turns), CallIceTransport.RelayOnly)

        assertThat(usable.flatMap { it.urls }).containsExactly("turn:relay.example:3478", "TURNS:relay.example:443").inOrder()
        assertThat(usable.first().username).isEqualTo("u")
    }

    @Test
    fun `sans aucun turn le mode masque refuse, liste vide ou stun seul`() {
        assertThat(CallAddressPrivacy.isRefused(emptyList(), CallIceTransport.RelayOnly)).isTrue()
        assertThat(CallAddressPrivacy.isRefused(listOf(stun), CallIceTransport.RelayOnly)).isTrue()
        assertThat(CallAddressPrivacy.isRefused(CallPreviewIce.DEFAULT_SERVERS, CallIceTransport.RelayOnly)).isTrue()
        assertThat(CallAddressPrivacy.isRefused(listOf(stun, turn), CallIceTransport.RelayOnly)).isFalse()
    }

    @Test
    fun `le refus se dit par le jeton que l'ecran de fin sait lire`() {
        assertThat(CallFailureReason.classify(WebRtcError.RelayRequired().message)).isEqualTo(CallFailureReason.RelayUnavailable)
    }
}
