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
    val bringBlocked: Boolean = false,
    val talkieBlocked: Boolean = false,
    val togetherBlocked: Boolean = false,
    val listeningCategoryShared: Boolean = false,
    val newsNotify: Boolean? = null,
) {
    /** Les réglages du lien lui-même : la route les sert avec ou sans `include`, aujourd'hui comme avant le groupement. */
    public fun base(): RelationPersonSettings = RelationPersonSettings(
        userId = userId,
        bringBlocked = bringBlocked,
        talkieBlocked = talkieBlocked,
        togetherBlocked = togetherBlocked,
        listeningCategoryShared = listeningCategoryShared,
        newsNotify = newsNotify,
    )

    public fun blocks(): Map<PersonSettingsDomain, JsonObject>? = domains?.let { served ->
        PersonSettingsDomain.entries.mapNotNull { domain -> (served[domain.wire] as? JsonObject)?.let { domain to it } }.toMap()
    }

    public fun level(): RelationLevel? = accessLevel?.let(RelationLevel::of)
}

/** Ce qu'a rendu la lecture groupée. */
public sealed interface PersonSettingsAnswer {
    public data class Served(
        val level: RelationLevel?,
        val blocks: Map<PersonSettingsDomain, JsonObject>,
        val base: RelationPersonSettings? = null,
    ) : PersonSettingsAnswer

    /** Une passerelle d'avant le groupement : retenu pour la session. Elle a tout de même servi les réglages du lien. */
    public data class Unknown(val base: RelationPersonSettings? = null) : PersonSettingsAnswer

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
 * LES RÉGLAGES QUE JE POSE POUR UNE PERSONNE, EN UNE LECTURE (#26646) — les dix sections d'une fiche et ses interrupteurs
 * (Bring, talkie, ensemble, ce que j'écoute) s'ouvrent dans la même image ; leurs demandes se rassemblent en une requête,
 * niveau d'accès compris. Une section seule n'emporte que son domaine.
 *
 * Ce qui a été SERVI le reste [keptMillis] (#26653) : passer de la Vitrine aux Actions puis revenir ne relit rien. Une
 * écriture ([forget]) ou un changement annoncé en direct ([revision]) l'oublie, réponse en route comprise ; un refus ou une
 * panne ne se retient jamais.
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
    private val now: () -> Long = System::currentTimeMillis,
    private val revision: () -> Long = { 0L },
    private val keptMillis: Long = KEPT_MILLIS,
) {
    private data class Key(val viewerId: String?, val userId: String, val writes: Int, val revision: Long)

    /** Une part de la fiche : un domaine, ou (`null`) les réglages du lien lui-même. */
    private data class Part(val domain: PersonSettingsDomain?)

    private sealed interface Answer {
        data class Section(val block: PersonSettingsBlock) : Answer
        data class Base(val settings: RelationPersonSettings) : Answer
    }

    private class Kept(val answeredAt: Long, val answer: Answer)

    private val lock = Any()
    private val writes = mutableMapOf<String, Int>()
    private val kept = mutableMapOf<Pair<Key, Part>, Kept>()

    private val sheet = GatheredRead<Key, Part, Answer>(scope, gatherMillis) { key, asked ->
        read(key.userId, asked).also { keep(key, it) }
    }

    @Volatile
    private var groupingUnknown = false

    public suspend fun block(userId: String, domain: PersonSettingsDomain): PersonSettingsBlock =
        (ask(userId, Part(domain)) as? Answer.Section)?.block ?: PersonSettingsBlock.Nothing

    /** Les réglages du lien lui-même ; `null` quand rien ne répond. */
    public suspend fun base(userId: String): RelationPersonSettings? = (ask(userId, Part(null)) as? Answer.Base)?.settings

    /** Un réglage posé pour [userId] vient de changer ici : la prochaine demande repart, une réponse en route ne se retient pas. */
    public fun forget(userId: String): Unit = synchronized(lock) {
        writes[userId] = (writes[userId] ?: 0) + 1
        kept.keys.removeAll { (key, _) -> key.userId == userId }
    }

    private suspend fun ask(userId: String, part: Part): Answer? {
        val key = synchronized(lock) { Key(viewer(), userId, writes[userId] ?: 0, revision()) }
        return held(key, part) ?: sheet.ask(key, part)
    }

    private fun held(key: Key, part: Part): Answer? = synchronized(lock) {
        kept[key to part]?.takeIf { it.isFresh() }?.answer
    }

    private fun keep(key: Key, answers: Map<Part, Answer>) = synchronized(lock) {
        kept.entries.removeAll { (_, held) -> !held.isFresh() }
        if (key.writes != (writes[key.userId] ?: 0) || key.revision != revision()) return@synchronized
        answers.filterValues { it.isServed() }.forEach { (part, answer) -> kept[key to part] = Kept(now(), answer) }
    }

    private fun Kept.isFresh(): Boolean = now() - answeredAt in 0 until keptMillis

    private fun Answer.isServed(): Boolean = this is Answer.Base || (this as? Answer.Section)?.block is PersonSettingsBlock.Served

    private suspend fun read(userId: String, asked: Set<Part>): Map<Part, Answer> {
        val domains = asked.mapNotNull { it.domain }.toSet()
        val wantsBase = Part(null) in asked
        if (groupingUnknown) {
            val base = if (wantsBase) baseAlone(userId) else null
            return answers(unitReads(userId, domains), base)
        }
        return when (val answer = quietly { grouped(userId, domains) } ?: PersonSettingsAnswer.Broken) {
            is PersonSettingsAnswer.Served -> answers(served(userId, domains, answer), answer.base)
            is PersonSettingsAnswer.Unknown -> {
                groupingUnknown = groupingUnknown || domains.isNotEmpty()
                answers(unitReads(userId, domains), answer.base)
            }
            PersonSettingsAnswer.Broken -> answers(unitReads(userId, domains), base = null)
            PersonSettingsAnswer.Unreachable -> emptyMap()
        }
    }

    private suspend fun baseAlone(userId: String): RelationPersonSettings? =
        when (val answer = quietly { grouped(userId, emptySet()) }) {
            is PersonSettingsAnswer.Served -> answer.base
            is PersonSettingsAnswer.Unknown -> answer.base
            else -> null
        }

    private fun answers(blocks: Map<PersonSettingsDomain, PersonSettingsBlock>, base: RelationPersonSettings?): Map<Part, Answer> =
        blocks.entries.associate { (domain, block) -> Part(domain) to Answer.Section(block) } +
            listOfNotNull(base).associate { Part(null) to Answer.Base(it) }

    private suspend fun served(
        userId: String,
        asked: Set<PersonSettingsDomain>,
        answer: PersonSettingsAnswer.Served,
    ): Map<PersonSettingsDomain, PersonSettingsBlock> {
        if (asked.isEmpty()) return emptyMap()
        val level = answer.level ?: quietly { accessLevel(userId) }
        return asked.associateWith { domain ->
            answer.blocks[domain]?.let { PersonSettingsBlock.Served(level, it) } ?: missing(domain, level)
        }
    }

    private suspend fun unitReads(userId: String, asked: Set<PersonSettingsDomain>): Map<PersonSettingsDomain, PersonSettingsBlock> {
        if (asked.isEmpty()) return emptyMap()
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

    private companion object {
        /** Le temps qu'une fiche reste ouverte d'une face à l'autre. */
        const val KEPT_MILLIS = 30_000L
    }
}
