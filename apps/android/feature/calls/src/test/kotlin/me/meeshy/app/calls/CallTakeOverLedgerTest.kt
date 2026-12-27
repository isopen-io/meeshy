package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #26715 — un geste « Rejoindre » dont la navigation n'a pas eu lieu (l'utilisateur a quitté l'écran pendant la sonde)
 * ne reste pas en réserve : une sonnerie ou une reprise ultérieure du même appel ne doit jamais hériter de `takeOver`.
 */
class CallTakeOverLedgerTest {

    private var now = 0L
    private val ledger = CallTakeOverLedger(nowMs = { now })

    @Test
    fun `a gesture taken right away marks its call once`() {
        ledger.declare("call-1")
        now += 500

        assertThat(ledger.consume("call-1")).isTrue()
        assertThat(ledger.consume("call-1")).isFalse()
    }

    @Test
    fun `a gesture no call screen took in time is stale and marks nothing`() {
        ledger.declare("call-1")
        now += CallTakeOverLedger.GESTURE_WINDOW_MS + 1

        assertThat(ledger.consume("call-1")).isFalse()
    }

    @Test
    fun `an empty call id never matches`() {
        ledger.declare("")

        assertThat(ledger.consume("")).isFalse()
    }
}
