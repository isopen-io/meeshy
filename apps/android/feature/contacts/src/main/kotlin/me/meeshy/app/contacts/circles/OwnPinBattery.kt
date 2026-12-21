package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.battery.BatteryContract
import me.meeshy.sdk.model.battery.BatteryReading

/** La teinte de l'icône de MA batterie, iso `UnifiedMapSelfBattery.Tone` (iOS). */
enum class OwnBatteryTone { NORMAL, LOW, CRITICAL, CHARGING }

/**
 * MA BATTERIE SUR MON ÉPINGLE (#22199, iso `UnifiedMapSelfBattery`, iOS #22230) : le niveau lu sur l'APPAREIL, jamais celui
 * que le serveur sert aux autres, sur une pastille sombre SOUS l'épingle. Rouge en critique, ambre sous le seuil bas, vert
 * en charge, blanc sinon ; seuils du contrat partagé.
 */
data class OwnPinBattery(val level: Int, val fill: Float, val tone: OwnBatteryTone) {
    companion object {
        private const val FULL = 100

        fun of(reading: BatteryReading?): OwnPinBattery? {
            val read = reading ?: return null
            val level = read.level.coerceIn(0, FULL)
            val tone = when {
                read.charging -> OwnBatteryTone.CHARGING
                level <= BatteryContract.CRITICAL_THRESHOLD -> OwnBatteryTone.CRITICAL
                level <= BatteryContract.LOW_THRESHOLD -> OwnBatteryTone.LOW
                else -> OwnBatteryTone.NORMAL
            }
            return OwnPinBattery(level, level / FULL.toFloat(), tone)
        }
    }
}
