package me.meeshy.sdk.post

import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.classifyCache
import me.meeshy.sdk.cache.failedWith
import me.meeshy.sdk.model.ApiPost

/** La panne [error] de la lecture demandée pour un fil servi à [servedAt]. */
private class FeedFailure(val servedAt: Long?, val error: Throwable)

/** La lecture demandée pour un fil servi à [servedAt] ; [job] `null` : ce fil était frais, rien n'a été demandé. */
private class FeedReading(val servedAt: Long?, val job: Job?)

/**
 * Le fil servi cache d'abord (ARCHITECTURE.md §4), qui distingue une LECTURE SERVIE d'une CORRECTION (#26655) : la
 * première change [servedAt], la seconde (suppression, republication, épinglage, j'aime, traduction poussée) ne change
 * que [rows].
 *
 * Un nouvel instant se classe par [classifyCache] et demande [read] une seule fois s'il n'est plus frais. Sous le même
 * instant, les lignes corrigées sont servies aussitôt : la lecture en vol continue, et s'il n'y en a plus aucune ne part,
 * si vieux que soit le fil. Il est alors rendu tel quel ([CacheResult.Fresh] avec son âge vrai) et jamais « périmé », qui
 * annoncerait à l'écran une relecture que personne ne fait. L'âge se rejuge à la prochaine ouverture du flux.
 *
 * [read] rend sa panne, ou `null` : le fil la dit alors ([CacheResult.Failed], avec les lignes gardées), corrections
 * comprises, jusqu'à la prochaine lecture servie.
 */
internal fun feedStreamOf(
    rows: Flow<List<ApiPost>?>,
    servedAt: Flow<Long?>,
    policy: CachePolicy,
    clock: CacheClock,
    read: suspend () -> Throwable?,
): Flow<CacheResult<List<ApiPost>>> = channelFlow {
    var reading: FeedReading? = null
    val failed = MutableStateFlow<FeedFailure?>(null)
    combine(rows, servedAt, failed) { kept, at, failure -> Triple(kept, at, failure?.takeIf { it.servedAt == at }) }
        .distinctUntilChanged()
        .collect { (kept, at, failure) ->
            val age = at?.let { clock.nowMillis() - it } ?: Long.MAX_VALUE
            val classified = classifyCache(kept, age, policy)
            val current = reading?.takeIf { it.servedAt == at }
            when {
                current == null -> {
                    reading?.job?.cancel()
                    send(classified)
                    reading = FeedReading(at, if (classified is CacheResult.Fresh) null else launch { read()?.let { failed.value = FeedFailure(at, it) } })
                }
                failure != null -> send(classified.failedWith(failure.error))
                kept == null || current.job?.isActive == true -> send(classified)
                else -> send(CacheResult.Fresh(kept, age))
            }
        }
}

internal typealias FeedCorrection = (List<ApiPost>) -> List<ApiPost>

/**
 * Les corrections du fil reçues pendant qu'une lecture est en vol (#26655). La page servie a pu être composée avant elles :
 * elles s'y rejouent, au lieu de coûter une seconde lecture. Seules y entrent des corrections IDEMPOTENTES (un retrait,
 * une valeur absolue), sans effet sur une page qui les porte déjà.
 */
internal class FeedCorrections {
    private val journals = MutableStateFlow<Map<Any, List<FeedCorrection>>>(emptyMap())

    /** Une lecture part ; la clé rendue désigne ce qui se corrige d'ici son retour. */
    fun opened(): Any = Any().also { reading -> journals.update { it + (reading to emptyList()) } }

    /** Garde [correction] pour chaque lecture en vol ; sans lecture en vol, rien ne se garde. */
    fun record(correction: FeedCorrection) {
        journals.update { open -> open.mapValues { (_, kept) -> kept + correction } }
    }

    fun replayedOn(posts: List<ApiPost>, reading: Any): List<ApiPost> =
        journals.value[reading].orEmpty().fold(posts) { rows, correct -> correct(rows) }

    fun closed(reading: Any) {
        journals.update { it - reading }
    }
}

/** Ces lignes, celle de [postId] remplacée par [merge] ; la MÊME liste quand elle est absente ou que la fusion n'apporte rien. */
internal fun List<ApiPost>.foldingRow(postId: String, merge: (ApiPost) -> ApiPost?): List<ApiPost> {
    val index = indexOfFirst { it.id == postId }
    val merged = getOrNull(index)?.let(merge) ?: return this
    return toMutableList().also { it[index] = merged }
}

/** [post] en tête de ces lignes ; la MÊME liste quand il y est déjà. */
internal fun List<ApiPost>.headedBy(post: ApiPost): List<ApiPost> = if (any { it.id == post.id }) this else listOf(post) + this
