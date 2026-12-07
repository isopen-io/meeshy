package me.meeshy.ui.appearance

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SharedPowerSaverTest {

    private class FakeSystem(var saving: Boolean) {
        var reads = 0
        var registrations = 0
        var notify: (() -> Unit)? = null

        fun source() = SharedPowerSaver(
            read = { reads++; saving },
            listen = { onChange -> registrations++; notify = onChange },
        )
    }

    @Test
    fun manyReaders_shareOneRegistrationAndOneSystemRead() {
        val system = FakeSystem(saving = false)
        val shared = system.source()

        repeat(40) { shared.state() }

        assertThat(system.registrations).isEqualTo(1)
        assertThat(system.reads).isEqualTo(1)
    }

    @Test
    fun theFirstReading_isTheSystemValue() {
        val shared = FakeSystem(saving = true).source()

        assertThat(shared.state().value).isTrue()
    }

    @Test
    fun aSystemChange_reachesEveryReader() {
        val system = FakeSystem(saving = false)
        val shared = system.source()
        val first = shared.state()
        val second = shared.state()

        system.saving = true
        system.notify?.invoke()

        assertThat(first.value).isTrue()
        assertThat(second.value).isTrue()
    }

    @Test
    fun nothingIsRegistered_beforeTheFirstReader() {
        val system = FakeSystem(saving = false)
        system.source()

        assertThat(system.registrations).isEqualTo(0)
        assertThat(system.reads).isEqualTo(0)
    }
}
