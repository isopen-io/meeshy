package me.meeshy.app.navigation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallStatus
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25692 — un appel réduit qui finit : une fin qui ne propose rien se règle à la tenue courte ; une fin qui PROPOSE
 * (« Réessayer », « Laisser un message ») reprend l'écran de fin, une fois par fin, et l'appel suivant qui finit de même
 * le reprend à son tour, quel que soit son identifiant (un échec d'initiation n'en a pas).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class SettleEndedCallTimelineTest {

    @get:Rule val compose = createComposeRule()

    private var status by mutableStateOf(CallStatus.CONNECTED)
    private var onCallScreen by mutableStateOf(false)
    private var proposes = false
    private var reopened = 0
    private var settled = 0

    private fun mount() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            SettleEndedCall(
                callStatus = status,
                onCallScreen = onCallScreen,
                endProposes = { proposes },
                onReopen = { reopened += 1 },
                onSettle = { settled += 1 },
            )
        }
        compose.mainClock.advanceTimeByFrame()
    }

    private fun move(to: CallStatus, callScreen: Boolean = onCallScreen) {
        status = to
        onCallScreen = callScreen
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeByFrame()
    }

    @Test
    fun `une fin reduite qui ne propose rien se regle a la tenue courte, sans reprendre l'ecran`() {
        mount()
        move(CallStatus.ENDED)
        compose.mainClock.advanceTimeBy(CALL_ENDED_MINIMISED_SETTLE_MS + 100)

        assertThat(reopened).isEqualTo(0)
        assertThat(settled).isEqualTo(1)
    }

    @Test
    fun `un echec passager ou un appel sortant sans reponse, reduit, reprend l'ecran de fin et ne se regle pas`() {
        proposes = true
        mount()
        move(CallStatus.ENDED)
        compose.mainClock.advanceTimeBy(CALL_ENDED_MINIMISED_SETTLE_MS + 100)

        assertThat(reopened).isEqualTo(1)
        assertThat(settled).isEqualTo(0)
    }

    @Test
    fun `l'ecran de fin repris puis quitte sans fermer, l'appel se regle comme tout autre`() {
        proposes = true
        mount()
        move(CallStatus.ENDED)
        move(CallStatus.ENDED, callScreen = true)
        move(CallStatus.ENDED, callScreen = false)
        compose.mainClock.advanceTimeBy(CALL_ENDED_MINIMISED_SETTLE_MS + 100)

        assertThat(reopened).isEqualTo(1)
        assertThat(settled).isEqualTo(1)
    }

    @Test
    fun `une fin vue sur le plein ecran puis quittee sans fermer se regle, sans reprendre l'ecran`() {
        proposes = true
        onCallScreen = true
        mount()
        move(CallStatus.ENDED)
        move(CallStatus.ENDED, callScreen = false)
        compose.mainClock.advanceTimeBy(CALL_ENDED_MINIMISED_SETTLE_MS + 100)

        assertThat(reopened).isEqualTo(0)
        assertThat(settled).isEqualTo(1)
    }

    @Test
    fun `l'appel suivant qui finit sur une offre reprend l'ecran a son tour`() {
        proposes = true
        mount()
        move(CallStatus.ENDED)
        move(CallStatus.ENDED, callScreen = true)
        move(CallStatus.ENDED, callScreen = false)
        compose.mainClock.advanceTimeBy(CALL_ENDED_MINIMISED_SETTLE_MS + 100)

        move(CallStatus.IDLE)
        move(CallStatus.OUTGOING_RINGING)
        move(CallStatus.ENDED)

        assertThat(reopened).isEqualTo(2)
    }
}
