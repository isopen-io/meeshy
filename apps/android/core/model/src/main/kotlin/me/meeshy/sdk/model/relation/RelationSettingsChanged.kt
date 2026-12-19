package me.meeshy.sdk.model.relation

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filter
import kotlinx.serialization.Serializable

/**
 * La famille de réglages par personne que `relation:settings-changed` nomme (#19397) — iso `RelationSettingsScope` du SDK
 * iOS et de `packages/shared/types/socketio-events/relation.ts`. Chacune se relit par SA route : `PERSON` par
 * `GET /relations/:userId/settings`, `BATTERY` par `…/battery/settings`, `PHONE_REACHABILITY` par
 * `…/phone-reachability/settings`.
 */
public enum class RelationSettingsScope(public val wire: String) {
    PERSON("person"),
    BATTERY("battery"),
    PHONE_REACHABILITY("phone-reachability"),
    ;

    public companion object {
        public fun of(wire: String?): RelationSettingsScope? = entries.firstOrNull { it.wire == wire }
    }
}

/** La charge brute de `relation:settings-changed` : aucune valeur de réglage, seulement QUI et QUELLE famille. */
@Serializable
public data class RelationSettingsChangedWire(
    val userId: String = "",
    val scope: String? = null,
    val at: String? = null,
) {
    /** Une famille inconnue (serveur plus récent) ou une personne absente ne concerne aucune fiche. */
    public fun served(): RelationSettingsChangedEvent? {
        val family = RelationSettingsScope.of(scope) ?: return null
        if (userId.isBlank()) return null
        return RelationSettingsChangedEvent(userId = userId, scope = family)
    }
}

/**
 * `relation:settings-changed` (#19397, #22123) — un de MES appareils a changé ce que j'accorde à [userId]. La fiche
 * ouverte de cette personne relit la route de [scope], qui reste la seule source.
 */
public data class RelationSettingsChangedEvent(
    val userId: String,
    val scope: RelationSettingsScope,
) {
    public fun concerns(userId: String, scope: RelationSettingsScope): Boolean =
        userId.isNotBlank() && this.userId == userId && this.scope == scope
}

/**
 * Relit la fiche de [userId] à chaque changement de SA famille [scope] fait sur un autre de mes appareils ; tout autre
 * changement est ignoré. Suspend tant que la fiche est composée.
 */
public suspend fun Flow<RelationSettingsChangedEvent>.rereadOnChange(
    userId: String,
    scope: RelationSettingsScope,
    reread: suspend () -> Unit,
) {
    filter { it.concerns(userId, scope) }.collect { reread() }
}
