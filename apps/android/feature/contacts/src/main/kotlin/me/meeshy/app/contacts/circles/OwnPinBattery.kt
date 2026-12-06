package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.battery.BatteryContract
import me.meeshy.sdk.model.battery.BatteryReading
import me.meeshy.sdk.model.battery.BatteryTone

/**
 * MA BATTERIE SUR MON ÉPINGLE (directive porteur du 2026-12-06, #22199) : le niveau lu sur l'APPAREIL, jamais celui que le
 * serveur sert aux autres. Rouge en critique, ambre sous le seuil bas, vert en charge ; un niveau ordinaire reste neutre
 * ([BatteryTone.OFF] ne peint que le gris, le remplissage suit le niveau).
 */
data class OwnPinBattery(val level: Int, val fill: Float, val tone: BatteryTone) {
    companion object {
        private const val FULL = 100

        fun of(reading: BatteryReading?): OwnPinBattery? {
            val read = reading ?: return null
            val level = read.level.coerceIn(0, FULL)
            val tone = when {
                read.charging -> BatteryTone.CHARGING
                level <= BatteryContract.CRITICAL_THRESHOLD -> BatteryTone.CRITICAL
                level <= BatteryContract.LOW_THRESHOLD -> BatteryTone.LOW
                else -> BatteryTone.OFF
            }
            return OwnPinBattery(level, level / FULL.toFloat(), tone)
        }
    }
}
