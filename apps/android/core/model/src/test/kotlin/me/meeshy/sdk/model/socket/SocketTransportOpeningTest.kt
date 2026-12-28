package me.meeshy.sdk.model.socket

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.NetworkPathSnapshot
import org.junit.Test

/**
 * #26648 — la socket s'ouvre en WebSocket ; le long-polling ne sert plus que de repli, et un réseau qui casse le
 * WebSocket ne condamne pas le temps réel. Mêmes cas que `SocketTransportOpeningTests.swift`.
 */
class SocketTransportOpeningTest {

    private val wifi = NetworkPathSnapshot(isSatisfied = true, usesWifi = true)
    private val cellular = NetworkPathSnapshot(isSatisfied = true, usesCellular = true)
    private val fresh = SocketTransportOpening()

    @Test
    fun `un processus neuf ouvre en WebSocket`() {
        assertThat(fresh.mode(wifi)).isEqualTo(SocketTransportMode.WEB_SOCKET)
        assertThat(fresh.mode(NetworkPathSnapshot.UNKNOWN)).isEqualTo(SocketTransportMode.WEB_SOCKET)
    }

    @Test
    fun `un WebSocket reussi garde l'ouverture directe`() {
        assertThat(fresh.webSocketOpened(wifi).mode(wifi)).isEqualTo(SocketTransportMode.WEB_SOCKET)
    }

    @Test
    fun `un WebSocket sans reponse laisse la place au long-polling, et les ouvertures suivantes ne repaient pas l'attente`() {
        val blocked = fresh.webSocketUnanswered(openedOn = wifi, now = wifi)

        assertThat(blocked.mode(wifi)).isEqualTo(SocketTransportMode.POLLING_FIRST)
        assertThat(blocked.webSocketUnanswered(openedOn = wifi, now = wifi)).isEqualTo(blocked)
    }

    @Test
    fun `la montee reussie depuis le long-polling rend l'ouverture directe a la reconnexion suivante`() {
        val blocked = fresh.webSocketUnanswered(openedOn = wifi, now = wifi)

        assertThat(blocked.webSocketOpened(wifi).mode(wifi)).isEqualTo(SocketTransportMode.WEB_SOCKET)
    }

    @Test
    fun `le blocage est retenu par interface`() {
        val blocked = fresh.webSocketUnanswered(openedOn = wifi, now = wifi)

        assertThat(blocked.mode(cellular)).isEqualTo(SocketTransportMode.WEB_SOCKET)
        assertThat(blocked.webSocketOpened(cellular).mode(wifi)).isEqualTo(SocketTransportMode.POLLING_FIRST)
    }

    @Test
    fun `hors ligne, un echec ne dit rien du WebSocket`() {
        val after = fresh.webSocketUnanswered(openedOn = NetworkPathSnapshot.OFFLINE, now = NetworkPathSnapshot.OFFLINE)

        assertThat(after).isEqualTo(fresh)
    }

    @Test
    fun `une ouverture emportee par un changement de reseau n'accuse ni l'un ni l'autre`() {
        assertThat(fresh.webSocketUnanswered(openedOn = wifi, now = cellular)).isEqualTo(fresh)
        assertThat(fresh.webSocketUnanswered(openedOn = wifi, now = NetworkPathSnapshot.OFFLINE)).isEqualTo(fresh)
    }

    /** Un réseau que Google ne sait pas valider (pare-feu d'entreprise) est justement celui qui bloque le WebSocket. */
    @Test
    fun `un reseau present mais non valide compte comme un reseau`() {
        val unvalidated = NetworkPathSnapshot(isSatisfied = false, usesWifi = true)
        val after = fresh.webSocketUnanswered(openedOn = unvalidated, now = unvalidated)

        assertThat(after.mode(unvalidated)).isEqualTo(SocketTransportMode.POLLING_FIRST)
    }

    /** Un VPN ou un partage Bluetooth, qu'Android ne valide pas : ni Wi-Fi, ni cellulaire, ni câble, mais un réseau. */
    @Test
    fun `un reseau sans interface connue et non valide compte comme un reseau`() {
        val vpn = NetworkPathSnapshot.fromCapabilityFlags(
            hasInternet = true,
            isValidated = false,
            isNotMetered = true,
            hasWifi = false,
            hasCellular = false,
            hasEthernet = false,
        )

        assertThat(fresh.webSocketUnanswered(openedOn = vpn, now = vpn).mode(vpn)).isEqualTo(SocketTransportMode.POLLING_FIRST)
        assertThat(fresh.webSocketUnanswered(openedOn = vpn, now = NetworkPathSnapshot.OFFLINE)).isEqualTo(fresh)
        assertThat(fresh.webSocketUnanswered(openedOn = NetworkPathSnapshot.OFFLINE, now = vpn)).isEqualTo(fresh)
    }

    @Test
    fun `le delai laisse au WebSocket est celui d'iOS`() {
        assertThat(SocketTransportOpening.HANDSHAKE_GRACE_MS).isEqualTo(6_000L)
    }
}
