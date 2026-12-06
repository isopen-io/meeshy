package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.battery.BatteryReading
import me.meeshy.sdk.model.battery.BatteryTone
import org.junit.Test

/**
 * MA BATTERIE SUR MON ÉPINGLE (directive porteur du 2026-12-06, #22199) : le niveau lu sur l'APPAREIL, en petit badge comme
 * celui des épingles d'amis ; rouge en critique, ambre bas, vert en charge, neutre sinon. Rien de lu, aucun badge.
 */
class OwnPinBatteryTest {
    @Test
    fun `rien de lu sur l'appareil, aucun badge`() {
        assertThat(OwnPinBattery.of(null)).isNull()
    }

    @Test
    fun `un niveau ordinaire se dit en neutre, rempli à son niveau`() {
        val badge = OwnPinBattery.of(BatteryReading(level = 78, charging = false, lowPower = false))

        assertThat(badge).isEqualTo(OwnPinBattery(level = 78, fill = 0.78f, tone = BatteryTone.OFF))
    }

    @Test
    fun `sous le seuil bas, ambre ; au seuil critique, rouge`() {
        assertThat(OwnPinBattery.of(BatteryReading(30, charging = false, lowPower = false))?.tone).isEqualTo(BatteryTone.LOW)
        assertThat(OwnPinBattery.of(BatteryReading(5, charging = false, lowPower = false))?.tone).isEqualTo(BatteryTone.CRITICAL)
    }

    @Test
    fun `en charge, vert, quel que soit le niveau`() {
        assertThat(OwnPinBattery.of(BatteryReading(4, charging = true, lowPower = false))?.tone).isEqualTo(BatteryTone.CHARGING)
    }

    @Test
    fun `un niveau hors bornes est ramené entre 0 et 100`() {
        assertThat(OwnPinBattery.of(BatteryReading(140, charging = false, lowPower = false))?.level).isEqualTo(100)
    }
}
