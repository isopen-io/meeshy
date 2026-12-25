package me.meeshy.sdk.integrations

import java.io.IOException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.integrations.KlipyPage
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef

/**
 * **Les tendances ou la recherche, page par page, dans l'ordre du fournisseur** (#22993, miroir de `StickerGifFeed` d'iOS) : ses
 * conditions interdisent de réordonner. Une réponse arrivée après une nouvelle demande est ignorée, et
 * l'ancienne grille ne se prolonge plus. S'appelle d'un seul fil.
 */
public class KlipyFeed(private val search: KlipySearching) {
    public enum class Phase { IDLE, LOADING, LOADED, EMPTY, FAILED }

    public data class State(val phase: Phase = Phase.IDLE, val items: List<KlipyMedia> = emptyList())

    private val shown = MutableStateFlow(State())
    public val state: StateFlow<State> = shown.asStateFlow()

    private var query = ""
    private var kind = KlipyKind.GIFS
    private var page = 0
    private var hasNext = false
    private var generation = 0
    private var loadingMore = 0

    public suspend fun load(query: String, kind: KlipyKind) {
        generation += 1
        hasNext = false
        val mine = generation
        this.query = query.trim()
        this.kind = kind
        if (shown.value.items.isEmpty()) shown.value = State(Phase.LOADING)
        val served = fetch(1)
        if (mine != generation) return
        page = served?.page ?: 0
        hasNext = served?.hasNext == true
        val items = served?.items.orEmpty().distinctBy { it.slug }
        shown.value = State(
            phase = when {
                served == null -> Phase.FAILED
                items.isEmpty() -> Phase.EMPTY
                else -> Phase.LOADED
            },
            items = items,
        )
    }

    /** La page suivante, une seule à la fois ; un échec se retentera au prochain passage. */
    public suspend fun loadMore() {
        val mine = generation
        if (!hasNext || loadingMore == mine || shown.value.phase != Phase.LOADED) return
        loadingMore = mine
        try {
            val served = fetch(page + 1) ?: return
            if (mine != generation) return
            page = served.page
            hasNext = served.hasNext
            shown.value = shown.value.copy(items = (shown.value.items + served.items).distinctBy { it.slug })
        } finally {
            if (loadingMore == mine) loadingMore = 0
        }
    }

    /**
     * Le choix part par [send], qui rend `false` si rien n'est parti ; le signalement que KLIPY exige à chaque envoi suit, et
     * fermer la feuille ne le perd pas. Un média dont le slug ne peut pas partir ne s'envoie pas.
     */
    public suspend fun pick(media: KlipyMedia, query: String, send: (ProviderMediaRef) -> Boolean) {
        val reference = media.reference ?: return
        if (!send(reference)) return
        withContext(NonCancellable) { search.share(media.kind, media.slug, query.trim()) }
    }

    /** `null` : KLIPY n'a pas répondu. */
    private suspend fun fetch(page: Int): KlipyPage? = try {
        if (query.isEmpty()) search.trending(kind, page) else search.search(kind, query, page)
    } catch (_: IOException) {
        null
    }
}
