package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26647 — ce que l'accusé de `presence:app-state` apprend au client, à travers le vrai [SocketManager]. Les charges
 * sont celles que la passerelle écrit sur le fil : `AuthHandler.handleAppState` pour l'accusé, `authenticated` tel que
 * `dev` puis `main` l'émettent. Miroir d'`AppStatePresenceReporterTests.swift` (iOS).
 */
@RunWith(RobolectricTestRunner::class)
class AppStatePresenceAckTest {

    private val applied = """{"success":true}"""
    private val notAuthenticated = """{"success":false,"code":"NOT_AUTHENTICATED"}"""
    private val invalidPayload = """{"success":false,"code":"INVALID_PAYLOAD"}"""
    private val user = """{"id":"000000000000000000000001","language":"fr","isAnonymous":false}"""
    private val authenticatedByDev = """{"success":true,"user":$user,"version":"1.1.0","capabilities":["auto-delivery"]}"""
    private val authenticatedByMain = """{"success":true,"user":$user,"version":"1.1.0"}"""
    private val authenticationRefused = """{"success":false}"""

    /** L'app câblée comme `MeeshyApplication` : la socket annonce sa connexion puis son authentification. */
    private class Harness {
        private val rig = SocketRig()
        private val app = CoroutineScope(Dispatchers.Unconfined)
        val reporter = AppStatePresenceReporter(rig.manager)

        init {
            app.launch { rig.manager.connected.collect { reporter.onSocketConnected() } }
            app.launch { rig.manager.authenticated.collect { reporter.onSocketAuthenticated() } }
        }

        val socket: FakeRealtimeSocket get() = rig.factory.created.last()

        /** Le premier appel ouvre la socket ; les suivants sont une reconnexion de Socket.IO sur la même. */
        fun connect() {
            rig.manager.connect()
            socket.live = true
            socket.fire("connect")
        }

        /** Une absence assez longue pour que la socket soit retirée, puis le retour : l'état se dit d'abord sans socket. */
        fun leaveThenComeBack() {
            reporter.onAppStateChanged(foreground = false)
            rig.manager.suspendForBackground()
            reporter.onAppStateChanged(foreground = true)
            rig.manager.resumeFromBackground()
            connect()
        }

        fun answer(emission: Int, reply: String) = socket.acks[emission].second(arrayOf(JSONObject(reply)))

        fun authenticate(charge: String) = socket.fire("authenticated", JSONObject(charge))

        val declared: List<Boolean>
            get() = socket.payloads.filter { it.first == "presence:app-state" }.map { it.second.getBoolean("foreground") }
    }

    private fun connectedInForeground(): Harness = Harness().apply {
        reporter.onAppStateChanged(foreground = true)
        connect()
    }

    @Test
    fun `l'etat declare a la connexion part avec un accuse`() {
        val h = connectedInForeground()

        assertThat(h.declared).containsExactly(true)
        assertThat(h.socket.acks.map { it.first }).containsExactly("presence:app-state")
    }

    @Test
    fun `un etat applique n'est pas redit a l'authentification`() {
        val h = connectedInForeground()
        h.answer(0, applied)

        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true)
    }

    @Test
    fun `un etat refuse avant l'authentification est redit une fois authentifie, pas avant`() {
        val h = connectedInForeground()
        h.answer(0, notAuthenticated)
        assertThat(h.declared).containsExactly(true)

        h.authenticate(authenticatedByDev)
        h.answer(1, applied)

        assertThat(h.declared).containsExactly(true, true).inOrder()
    }

    @Test
    fun `c'est le dernier etat declare qui est redit`() {
        val h = connectedInForeground()
        h.answer(0, notAuthenticated)
        h.reporter.onAppStateChanged(foreground = false)
        h.answer(1, notAuthenticated)

        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true, false, false).inOrder()
    }

    @Test
    fun `un refus lu apres l'authentification fait redire l'etat une fois`() {
        val h = connectedInForeground()
        h.authenticate(authenticatedByDev)

        h.answer(0, notAuthenticated)

        assertThat(h.declared).containsExactly(true, true).inOrder()
    }

    @Test
    fun `un etat redit puis refuse encore n'est plus jamais redit sur cette connexion`() {
        val h = connectedInForeground()
        h.answer(0, notAuthenticated)
        h.authenticate(authenticatedByDev)

        h.answer(1, notAuthenticated)
        h.authenticate(authenticatedByDev)
        h.answer(0, notAuthenticated)

        assertThat(h.declared).containsExactly(true, true).inOrder()
    }

    @Test
    fun `un refus pour une autre raison ne fait rien redire`() {
        val h = connectedInForeground()
        h.answer(0, invalidPayload)

        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true)
    }

    @Test
    fun `une authentification refusee ne fait rien redire`() {
        val h = connectedInForeground()
        h.answer(0, notAuthenticated)

        h.authenticate(authenticationRefused)

        assertThat(h.declared).containsExactly(true)
    }

    @Test
    fun `le refus d'une connexion passee ne fait rien redire sur la suivante`() {
        val h = connectedInForeground()
        h.connect()

        h.answer(0, notAuthenticated)
        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true, true).inOrder()
    }

    @Test
    fun `une reconnexion oublie le refus de la precedente et peut a son tour redire l'etat`() {
        val h = connectedInForeground()
        h.answer(0, notAuthenticated)
        h.authenticate(authenticatedByDev)

        h.connect()
        h.answer(2, notAuthenticated)
        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true, true, true, true).inOrder()
    }

    @Test
    fun `au retour d'arriere-plan le refus tardif de la socket retiree ne compte pas, celui de la nouvelle oui`() {
        val h = connectedInForeground()
        val retired = h.socket
        h.leaveThenComeBack()
        assertThat(h.socket).isNotSameInstanceAs(retired)

        retired.answer("presence:app-state", JSONObject(notAuthenticated))
        h.authenticate(authenticatedByDev)
        assertThat(h.declared).containsExactly(true)

        h.answer(0, notAuthenticated)

        assertThat(h.declared).containsExactly(true, true).inOrder()
        assertThat(retired.payloads.map { it.second.getBoolean("foreground") }).containsExactly(true, false).inOrder()
    }

    @Test
    fun `un etat declare avant l'ouverture de la socket part une fois, a la connexion`() {
        val h = Harness()
        h.reporter.onAppStateChanged(foreground = true)

        h.connect()
        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true)
    }

    @Test
    fun `une authentification sans etat connu n'emet rien`() {
        val h = Harness()
        h.connect()

        h.authenticate(authenticatedByDev)

        assertThat(h.declared).isEmpty()
    }

    /** Repli : la passerelle de `main` n'accuse pas `presence:app-state`. */
    @Test
    fun `sans accuse rien n'est redit, et la connexion suivante rejoue l'etat`() {
        val h = connectedInForeground()
        h.authenticate(authenticatedByMain)
        h.authenticate(authenticatedByMain)
        assertThat(h.declared).containsExactly(true)

        h.reporter.onAppStateChanged(foreground = false)
        h.connect()
        h.authenticate(authenticatedByMain)

        assertThat(h.declared).containsExactly(true, false, false).inOrder()
    }
}
