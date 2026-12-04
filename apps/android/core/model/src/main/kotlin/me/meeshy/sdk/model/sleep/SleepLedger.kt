package me.meeshy.sdk.model.sleep

import java.time.ZoneId
import kotlinx.serialization.Serializable

/** La forme rangée d'un passage envoyé. */
@Serializable
public data class SleepSentRecord(val state: String, val sinceMillis: Long)

/**
 * Le registre de MON appareil (#18740) : le journal de ses signaux et le dernier passage que la passerelle a pris (ou
 * qu'une correction manuelle a posé). Rangé sur l'appareil seulement, pour qu'un processus tué la nuit ne renvoie pas
 * une nuit déjà dite — le renvoi d'un « dort » après un « réveillé·e » ferait rouvrir un sommeil à la passerelle.
 */
@Serializable
public data class SleepLedger(
    val log: SleepSignalLog = SleepSignalLog(),
    val lastSent: SleepSentRecord? = null,
) {
    public fun recorded(signal: DeviceSignal, nowMillis: Long): SleepLedger = copy(log = log.appended(signal, nowMillis))

    public fun withPower(pluggedNow: Boolean, nowMillis: Long): SleepLedger = copy(log = log.withPower(pluggedNow, nowMillis))

    public fun sent(transition: SleepTransition): SleepLedger = copy(lastSent = SleepSentRecord(transition.state.wire, transition.sinceMillis))

    public fun lastSentTransition(): SleepTransition? =
        lastSent?.let { record -> SleepStateValue.of(record.state)?.let { SleepTransition(it, record.sinceMillis) } }

    /** Les passages déduits qui restent à envoyer, dans l'ordre ([SleepReportPolicy.pending]). */
    public fun pending(nowMillis: Long, zone: ZoneId): List<SleepTransition> =
        SleepReportPolicy.pending(SleepInference.transitions(log.signals, nowMillis, zone), lastSentTransition(), nowMillis)
}
