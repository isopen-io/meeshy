package me.meeshy.sdk.preferences

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.audio.AudioPreferencesStore
import me.meeshy.sdk.model.AudioPreferenceSyncBody
import me.meeshy.sdk.model.NotificationPreferenceSyncBody
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.model.PrivacyPreferenceSyncBody
import me.meeshy.sdk.model.net.SharedRead
import me.meeshy.sdk.model.preferences.PreferencesCatchUpLaw
import me.meeshy.sdk.model.routeSegment
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.withoutReplay
import me.meeshy.sdk.notification.NotificationPreferencesStore
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import timber.log.Timber

/** Ce qu'a donné la lecture unique des préférences. */
internal enum class PreferencesCatchUpOutcome {
    /** Lue (ou confirmée par un 304), et posée là où rien n'attend. */
    READ,

    /** Rien à lire maintenant (hors session) ou pas de réponse : les blocs gardent leur valeur. */
    SKIPPED,

    /** La passerelle ne connaît pas la lecture unique : l'appelant relit catégorie par catégorie. */
    UNKNOWN_ROUTE,
}

/**
 * LA lecture des sept catégories (#26646) : une requête conditionnelle, partagée par la connexion de la socket, le retour
 * au premier plan et l'ouverture d'un compte, au lieu de sept lectures par déclencheur.
 *
 * Les règles sont dans [PreferencesCatchUpLaw] ; cette classe ne fait que relever ce que l'appareil tient, demander, puis
 * poser chaque bloc dans le magasin qui le garde. Les relectures d'UNE catégorie (événement socket, écriture refusée)
 * restent sans condition chez [PreferencesSyncCoordinator].
 */
internal class PreferencesCatchUp(
    private val sync: CategorySyncRepository,
    private val notificationStore: NotificationPreferencesStore,
    private val privacyStore: PrivacyPreferencesStore,
    private val audioStore: AudioPreferencesStore,
) {
    /** Ce qu'une lecture a donné : les sept blocs, et si les règles de traduction jointes sont à jour sur l'appareil. */
    private data class Answered(val outcome: PreferencesCatchUpOutcome, val rulesRead: Boolean)

    private val rules = sync.translationRules()
    private val reading = SharedRead<Answered>(
        freshForMillis = FRESH_FOR_MILLIS,
        now = sync::nowMillis,
        owner = sync::accountId,
    )

    @Volatile
    private var routeUnknown = false

    suspend fun run(): PreferencesCatchUpOutcome {
        if (routeUnknown) return PreferencesCatchUpOutcome.UNKNOWN_ROUTE
        return answered()?.outcome ?: PreferencesCatchUpOutcome.SKIPPED
    }

    /** `true` quand la lecture partagée vient de confirmer ou de poser les règles de traduction. */
    suspend fun translationRulesRead(): Boolean = !routeUnknown && answered()?.rulesRead == true

    /** Aucun écran n'attend cette lecture : refusée, elle laisse la connexion ou le retour suivant la redemander (#26657). */
    private suspend fun answered(): Answered? {
        val account = sync.accountId() ?: return null
        return reading.get { withoutReplay { read(account) } }
    }

    /** La connexion vient de tomber : ce qui a changé pendant la coupure n'est annoncé par personne, il faudra relire. */
    fun invalidate() = reading.invalidate()

    /** `null` quand la lecture n'a pas abouti : elle n'est alors pas partagée au-delà de ceux qui l'attendaient. */
    private suspend fun read(account: String): Answered? {
        val atDeparture = held()
        val ifNoneMatch = PreferencesCatchUpLaw.ifNoneMatch(sync.keptValidator(), account, atDeparture)
        return when (val answer = sync.readBlocks(ifNoneMatch)) {
            ConditionalResult.NotModified -> Answered(PreferencesCatchUpOutcome.READ, rulesRead = rules.coveredBy(ifNoneMatch))
            is ConditionalResult.Fresh -> {
                if (sync.accountId() != account) return null
                val rulesRead = rules.keepIncluded(answer.data, answer.etag)
                fold(account, answer.data, answer.etag, atDeparture)
                Answered(PreferencesCatchUpOutcome.READ, rulesRead)
            }
            is ConditionalResult.Failure -> refused(answer.error)?.let { Answered(it, rulesRead = false) }
        }
    }

    private suspend fun fold(account: String, served: JsonObject, etag: String?, atDeparture: Map<String, String>) {
        val owed = PreferenceCategory.entries.filter { sync.owesWrite(it) }.map { it.routeSegment }.toSet()
        val folded = PreferencesCatchUpLaw.foldable(served, atDeparture, held(), owed)
            .filter { (category, block) -> foldBlock(category, block) }
            .keys
        sync.keepValidator(PreferencesCatchUpLaw.next(account, etag, served, folded, held()))
    }

    private suspend fun foldBlock(category: String, block: JsonElement): Boolean = when (category) {
        PreferenceCategory.NOTIFICATION.routeSegment -> decoded(NotificationPreferenceSyncBody.serializer(), block) {
            notificationStore.setPreferences(it.toPreferences(notificationStore.awaitHydrated()))
        }
        PreferenceCategory.PRIVACY.routeSegment -> decoded(PrivacyPreferenceSyncBody.serializer(), block) {
            privacyStore.setPreferences(it.toPreferences(privacyStore.awaitHydrated()))
        }
        PreferenceCategory.AUDIO.routeSegment -> decoded(AudioPreferenceSyncBody.serializer(), block) {
            audioStore.setPreferences(it.toPreferences(audioStore.awaitHydrated()))
        }
        else -> PreferenceCategory.entries.firstOrNull { it.routeSegment == category }?.let { sync.foldServed(it, block) } ?: false
    }

    /** Un bloc illisible laisse sa valeur locale et ne retient pas les autres. */
    private suspend fun <T> decoded(serializer: DeserializationStrategy<T>, block: JsonElement, store: suspend (T) -> Unit): Boolean {
        val body = try {
            MeeshyApi.json.decodeFromJsonElement(serializer, block)
        } catch (illegible: SerializationException) {
            Timber.w(illegible, "Bloc de préférences illisible")
            return false
        }
        store(body)
        return true
    }

    private fun refused(error: ApiError): PreferencesCatchUpOutcome? {
        val status = error.httpStatus
        if (status != null && status in CLIENT_ERRORS && status !in PASSING_REFUSALS) {
            routeUnknown = true
            return PreferencesCatchUpOutcome.UNKNOWN_ROUTE
        }
        Timber.w("Relecture des préférences échouée : %s", error.message)
        return null
    }

    private suspend fun held(): Map<String, String> = mapOf(
        PreferenceCategory.NOTIFICATION.routeSegment to
            written(NotificationPreferenceSyncBody.serializer(), NotificationPreferenceSyncBody.from(notificationStore.awaitHydrated())),
        PreferenceCategory.PRIVACY.routeSegment to
            written(PrivacyPreferenceSyncBody.serializer(), PrivacyPreferenceSyncBody.from(privacyStore.awaitHydrated())),
        PreferenceCategory.AUDIO.routeSegment to
            written(AudioPreferenceSyncBody.serializer(), AudioPreferenceSyncBody.from(audioStore.awaitHydrated())),
    ).plus(SNAPSHOT_CATEGORIES.associate { it.routeSegment to sync.heldBlock(it) })
        .mapValues { (_, block) -> PreferencesCatchUpLaw.imprint(block) }

    private fun <T> written(serializer: KSerializer<T>, body: T): String = MeeshyApi.json.encodeToString(serializer, body)

    private companion object {
        /** Le temps d'un lancement : l'identité restaurée, le premier plan et la socket demandent la même lecture. */
        const val FRESH_FOR_MILLIS = 10_000L
        val CLIENT_ERRORS = 400..499
        val PASSING_REFUSALS = setOf(401, 408, 429)
        val SNAPSHOT_CATEGORIES = listOf(
            PreferenceCategory.MESSAGE,
            PreferenceCategory.VIDEO,
            PreferenceCategory.DOCUMENT,
            PreferenceCategory.APPLICATION,
        )
    }
}
