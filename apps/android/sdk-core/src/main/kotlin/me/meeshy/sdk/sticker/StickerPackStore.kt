package me.meeshy.sdk.sticker

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.model.sticker.StickerPackAliases
import me.meeshy.sdk.model.sticker.StickerPackState
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.StickerPackApi
import me.meeshy.sdk.net.apiCall

/**
 * Les packs de stickers installés, cache d'abord : la feuille montre ce qu'elle sait (la dernière liste
 * servie) pendant que [refresh] la revalide ; une panne réseau n'efface jamais la liste. Installer ou
 * retirer un pack est OPTIMISTE ([StickerPackState]) : la bascule est immédiate, le refus du serveur la
 * défait et signale le pack en échec.
 */
@Singleton
public class StickerPackStore @Inject constructor(private val api: StickerPackApi) {
    private val _packs = MutableStateFlow<List<StickerPackSummary>?>(null)
    private val _state = MutableStateFlow(StickerPackState())
    private val _catalogue = MutableStateFlow<List<StickerPackSummary>?>(null)
    private val _aliases = MutableStateFlow<StickerPackAliases?>(null)

    /** `null` = on ne sait pas encore (les packs intégrés sont alors présumés installés). */
    public val packs: StateFlow<List<StickerPackSummary>?> = _packs.asStateFlow()
    public val state: StateFlow<StickerPackState> = _state.asStateFlow()

    /** La Boutique (`GET /sticker-packs`, la route qu'iOS appelle) : `null` tant qu'elle n'a pas répondu une fois. */
    public val catalogue: StateFlow<List<StickerPackSummary>?> = _catalogue.asStateFlow()

    /** Revalide la Boutique ; une panne garde le dernier catalogue servi. */
    public suspend fun loadCatalogue() {
        val result = apiCall { api.catalogue() }
        (result as? NetworkResult.Success)?.data?.packs?.let { _catalogue.value = it }
    }

    public suspend fun refresh() {
        val result = apiCall { api.installed() }
        val list = (result as? NetworkResult.Success)?.data?.packs ?: return
        _packs.value = list
        val inFlight = _state.value.pending.keys.filter { _state.value.isInstalled(it) }
        _state.value = _state.value.copy(installed = list.map { it.slug }.toSet() + inFlight)
    }

    /** Installe ([install] = true) ou retire un pack ; rend `false` si le serveur a refusé (état d'avant restauré). */
    public suspend fun setInstalled(slug: String, install: Boolean): Boolean {
        val before = _state.value
        if (before.isPending(slug) || before.isInstalled(slug) == install) return true
        _state.value = before.begin(slug)
        val result = apiCall { if (install) api.install(slug) else api.uninstall(slug) }
        val ok = result is NetworkResult.Success
        _state.value = if (ok) _state.value.settle(slug) else _state.value.rollback(slug)
        if (ok) settleShelf(slug, install, (result as NetworkResult.Success).data)
        return ok
    }

    /**
     * L'étagère après un geste confirmé (#26655), sans relire tous les paquets : un retrait se filtre sur place ; un ajout
     * prend les stickers que la réponse porte, à défaut la fiche de CE paquet (ni la Boutique ni l'écriture ne servent ses
     * stickers). La liste entière ne se relit que si elle n'était pas connue ou si la fiche ne vient pas.
     */
    private suspend fun settleShelf(slug: String, install: Boolean, served: StickerPackSummary?) {
        if (_packs.value == null) return refresh()
        if (!install) {
            _packs.update { shelf -> shelf?.filter { it.slug != slug } }
            return
        }
        val pack = served?.takeIf { it.items.isNotEmpty() } ?: apiCall { api.detail(slug) }.getOrNull() ?: return refresh()
        if (!_state.value.isInstalled(slug)) return
        _packs.update { shelf -> shelf?.filter { it.slug != slug }?.plus(pack.copy(slug = slug, installed = true)) }
    }

    /**
     * La table d'alias des stickers (#23999, `GET /sticker-packs/aliases`) : les packs et les clés d'avant le
     * découpage thématique. Une panne garde la dernière table servie.
     */
    public suspend fun loadAliases() {
        val result = apiCall { api.aliases() }
        (result as? NetworkResult.Success)?.data?.let { StickerPackAliases.parse(it) }?.let { _aliases.value = it }
    }

    /** Ce qu'un sticker nommé sous une forme d'hier ou d'aujourd'hui désigne ; `null` tant que la table n'est pas lue. */
    public fun resolve(identity: String): Pair<String, String>? = _aliases.value?.resolve(identity)

    /** Les packs qui portent aujourd'hui ce qu'un ancien pack portait ; lui-même sans table. */
    public fun successorsOf(slug: String): List<String> = _aliases.value?.successorsOf(slug) ?: listOf(slug)

    public fun clearFailure() {
        _state.value = _state.value.clearFailure()
    }
}
