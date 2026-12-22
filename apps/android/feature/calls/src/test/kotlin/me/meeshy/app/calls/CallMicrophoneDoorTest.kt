package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * #24381 — the call screen lends its microphone door to the controllers that have no screen: « Transcrire »
 * opens it like iOS opens the system request, and a door that is not lent asks nothing.
 */
class CallMicrophoneDoorTest {

    @Test
    fun `a door lent by the call screen is opened, and its answer is returned`() = runTest {
        val door = CallMicrophoneDoor()
        var opened = 0
        door.lend { opened++; true }

        assertThat(door.open()).isTrue()
        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `without a call screen there is no door to open, and nothing is asked`() = runTest {
        assertThat(CallMicrophoneDoor().open()).isFalse()
    }

    @Test
    fun `the screen that leaves takes its door back`() = runTest {
        val door = CallMicrophoneDoor()
        val takeBack = door.lend { true }

        takeBack()

        assertThat(door.open()).isFalse()
    }

    @Test
    fun `a screen that leaves after the next one came does not take the new door`() = runTest {
        val door = CallMicrophoneDoor()
        val first = door.lend { false }
        door.lend { true }

        first()

        assertThat(door.open()).isTrue()
    }
}
