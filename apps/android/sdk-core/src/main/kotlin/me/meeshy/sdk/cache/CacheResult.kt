package me.meeshy.sdk.cache

/**
 * Stale-while-revalidate cache states (ARCHITECTURE.md §4).
 *
 * [Fresh]   — within staleTTL, served as-is.
 * [Stale]   — between staleTTL and TTL, served immediately + background refresh.
 * [Syncing] — expired or cold; stale data (if any) emitted while revalidation runs.
 * [Empty]   — never loaded; skeleton shown until [Syncing] completes.
 * [Failed]  — the background refresh failed; [Failed.value] is what was held (`null`: nothing). Part of the flow's own
 *             value, so a screen cannot collect it without deciding what the failure means there (#26688).
 */
sealed interface CacheResult<out T> {

    data class Fresh<T>(val value: T, val ageMillis: Long) : CacheResult<T>

    data class Stale<T>(val value: T, val ageMillis: Long) : CacheResult<T>

    data class Syncing<T>(val value: T?) : CacheResult<T>

    data object Empty : CacheResult<Nothing>

    data class Failed<T>(val value: T?, val error: Throwable) : CacheResult<T>
}

val <T> CacheResult<T>.valueOrNull: T?
    get() = when (this) {
        is CacheResult.Fresh -> value
        is CacheResult.Stale -> value
        is CacheResult.Syncing -> value
        CacheResult.Empty -> null
        is CacheResult.Failed -> value
    }

/** Ce que le flux rend après l'échec [error] d'une relecture partie de cet état : la même copie, et la panne. */
internal fun <T> CacheResult<T>.failedWith(error: Throwable): CacheResult<T> = CacheResult.Failed(valueOrNull, error)
