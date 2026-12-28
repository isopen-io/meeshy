package me.meeshy.sdk.model.relation

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.net.GatheredRead

/**
 * Un partage d'appareil que JE règle pour une personne — miroir de `RELATION_SETTINGS_DOMAINS`
 * (`packages/shared/types/grouped-settings.ts`, #26646). [wire] EST le segment de sa route
 * (`GET /relations/:userId/<wire>/settings`) ; [floor] est le niveau sous lequel sa section ne s'affiche pas.
 */
public enum class PersonSettingsDomain(public val wire: String, public val floor: RelationLevel) {
    ACTIVITY("activity", RelationLevel.BLOOD),
    BATTERY("battery", RelationLevel.CLOSE),
    CALL_AVAILABILITY("call-availability", RelationLevel.FRIEND),
    FALL("fall", RelationLevel.BLOOD),
    INACTIVITY("inactivity", RelationLevel.BLOOD),
    MOTION("motion", RelationLevel.BLOOD),
    PHONE_CALL("phone-call", RelationLevel.BLOOD),
    PHONE_REACHABILITY("phone-reachability", RelationLevel.CLOSE),
    SLEEP("sleep", RelationLevel.CLOSE),
    UNWELL("unwell", RelationLevel.BLOOD),
    ;

    public companion object {
        /** Le paramètre `include`, dans l'ordre du catalogue. */
        public fun query(domains: Set<PersonSettingsDomain>): String = domains.sorted().joinToString(",") { it.wire }
    }
}

/** `GET /relations/:userId/settings?include=…` : [domains] est ABSENT d'une passerelle qui ne sait pas grouper. */
@Serializable
public data class GroupedPersonSettingsWire(
    val userId: String = "",
    val accessLevel: String? = null,
    val domains: JsonObject? = null,
) {
    public fun blocks(): Map<PersonSettingsDomain, JsonObject>? = domains?.let { served ->
        PersonSettingsDomain.entries.mapNotNull { domain -> (served[domain.wire] as? JsonObject)?.let { domain to it } }.toMap()
    }

    public fun level(): RelationLevel? = accessLevel?.let(RelationLevel::of)
}

/** Ce qu'a rendu la lecture groupée. */
public sealed interface PersonSettingsAnswer {
    public data class Served(val level: RelationLevel?, val blocks: Map<PersonSettingsDomain, JsonObject>) : PersonSettingsAnswer

    /** Une passerelle d'avant le groupement : retenu pour la session. */
    public data object Unknown : PersonSettingsAnswer

    /** Un refus ou une panne de cette lecture : les routes par domaine prennent le relais, cette fois seulement. */
    public data object Broken : PersonSettingsAnswer

    /** Réseau coupé, session refusée ou limite atteinte : demander autrement n'y changerait rien. */
    public data object Unreachable : PersonSettingsAnswer
}

/** Ce qu'une section reçoit pour SON domaine. */
public sealed interface PersonSettingsBlock {
    public data class Served(val level: RelationLevel?, val data: JsonObject) : PersonSettingsBlock

    /** Le lien ouvre ce partage, mais son bloc manque : la section lit sa route. */
    public data class ReadUnit(val level: RelationLevel) : PersonSettingsBlock

    /** Rien à montrer : le lien n'autorise pas ce partage, ou rien ne répond. */
    public data object Nothing : PersonSettingsBlock
}

/**
 * LES RÉGLAGES QUE JE POSE POUR UNE PERSONNE, EN UNE LECTURE (#26646) — les dix sections d'une fiche s'ouvrent dans la
 * même image ; leurs demandes se rassemblent en une requête, niveau d'accès compris. Une section seule n'emporte que son
 * domaine, et rien n'est retenu au-delà : la demande suivante repart, donc une écriture ou un événement se relit.
 *
 * Quand la passerelle ne groupe pas, le niveau se lit UNE fois, et seules les sections qu'il ouvre lisent leur route —
 * aucune pour quelqu'un sans lien. C'est le niveau d'ACCÈS (communauté et équipe comprises), jamais celui du lien.
 */
public class PersonSettingsGathering(
    scope: CoroutineScope,
    private val viewer: () -> String?,
    private val grouped: suspend (userId: String, domains: Set<PersonSettingsDomain>) -> PersonSettingsAnswer,
    private val accessLevel: suspend (userId: String) -> RelationLevel?,
    gatherMillis: Long = GatheredRead.GATHER_MILLIS,
) {
    private data class Key(val viewerId: String?, val userId: String)

    private val sections = GatheredRead<Key, PersonSettingsDomain, PersonSettingsBlock>(scope, gatherMillis) { key, asked ->
        read(key.userId, asked)
    }

    @Volatile
    private var groupingUnknown = false

    public suspend fun block(userId: String, domain: PersonSettingsDomain): PersonSettingsBlock =
        sections.ask(Key(viewer(), userId), domain) ?: PersonSettingsBlock.Nothing

    private suspend fun read(userId: String, asked: Set<PersonSettingsDomain>): Map<PersonSettingsDomain, PersonSettingsBlock> {
        if (groupingUnknown) return unitReads(userId, asked)
        return when (val answer = quietly { grouped(userId, asked) } ?: PersonSettingsAnswer.Broken) {
            is PersonSettingsAnswer.Served -> served(userId, asked, answer)
            PersonSettingsAnswer.Unknown -> {
                groupingUnknown = true
                unitReads(userId, asked)
            }
            PersonSettingsAnswer.Broken -> unitReads(userId, asked)
            PersonSettingsAnswer.Unreachable -> emptyMap()
        }
    }

    private suspend fun served(
        userId: String,
        asked: Set<PersonSettingsDomain>,
        answer: PersonSettingsAnswer.Served,
    ): Map<PersonSettingsDomain, PersonSettingsBlock> {
        val level = answer.level ?: quietly { accessLevel(userId) }
        return asked.associateWith { domain ->
            answer.blocks[domain]?.let { PersonSettingsBlock.Served(level, it) } ?: missing(domain, level)
        }
    }

    private suspend fun unitReads(userId: String, asked: Set<PersonSettingsDomain>): Map<PersonSettingsDomain, PersonSettingsBlock> {
        val level = quietly { accessLevel(userId) }
        return asked.associateWith { missing(it, level) }
    }

    private fun missing(domain: PersonSettingsDomain, level: RelationLevel?): PersonSettingsBlock =
        if (level == null || level < domain.floor) PersonSettingsBlock.Nothing else PersonSettingsBlock.ReadUnit(level)

    private suspend fun <T> quietly(read: suspend () -> T): T? = try {
        read()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}
