package me.meeshy.sdk.model.sync

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SocketAbsenceTest {
    private var now = 1_000_000L
    private val absence = SocketAbsence { now }

    @Test
    fun `le lancement est une absence, jusqu a ce que la liste la rattrape`() {
        assertThat(absence.since()).isNotNull()
        absence.connected()
        val since = absence.since()!!

        absence.caughtUp(since)

        assertThat(absence.since()).isNull()
    }

    @Test
    fun `une vraie coupure se rattrape, une coupure courte ne compte jamais, meme plus tard`() {
        absence.connected()
        absence.caughtUp(absence.since()!!)

        absence.disconnected()
        now += 5_000
        absence.connected()
        now += 600_000
        assertThat(absence.since()).isNull()

        absence.disconnected()
        val cut = now
        now += SocketAbsence.SHORT_MILLIS
        absence.connected()
        assertThat(absence.since()).isEqualTo(cut)
    }

    @Test
    fun `une coupure survenue depuis reste a rattraper`() {
        absence.connected()
        val first = absence.since()!!
        absence.caughtUp(first)
        absence.disconnected()
        now += SocketAbsence.SHORT_MILLIS

        absence.caughtUp(first)

        assertThat(absence.since()).isNotNull()
    }
}
