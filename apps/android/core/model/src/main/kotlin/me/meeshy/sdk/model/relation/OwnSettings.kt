package me.meeshy.sdk.model.relation

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * Un partage de mon téléphone, réglé pour tous — miroir de `DEVICE_SETTINGS_DOMAINS` (`packages/shared/types/grouped-settings.ts`,
 * #26646). La chute et le SOS y sont servis aussi ; aucun réglage d'Android ne les lit.
 */
public enum class OwnSettingsDomain(public val wire: String) {
    ACTIVITY("activity"),
    BATTERY("battery"),
    CALL("call"),
    CALL_AVAILABILITY("call-availability"),
    MOTION("motion"),
    REACHABILITY("reachability"),
    SLEEP("sleep"),
    TIME_ZONE("time-zone"),
    UNWELL("unwell"),
    WELLNESS("wellness"),
    ;

    public companion object {
        /** Le paramètre `domains`, dans l'ordre du catalogue. */
        public fun query(domains: Set<OwnSettingsDomain>): String = domains.sorted().joinToString(",") { it.wire }
    }
}

/** `GET /me/device/settings?domains=…` : chaque bloc est le `data` de sa route ; un bloc refusé ou en panne est ABSENT. */
@Serializable
public data class GroupedOwnSettingsWire(val domains: JsonObject = JsonObject(emptyMap())) {
    public fun blocks(): Map<OwnSettingsDomain, JsonObject> =
        OwnSettingsDomain.entries.mapNotNull { domain -> (domains[domain.wire] as? JsonObject)?.let { domain to it } }.toMap()
}
