package me.meeshy.sdk.model.sleep

import com.google.common.truth.Truth.assertThat
import java.time.LocalDateTime
import java.time.ZoneId
import me.meeshy.sdk.model.sleep.DeviceSignalKind.POWER_CONNECTED
import me.meeshy.sdk.model.sleep.DeviceSignalKind.POWER_DISCONNECTED
import me.meeshy.sdk.model.sleep.DeviceSignalKind.SCREEN_OFF
import me.meeshy.sdk.model.sleep.DeviceSignalKind.USER_ACTIVE
import org.junit.Test

/**
 * La DÉDUCTION du sommeil sur l'appareil (#18740) — une fonction pure : des signaux horodatés entrent, des passages
 * « dort / réveillé·e » et leur début sortent. Aucune horloge ni système : l'instant et le fuseau sont donnés.
 */
class SleepInferenceTest {
    private val paris = ZoneId.of("Europe/Paris")

    private fun at(day: Int, h: Int, m: Int): Long = LocalDateTime.of(2026, 11, day, h, m).atZone(paris).toInstant().toEpochMilli()

    private fun signal(kind: DeviceSignalKind, day: Int, h: Int, m: Int) = DeviceSignal(kind, at(day, h, m))

    private fun infer(vararg signals: DeviceSignal, now: Long) = SleepInference.transitions(signals.toList(), now, paris)

    @Test
    fun `en charge la nuit et inactif trente minutes, il dort depuis le debut de l'inactivite`() {
        val result = infer(signal(POWER_CONNECTED, 29, 23, 0), signal(SCREEN_OFF, 29, 23, 10), now = at(29, 23, 40))
        assertThat(result).containsExactly(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
    }

    @Test
    fun `moins de trente minutes d'inactivite ne dit rien`() {
        assertThat(infer(signal(POWER_CONNECTED, 29, 23, 0), signal(SCREEN_OFF, 29, 23, 10), now = at(29, 23, 39))).isEmpty()
    }

    @Test
    fun `sans charge, ou en journee, l'inactivite ne dit rien`() {
        assertThat(infer(signal(SCREEN_OFF, 29, 23, 10), now = at(30, 2, 0))).isEmpty()
        assertThat(infer(signal(POWER_CONNECTED, 29, 14, 0), signal(SCREEN_OFF, 29, 14, 5), now = at(29, 18, 0))).isEmpty()
    }

    @Test
    fun `en charge depuis la soiree, le sommeil se decide a 21 h et date du debut de l'inactivite`() {
        val result = infer(signal(POWER_CONNECTED, 29, 20, 0), signal(SCREEN_OFF, 29, 20, 30), now = at(29, 21, 5))
        assertThat(result).containsExactly(SleepTransition(SleepStateValue.ASLEEP, at(29, 20, 30)))
    }

    @Test
    fun `une activite avant la demi-heure remet l'inactivite a zero`() {
        val result = infer(
            signal(POWER_CONNECTED, 29, 23, 0),
            signal(SCREEN_OFF, 29, 23, 0),
            signal(USER_ACTIVE, 29, 23, 20),
            signal(SCREEN_OFF, 29, 23, 25),
            now = at(29, 23, 50),
        )
        assertThat(result).isEmpty()
    }

    @Test
    fun `la premiere activite apres 4 h le reveille, a cet instant`() {
        val result = infer(
            signal(POWER_CONNECTED, 29, 23, 0),
            signal(SCREEN_OFF, 29, 23, 10),
            signal(USER_ACTIVE, 30, 7, 5),
            now = at(30, 7, 6),
        )
        assertThat(result).containsExactly(
            SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)),
            SleepTransition(SleepStateValue.AWAKE, at(30, 7, 5)),
        ).inOrder()
    }

    @Test
    fun `un coup d'oeil a 2 h, toujours en charge, ne reveille pas`() {
        val result = infer(
            signal(POWER_CONNECTED, 29, 23, 0),
            signal(SCREEN_OFF, 29, 23, 10),
            signal(USER_ACTIVE, 30, 2, 0),
            signal(SCREEN_OFF, 30, 2, 2),
            now = at(30, 3, 0),
        )
        assertThat(result).containsExactly(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
    }

    @Test
    fun `debranche puis utilise, meme la nuit, il est reveille au moment de l'usage`() {
        val result = infer(
            signal(POWER_CONNECTED, 29, 23, 0),
            signal(SCREEN_OFF, 29, 23, 10),
            signal(POWER_DISCONNECTED, 30, 2, 0),
            signal(USER_ACTIVE, 30, 2, 1),
            now = at(30, 2, 30),
        )
        assertThat(result.last()).isEqualTo(SleepTransition(SleepStateValue.AWAKE, at(30, 2, 1)))
    }

    @Test
    fun `debranche sans usage, il dort encore`() {
        val result = infer(
            signal(POWER_CONNECTED, 29, 23, 0),
            signal(SCREEN_OFF, 29, 23, 10),
            signal(POWER_DISCONNECTED, 30, 2, 0),
            now = at(30, 3, 0),
        )
        assertThat(result).containsExactly(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
    }

    @Test
    fun `sans sommeil deduit, une activite ne dit jamais reveille`() {
        assertThat(infer(signal(USER_ACTIVE, 30, 7, 0), now = at(30, 8, 0))).isEmpty()
    }

    @Test
    fun `deux nuits donnent deux sommeils et deux reveils, dans l'ordre`() {
        val result = infer(
            signal(POWER_CONNECTED, 28, 23, 0),
            signal(SCREEN_OFF, 28, 23, 0),
            signal(POWER_DISCONNECTED, 29, 7, 0),
            signal(USER_ACTIVE, 29, 7, 1),
            signal(POWER_CONNECTED, 29, 22, 0),
            signal(SCREEN_OFF, 29, 22, 30),
            signal(USER_ACTIVE, 30, 6, 45),
            now = at(30, 7, 0),
        )
        assertThat(result.map { it.state }).containsExactly(
            SleepStateValue.ASLEEP,
            SleepStateValue.AWAKE,
            SleepStateValue.ASLEEP,
            SleepStateValue.AWAKE,
        ).inOrder()
        assertThat(result[2].sinceMillis).isEqualTo(at(29, 22, 30))
    }

    @Test
    fun `l'ordre d'arrivee des signaux ne change rien, un signal futur est ignore`() {
        val result = infer(
            signal(USER_ACTIVE, 30, 7, 5),
            signal(SCREEN_OFF, 29, 23, 10),
            signal(POWER_CONNECTED, 29, 23, 0),
            now = at(30, 6, 0),
        )
        assertThat(result).containsExactly(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
    }

    @Test
    fun `le journal garde les signaux recents seulement, et en nombre borne`() {
        val old = DeviceSignal(SCREEN_OFF, at(28, 1, 0))
        val recent = DeviceSignal(USER_ACTIVE, at(30, 7, 0))
        val log = SleepSignalLog(listOf(old)).appended(recent, nowMillis = at(30, 7, 0))
        assertThat(log.signals).containsExactly(recent)
        val many = (0 until SleepSignalLog.MAX_SIGNALS + 10).fold(SleepSignalLog()) { acc, i ->
            acc.appended(DeviceSignal(USER_ACTIVE, at(30, 7, 0) + i), nowMillis = at(30, 8, 0))
        }
        assertThat(many.signals).hasSize(SleepSignalLog.MAX_SIGNALS)
        assertThat(many.signals.last().atMillis).isEqualTo(at(30, 7, 0) + SleepSignalLog.MAX_SIGNALS + 9)
    }

    @Test
    fun `le dernier signal de charge survit a la retention, la charge lue au demarrage corrige le journal`() {
        val plugged = DeviceSignal(POWER_CONNECTED, at(27, 22, 0))
        val kept = SleepSignalLog(listOf(plugged)).appended(DeviceSignal(SCREEN_OFF, at(30, 1, 0)), nowMillis = at(30, 1, 0))
        assertThat(kept.signals.first()).isEqualTo(plugged)

        assertThat(kept.withPower(pluggedNow = true, nowMillis = at(30, 2, 0))).isEqualTo(kept)
        val unplugged = kept.withPower(pluggedNow = false, nowMillis = at(30, 2, 0))
        assertThat(unplugged.signals.last()).isEqualTo(DeviceSignal(POWER_DISCONNECTED, at(30, 2, 0)))
        assertThat(SleepSignalLog().withPower(pluggedNow = false, nowMillis = 1L).signals).isEmpty()
        assertThat(SleepSignalLog().withPower(pluggedNow = true, nowMillis = 1L).signals).containsExactly(DeviceSignal(POWER_CONNECTED, 1L))
    }

    @Test
    fun `la relecture se cale sur la demi-heure la nuit, sur 21 h en soiree`() {
        assertThat(SleepInference.decisionAt(at(29, 23, 10), paris)).isEqualTo(at(29, 23, 40))
        assertThat(SleepInference.decisionAt(at(29, 18, 0), paris)).isEqualTo(at(29, 21, 0))
        assertThat(SleepInference.decisionAt(at(30, 3, 50), paris)).isEqualTo(at(30, 21, 0))
    }

    @Test
    fun `un meme etat repete n'ajoute pas de passage`() {
        val result = infer(
            signal(POWER_CONNECTED, 29, 23, 0),
            signal(POWER_CONNECTED, 29, 23, 5),
            signal(SCREEN_OFF, 29, 23, 10),
            signal(SCREEN_OFF, 29, 23, 30),
            now = at(30, 1, 0),
        )
        assertThat(result).containsExactly(SleepTransition(SleepStateValue.ASLEEP, at(29, 23, 10)))
    }
}
