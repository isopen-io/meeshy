package me.meeshy.core.kernel.scenes

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Ce qu'une origine dessine : le squelette, son contenu, ou l'échec (miroir de `SourcesPhase` d'iOS). */
public sealed interface ScenePhase {
    /** Une origine s'ouvre en chargement, jamais vide : le vide se constate, il ne se présume pas. */
    public data object Loading : ScenePhase
    public data class Loaded(override val items: List<SceneMedia>) : ScenePhase
    public data class Failed(val isOffline: Boolean) : ScenePhase

    public val items: List<SceneMedia> get() = emptyList()

    /** `keepsServed` : les médias servis répondaient à la MÊME requête — sinon on les croirait sa réponse. */
    public fun failing(isOffline: Boolean, keepsServed: Boolean): ScenePhase =
        if (keepsServed && items.isNotEmpty()) this else Failed(isOffline)
}

/**
 * `servedQuery` : la recherche à laquelle `phase` RÉPOND (vide : toutes) ; la vue ne refiltre jamais cette réponse.
 * `isServed` : ce serveur connaît la route ; sinon ses puces n'existent pas.
 */
public data class SceneSourceState(
    val phase: ScenePhase = ScenePhase.Loading,
    val kinds: List<SceneKind> = emptyList(),
    val query: String = "",
    val servedQuery: String = "",
    val hasMore: Boolean = false,
    val isServed: Boolean = true,
)

/**
 * **Mes scènes, lues pour une puce** (miroir de `SceneSourceModel` d'iOS, #22448, #23119, #23181) — la source
 * « Scènes » (`GET /me/media-library`). Le cache d'abord ; la relecture garde ce qui est servi ; une réponse ne
 * s'écrit QUE pour les genres et la recherche encore montrés — un « Réessayer » lancé sur une puce quittée ne
 * peint jamais la suivante. Les pages suivantes se lisent au bout de la liste. Un serveur sans la route se retient
 * ([SceneLibraryMemory], #22603).
 *
 * Confinée au fil de son hôte (le `viewModelScope` principal), comme le modèle iOS l'est au `MainActor`.
 */
public class SceneSource(
    private val scenes: KernelSceneMediaProviding,
    private val cache: SceneMediaCache,
    private val owner: () -> String?,
    private val memory: SceneLibraryMemory = InMemorySceneLibraryMemory(),
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val mutable = MutableStateFlow(SceneSourceState(isServed = !memory.isAbsent()))
    public val state: StateFlow<SceneSourceState> = mutable.asStateFlow()

    private var cursors: Map<SceneKind, String> = emptyMap()
    private var isLoadingMore = false

    /**
     * Montre [kinds] : le cache tout de suite s'il en a, le squelette sinon, puis la relecture — sauf si la dernière
     * est encore fraîche. Une recherche garde ce qui est montré et relit la passerelle avec `q`.
     */
    public suspend fun show(kinds: List<SceneKind>, query: String = "") {
        val needle = query.trim()
        val sameKinds = kinds == mutable.value.kinds
        mutable.update { it.copy(kinds = kinds, query = needle) }
        if (needle.isEmpty() || !sameKinds) {
            val reader = owner()
            val remembered = cache.items(kinds, reader)
            apply(remembered?.let { ScenePhase.Loaded(it) } ?: ScenePhase.Loading, answering = "")
            val reading = cache.freshReading(kinds, reader, now()).takeIf { needle.isEmpty() && remembered?.isNotEmpty() == true }
            if (reading != null) {
                cursors = reading.cursors
                mutable.update { it.copy(hasMore = reading.cursors.isNotEmpty()) }
                return
            }
        }
        load()
    }

    /** « Réessayer » : relire les genres montrés. */
    public suspend fun reload() {
        load()
    }

    /** Le bout de la liste est atteint : la page suivante de chaque genre qui en a une. */
    public suspend fun loadMore() {
        val current = mutable.value
        val shown = (current.phase as? ScenePhase.Loaded)?.items ?: return
        if (!current.hasMore || isLoadingMore) return
        isLoadingMore = true
        try {
            val requested = current.kinds
            val needle = current.query
            val added = mutableListOf<SceneMedia>()
            val next = mutableMapOf<SceneKind, String>()
            for ((kind, cursor) in cursors.filterKeys { it in requested }) {
                val served = try {
                    scenes.sceneMedia(kind, cursor, needle.ifEmpty { null })
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    next[kind] = cursor
                    continue
                }
                added += served.items
                ScenePages.followingCursor(cursor, served.nextCursor, served.items.size)?.let { next[kind] = it }
            }
            if (!stillShowing(requested, needle)) return
            cursors = next
            val merged = ScenePages.appending(added, to = shown)
            apply(ScenePhase.Loaded(merged), answering = needle)
            mutable.update { it.copy(hasMore = next.isNotEmpty()) }
            if (needle.isNotEmpty()) return
            val reader = owner()
            cache.store(merged, requested, reader)
            cache.noteCursors(next, requested, reader)
        } finally {
            isLoadingMore = false
        }
    }

    private suspend fun load() {
        val requested = mutable.value.kinds
        val needle = mutable.value.query
        val reader = owner()
        val cached = mutable.value.phase.items
        if (mutable.value.phase is ScenePhase.Failed) apply(ScenePhase.Loading)
        val previous = mutable.value.phase
        val collected = mutableMapOf<SceneKind, String>()
        val outcome = try {
            ScenePhase.Loaded(firstPages(requested, needle, collected))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: SceneLibraryAbsent) {
            learn(absent = true)
            return
        } catch (error: Exception) {
            previous.failing(isOffline = error is IOException, keepsServed = needle == mutable.value.servedQuery)
        }
        if (outcome is ScenePhase.Loaded) learn(absent = false)
        val shown = if (outcome is ScenePhase.Loaded) {
            ScenePhase.Loaded(ScenePages.merge(outcome.items, hasMore = collected.isNotEmpty(), cached = if (needle.isEmpty()) cached else emptyList()))
        } else {
            outcome
        }
        if (needle.isEmpty() && shown is ScenePhase.Loaded) {
            cache.store(shown.items, requested, reader)
            cache.markRefreshed(requested, reader, now(), collected.toMap())
        }
        if (!stillShowing(requested, needle)) return
        if (shown is ScenePhase.Loaded) {
            cursors = collected.toMap()
            mutable.update { it.copy(hasMore = collected.isNotEmpty()) }
        }
        apply(shown, answering = needle)
    }

    /** Les genres lus ensemble, dans leur ordre ; un genre en échec n'empêche pas les autres, sauf s'ils échouent tous. */
    private suspend fun firstPages(kinds: List<SceneKind>, needle: String, cursors: MutableMap<SceneKind, String>): List<SceneMedia> {
        val results = coroutineScope {
            kinds.map { kind ->
                async {
                    try {
                        Result.success(kind to scenes.sceneMedia(kind, cursor = null, query = needle.ifEmpty { null }))
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        Result.failure(error)
                    }
                }
            }.awaitAll()
        }
        val served = results.mapNotNull { it.getOrNull() }
        if (served.isEmpty()) results.firstOrNull()?.exceptionOrNull()?.let { throw it }
        served.forEach { (kind, page) -> ScenePages.followingCursor(null, page.nextCursor, page.items.size)?.let { cursors[kind] = it } }
        return served.flatMap { (_, page) -> page.items }
    }

    private fun learn(absent: Boolean) {
        memory.learn(absent)
        mutable.update { it.copy(isServed = !absent) }
    }

    private fun stillShowing(kinds: List<SceneKind>, needle: String): Boolean =
        mutable.value.kinds == kinds && mutable.value.query == needle

    private fun apply(next: ScenePhase, answering: String? = null) {
        mutable.update { state ->
            val served = if (answering != null && next is ScenePhase.Loaded) answering else state.servedQuery
            state.copy(phase = next, servedQuery = served)
        }
    }
}
