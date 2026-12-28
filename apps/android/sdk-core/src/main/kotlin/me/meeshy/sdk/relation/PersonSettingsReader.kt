package me.meeshy.sdk.relation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.relation.GroupedPersonSettingsWire
import me.meeshy.sdk.model.relation.PersonSettingsAnswer
import me.meeshy.sdk.model.relation.PersonSettingsBlock
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.PersonSettingsGathering
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationPersonSettings
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.RelationsApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.RelationSocketEventsManager

/** Les deux lectures de la fiche d'une personne — isolées pour que les tests les pilotent à la main. */
internal class PersonSettingsSources(
    val viewerId: () -> String?,
    val grouped: suspend (userId: String, domains: Set<PersonSettingsDomain>) -> NetworkResult<GroupedPersonSettingsWire>,
    val accessLevel: suspend (userId: String) -> String?,
    val now: () -> Long = System::currentTimeMillis,
    /** Avance à chaque réglage ou niveau de lien changé en direct : ce qui était gardé avant ne vaut plus. */
    val revision: () -> Long = { 0L },
)

/** Un réglage servi, avec le niveau d'accès qui décide de ce que la fiche peut offrir. */
internal data class LeveledSettings<T>(val level: RelationLevel, val value: T)

/**
 * Ce que je partage à UNE personne, lu une fois pour les dix sections de sa fiche (#26646) : batterie, sommeil, chute…
 * demandaient chacune leur réglage ET le niveau du lien, soit vingt requêtes ; ses interrupteurs (Bring, talkie…) relisaient
 * encore la même route. Les règles sont dans [PersonSettingsGathering] ; cette classe lit, traduit les refus et décode.
 * Toute écriture d'un de ces réglages passe par [writing], qui périme ce qui était gardé.
 */
@Singleton
class PersonSettingsReader internal constructor(
    sources: PersonSettingsSources,
    private val json: Json,
    dispatcher: CoroutineDispatcher,
) {
    @Inject
    constructor(
        api: RelationsApi,
        session: SessionRepository,
        json: Json,
        sockets: RelationSocketEventsManager,
        @DefaultDispatcher dispatcher: CoroutineDispatcher,
    ) : this(
        PersonSettingsSources(
            viewerId = { session.currentUserId },
            grouped = { userId, domains ->
                apiCall { api.groupedSettings(userId, domains.takeIf { it.isNotEmpty() }?.let(PersonSettingsDomain::query)) }
            },
            accessLevel = { userId ->
                (apiCall { api.byUserId(userId) } as? NetworkResult.Success)?.data?.let { it.accessLevel ?: it.effectiveLevel }
            },
            revision = { sockets.linkRevision },
        ),
        json,
        dispatcher,
    )

    private val gathering = PersonSettingsGathering(
        scope = CoroutineScope(SupervisorJob() + dispatcher),
        viewer = sources.viewerId,
        grouped = { userId, domains -> answer(sources.grouped(userId, domains)) },
        accessLevel = { userId -> sources.accessLevel(userId)?.let(RelationLevel::of) },
        now = sources.now,
        revision = sources.revision,
    )

    /** Mes réglages du lien avec [userId] (Bring, talkie, ensemble, ce que j'écoute, ses nouveautés) ; `null` en panne. */
    internal suspend fun base(userId: String): RelationPersonSettings? = gathering.base(userId)

    /** Écrit un réglage de [userId] : ce qui était gardé pour cette personne ne vaut plus, que l'écriture passe ou non. */
    internal suspend fun <T> writing(userId: String, write: suspend () -> T): T = try {
        write()
    } finally {
        gathering.forget(userId)
    }

    /** Mon réglage [domain] pour [userId], ou `null` quand le lien n'en autorise aucun ou que rien ne répond. */
    internal suspend fun <T : Any> read(
        userId: String,
        domain: PersonSettingsDomain,
        serializer: KSerializer<T>,
        unit: suspend () -> ApiResponse<T>,
    ): LeveledSettings<T>? = when (val block = gathering.block(userId, domain)) {
        is PersonSettingsBlock.Served -> {
            val level = block.level ?: RelationLevel.PUBLIC
            (json.blockOrNull(serializer, block.data) ?: readUnit(unit))?.let { LeveledSettings(level, it) }
        }
        is PersonSettingsBlock.ReadUnit -> readUnit(unit)?.let { LeveledSettings(block.level, it) }
        PersonSettingsBlock.Nothing -> null
    }

    private suspend fun <T : Any> readUnit(unit: suspend () -> ApiResponse<T>): T? =
        (apiCall { unit() } as? NetworkResult.Success)?.data

    private fun answer(served: NetworkResult<GroupedPersonSettingsWire>): PersonSettingsAnswer = when (served) {
        is NetworkResult.Success -> served.data.blocks()
            ?.let { PersonSettingsAnswer.Served(served.data.level(), it, served.data.base()) }
            ?: PersonSettingsAnswer.Unknown(served.data.base())
        is NetworkResult.Failure -> refusal(served.error)
    }

    private fun refusal(error: ApiError): PersonSettingsAnswer =
        if (error.isOutOfReach) PersonSettingsAnswer.Unreachable else PersonSettingsAnswer.Broken
}
