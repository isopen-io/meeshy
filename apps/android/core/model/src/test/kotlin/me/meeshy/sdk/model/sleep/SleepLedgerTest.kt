package me.meeshy.sdk.model.sleep

import com.google.common.truth.Truth.assertThat
import java.time.LocalDateTime
import java.time.ZoneId
import kotlinx.serialization.json.Json
import org.junit.Test

/** Le registre de l'appareil (#18740) : ses signaux, son dernier envoi, ce qui reste à envoyer — rangé, relu à l'identique. */
class SleepLedgerTest {
    private val paris = ZoneId.of("Europe/Paris")

    private fun at(day: Int, h: Int, m: Int): Long = LocalDateTime.of(2026, 11, day, h, m).atZone(paris).toInstant().toEpochMilli()

    private val night = SleepLedger()
        .recorded(DeviceSignal(DeviceSignalKind.POWER_CONNECTED, at(29, 23, 0)), at(29, 23, 0))
        .recorded(DeviceSignal(DeviceSignalKind.SCREEN_OFF, at(29, 23, 10)), at(29, 23, 10))
        .recorded(DeviceSignal(DeviceSignalKind.USER_ACTIVE, at(30, 7, 5)), at(30, 7, 5))

    @Test
    fun `ce qui reste a envoyer suit la deduction, apres le dernier envoi`() {
        val pending = night.pending(at(30, 7, 6), paris)
        assertThat(pending.map { it.state }).containsExactly(SleepStateValue.ASLEEP, SleepStateValue.AWAKE).inOrder()
        assertThat(night.sent(pending.first()).pending(at(30, 7, 6), paris)).containsExactly(pending.last())
        assertThat(night.sent(pending.last()).pending(at(30, 7, 6), paris)).isEmpty()
    }

    @Test
    fun `le registre se range et se relit a l'identique`() {
        val json = Json { ignoreUnknownKeys = true }
        val sent = night.sent(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
        val read = json.decodeFromString(SleepLedger.serializer(), json.encodeToString(SleepLedger.serializer(), sent))
        assertThat(read).isEqualTo(sent)
        assertThat(read.lastSentTransition()).isEqualTo(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
    }

    @Test
    fun `un dernier envoi illisible se lit comme aucun`() {
        assertThat(SleepLedger(lastSent = SleepSentRecord("napping", 1L)).lastSentTransition()).isNull()
    }
}
