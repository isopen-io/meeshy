package me.meeshy.sdk.socket

import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Behavioural spec du rapporteur `presence:app-state` — le maillon Android
 * manquant du routage sonnerie socket-vs-push (audit appels 2026-07-11 #5).
 *
 * Le gateway ne VoIP-push que les callees NON confirmés foreground
 * (`socket.data.appForeground`, posé par `presence:app-state`). Sans émission
 * Android, un device app-ouverte-socket-vif reçoit QUAND MÊME le push
 * full-screen en plus de l'UI in-app → double sonnerie. Edge-only sur les
 * transitions, et re-émission de l'état courant à chaque authentification — la
 * donnée serveur est par-socket, une socket fraîche ne sait rien. Ce que la
 * passerelle en retient est dans [AppStatePresenceAckTest].
 */
@RunWith(RobolectricTestRunner::class)
class AppStatePresenceReporterTest {

    private val authenticated = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    private fun socket(connected: Boolean = true): SocketManager = mockk(relaxed = true) {
        every { isConnected } returns connected
        every { this@mockk.authenticated } returns this@AppStatePresenceReporterTest.authenticated
    }

    private fun payloadMatcher(foreground: Boolean): (JSONObject) -> Boolean =
        { it.optBoolean("foreground", !foreground) == foreground }

    @Test
    fun `a foreground transition emits presence app-state true`() {
        val socket = socket()
        val reporter = AppStatePresenceReporter(socket)

        reporter.onAppStateChanged(foreground = true)

        verify(exactly = 1) {
            socket.emit("presence:app-state", match(payloadMatcher(true)))
        }
    }

    @Test
    fun `a background transition emits presence app-state false`() {
        val socket = socket()
        val reporter = AppStatePresenceReporter(socket)
        reporter.onAppStateChanged(foreground = true)

        reporter.onAppStateChanged(foreground = false)

        verify(exactly = 1) {
            socket.emit("presence:app-state", match(payloadMatcher(false)))
        }
    }

    @Test
    fun `a repeated identical state is edge-only and never re-emits`() {
        val socket = socket()
        val reporter = AppStatePresenceReporter(socket)

        reporter.onAppStateChanged(foreground = true)
        reporter.onAppStateChanged(foreground = true)
        reporter.onAppStateChanged(foreground = true)

        verify(exactly = 1) { socket.emit("presence:app-state", any<JSONObject>()) }
    }

    @Test
    fun `a fresh socket authentication replays the last known state`() {
        val socket = socket()
        val reporter = AppStatePresenceReporter(socket)
        reporter.bind(CoroutineScope(Dispatchers.Unconfined))
        reporter.onAppStateChanged(foreground = true)

        // Reconnexion : la donnée serveur est par-socket, il faut re-déclarer.
        authenticated.tryEmit(Unit)

        verify(exactly = 2) {
            socket.emit("presence:app-state", match(payloadMatcher(true)))
        }
    }

    @Test
    fun `exposes the last known state as an observable flow`() {
        val socket = socket()
        val reporter = AppStatePresenceReporter(socket)
        // null avant la première transition — un observateur (CallViewModel)
        // ne doit jamais confondre « inconnu » et « backgroundé ».
        org.junit.Assert.assertNull(reporter.foreground.value)

        reporter.onAppStateChanged(foreground = true)
        org.junit.Assert.assertEquals(true, reporter.foreground.value)

        reporter.onAppStateChanged(foreground = false)
        org.junit.Assert.assertEquals(false, reporter.foreground.value)
    }

    @Test
    fun `a transition while the socket is down waits for the authentication`() {
        val socket = socket(connected = false)
        val reporter = AppStatePresenceReporter(socket)
        reporter.bind(CoroutineScope(Dispatchers.Unconfined))

        reporter.onAppStateChanged(foreground = true)
        verify(exactly = 0) { socket.emit(any(), any<JSONObject>()) }

        authenticated.tryEmit(Unit)
        verify(exactly = 1) { socket.emit("presence:app-state", match(payloadMatcher(true))) }
    }

    @Test
    fun `an authentication before any known state emits nothing`() {
        val socket = socket()
        AppStatePresenceReporter(socket).bind(CoroutineScope(Dispatchers.Unconfined))

        authenticated.tryEmit(Unit)

        verify(exactly = 0) { socket.emit(any(), any<JSONObject>()) }
        verify(exactly = 0) { socket.emit(any(), any<JSONObject>(), any()) }
    }
}
