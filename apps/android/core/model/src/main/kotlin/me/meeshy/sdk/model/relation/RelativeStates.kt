package me.meeshy.sdk.model.relation

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.PlatformRole

/**
 * Un état que mes proches me partagent — miroir de `RELATION_STATE_KINDS` (`packages/shared/types/relation-states.ts`,
 * #26659). [wire] EST le segment de sa route unitaire (`GET /relations/<wire>`) et son nom dans l'agrégat ; [feature] est
 * l'action de la loi d'accès qui l'ouvre, dont le niveau minimal dit si un compte a quelque chose à lire (#26644).
 *
 * Le SOS reçu n'y figure pas : il ne passe jamais par cette porte.
 */
public enum class RelativeStateKind(public val wire: String, public val feature: RelationFeature) {
    ACTIVITY("activity", RelationFeature.HEALTH_ACTIVITY),
    BATTERY("battery", RelationFeature.DEVICE_BATTERY),
    CALL_AVAILABILITY("call-availability", RelationFeature.PRESENCE_CALL_AVAILABILITY),
    DISTANCES("distances", RelationFeature.LOCATION_LIVE),
    FALLS("falls", RelationFeature.HEALTH_FALL),
    INACTIVITY("inactivity", RelationFeature.SAFETY_INACTIVITY),
    LOCAL_TIMES("local-times", RelationFeature.DEVICE_LOCAL_TIME),
    MOTION("motion", RelationFeature.DEVICE_MOTION),
    NOW_PLAYING("now-playing", RelationFeature.LISTENING_CATEGORY),
    PHONE_CALLS("phone-calls", RelationFeature.DEVICE_CALL),
    PHONE_REACHABILITY("phone-reachability", RelationFeature.DEVICE_UNREACHABLE),
    SLEEP("sleep", RelationFeature.DEVICE_SLEEP),
    UNWELL("unwell", RelationFeature.HEALTH_UNWELL),
    ;

    /** Le niveau de lien sous lequel la passerelle ne sert jamais cet état. */
    public val floor: RelationLevel get() = feature.minimumLevel
}

/** `GET /relations/states` : un bloc refusé ou en panne est ABSENT, jamais vide. */
@Serializable
public data class RelativeStatesWire(val states: JsonObject = JsonObject(emptyMap())) {
    /** Les blocs servis ; un bloc qui n'est pas un objet se lit comme absent. */
    public fun blocks(): Map<RelativeStateKind, JsonObject> = RelativeStateKind.entries
        .mapNotNull { kind -> (states[kind.wire] as? JsonObject)?.let { kind to it } }
        .toMap()

    public companion object {
        /** Ce que la passerelle rendrait à qui ne partage rien : tout magasin y lit « personne ». */
        public val NOBODY: JsonObject = JsonObject(mapOf("items" to JsonArray(emptyList())))

        /** Le paramètre `kinds`, dans l'ordre du catalogue. */
        public fun query(kinds: Set<RelativeStateKind>): String = kinds.sorted().joinToString(",") { it.wire }
    }
}

/**
 * QUELS ÉTATS DE PROCHES UN COMPTE A-T-IL À LIRE ? (#26644) — la porte devant le rattrapage de connexion. Pure.
 *
 * Un état se lit quand au moins un lien tenu atteint son plancher. Un compte de l'équipe les lit tous : son privilège
 * (Sang entre comptes ANALYST et au-dessus) n'apparaît pas dans `GET /relations`, il se décide sur le rôle.
 */
public object RelativeStatesLaw {
    /** Liens illisibles ([levels] nul) ou rôle inconnu : on lit tout, un état manqué coûterait plus qu'une lecture vide. */
    public fun readable(levels: Collection<RelationLevel>?, viewerRole: String?): Set<RelativeStateKind> {
        val isTeam = PlatformRole.caseFolding(viewerRole)?.isTeam == true
        if (levels == null || viewerRole.isNullOrBlank() || isTeam) return RelativeStateKind.entries.toSet()
        val highest = levels.maxOrNull() ?: return emptySet()
        return RelativeStateKind.entries.filter { it.floor <= highest }.toSet()
    }

    /** Ce qu'un lien passé de [from] à [to] vient d'ouvrir ; rien pour une baisse ou un niveau inchangé. */
    public fun opened(from: RelationLevel, to: RelationLevel): Set<RelativeStateKind> =
        RelativeStateKind.entries.filter { it.floor > from && it.floor <= to }.toSet()
}
