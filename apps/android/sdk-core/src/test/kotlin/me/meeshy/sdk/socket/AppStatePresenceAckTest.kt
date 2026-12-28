package me.meeshy.sdk.socket

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.coroutines.CoroutineContext

/**
 * #26647 — ce que la passerelle RETIENT de `presence:app-state`, à travers le vrai [SocketManager] et l'abonnement que
 * l'app monte ([AppStatePresenceReporter.bind]). La passerelle est jouée comme `dev` et `main` l'écrivent : un état reçu
 * avant l'authentification est perdu, accusé ou non ; `authenticated` porte les charges que chacune émet. Même loi que
 * le web (`app-state-presence.ts`).
 */
@RunWith(RobolectricTestRunner::class)
class AppStatePresenceAckTest {

    private val user = """{"id":"000000000000000000000001","language":"fr","isAnonymous":false}"""
    private val authenticatedByDev = """{"success":true,"user":$user,"version":"1.1.0","capabilities":["auto-delivery"]}"""
    private val authenticatedByMain = """{"success":true,"user":$user,"version":"1.1.0"}"""
    private val authenticationRefused = """{"success":false}"""

    /** Un fil principal occupé : rien de ce qu'on lui confie ne s'exécute avant [release]. */
    private class BusyMainThread : CoroutineDispatcher() {
        private val queued = ArrayDeque<Runnable>()

        override fun dispatch(context: CoroutineContext, block: Runnable) {
            queued += block
        }

        fun release() {
            while (queued.isNotEmpty()) queued.removeFirst().run()
        }
    }

    private class Harness(main: CoroutineDispatcher = Dispatchers.Unconfined) {
        private val rig = SocketRig()

        /** Le rang de la première déclaration que la passerelle rattache à un compte, sur la connexion courante. */
        private var authenticatedFrom = Int.MAX_VALUE
        val reporter = AppStatePresenceReporter(rig.manager)

        init {
            reporter.bind(CoroutineScope(main))
        }

        val socket: FakeRealtimeSocket get() = rig.factory.created.last()

        /** La socket existe et s'ouvre : la passerelle n'a encore rien reçu. */
        fun arm() = rig.manager.connect()

        /** Le premier appel ouvre la socket ; les suivants sont une reconnexion de Socket.IO sur la même. */
        fun connect() {
            arm()
            socket.live = true
            authenticatedFrom = Int.MAX_VALUE
            socket.fire("connect")
        }

        /** Une absence assez longue pour que la socket soit retirée, puis le retour : l'état change sans socket. */
        fun leaveThenComeBack() {
            reporter.onAppStateChanged(foreground = false)
            rig.manager.suspendForBackground()
            reporter.onAppStateChanged(foreground = true)
            rig.manager.resumeFromBackground()
            connect()
        }

        fun authenticate(charge: String) {
            if (JSONObject(charge).getBoolean("success")) authenticatedFrom = minOf(authenticatedFrom, declared.size)
            socket.fire("authenticated", JSONObject(charge))
        }

        /** Chaque état écrit sur le fil de la socket courante. */
        val declared: List<Boolean>
            get() = socket.payloads.filter { it.first == "presence:app-state" }.map { it.second.getBoolean("foreground") }

        /** L'état que la sonnerie lit : le dernier reçu depuis l'authentification de cette connexion, sinon aucun. */
        val retained: Boolean? get() = declared.drop(authenticatedFrom).lastOrNull()
    }

    private fun connectedInForeground(): Harness = Harness().apply {
        reporter.onAppStateChanged(foreground = true)
        connect()
    }

    @Test
    fun `rien ne part avant l'authentification, puis l'etat compte du premier coup, sur dev comme sur main`() {
        listOf(authenticatedByDev, authenticatedByMain).forEach { charge ->
            val h = connectedInForeground()
            assertThat(h.declared).isEmpty()

            h.authenticate(charge)

            assertThat(h.declared).containsExactly(true)
            assertThat(h.retained).isTrue()
        }
    }

    @Test
    fun `un changement entre la connexion et l'authentification est le dernier que la passerelle retient`() {
        val h = connectedInForeground()
        h.reporter.onAppStateChanged(foreground = false)

        h.authenticate(authenticatedByDev)

        assertThat(h.retained).isFalse()
    }

    @Test
    fun `apres l'authentification, chaque changement part une fois`() {
        val h = connectedInForeground()
        h.authenticate(authenticatedByDev)

        h.reporter.onAppStateChanged(foreground = false)
        h.reporter.onAppStateChanged(foreground = false)

        assertThat(h.declared).containsExactly(true, false).inOrder()
    }

    @Test
    fun `une authentification refusee ne fait rien dire`() {
        val h = connectedInForeground()

        h.authenticate(authenticationRefused)

        assertThat(h.declared).isEmpty()
    }

    @Test
    fun `chaque connexion redit l'etat une fois, a son authentification`() {
        val h = connectedInForeground()
        h.authenticate(authenticatedByMain)

        h.connect()
        assertThat(h.declared).containsExactly(true)
        h.authenticate(authenticatedByMain)

        assertThat(h.declared).containsExactly(true, true).inOrder()
        assertThat(h.retained).isTrue()
    }

    /**
     * Le fil principal ne traite la première authentification qu'une fois la socket reconnectée : l'état part trop tôt pour
     * la seconde connexion. L'authentification de celle-ci le redit.
     */
    @Test
    fun `une authentification lue en retard ne prive pas la connexion suivante de l'etat`() {
        val main = BusyMainThread()
        val h = Harness(main)
        main.release()
        h.reporter.onAppStateChanged(foreground = true)

        h.connect()
        h.authenticate(authenticatedByDev)
        h.connect()
        main.release()
        assertThat(h.retained).isNull()

        h.authenticate(authenticatedByDev)
        main.release()

        assertThat(h.retained).isTrue()
    }

    @Test
    fun `au retour d'arriere-plan l'etat part une fois, sur la nouvelle socket`() {
        val h = connectedInForeground()
        h.authenticate(authenticatedByDev)
        val retired = h.socket

        h.leaveThenComeBack()
        assertThat(h.socket).isNotSameInstanceAs(retired)
        h.authenticate(authenticatedByDev)

        assertThat(h.declared).containsExactly(true)
        assertThat(retired.payloads.map { it.second.getBoolean("foreground") }).containsExactly(true, false).inOrder()
    }

    @Test
    fun `un etat declare avant la socket, ou pendant qu'elle s'ouvre, part une seule fois`() {
        val beforeTheSocket = Harness().apply { reporter.onAppStateChanged(foreground = true) }
        val whileItOpens = Harness().apply {
            arm()
            reporter.onAppStateChanged(foreground = true)
        }

        listOf(beforeTheSocket, whileItOpens).forEach { h ->
            h.connect()
            h.authenticate(authenticatedByDev)

            assertThat(h.declared).containsExactly(true)
        }
    }

    @Test
    fun `une authentification sans etat connu n'emet rien`() {
        val h = Harness()
        h.connect()

        h.authenticate(authenticatedByDev)

        assertThat(h.declared).isEmpty()
    }
}
