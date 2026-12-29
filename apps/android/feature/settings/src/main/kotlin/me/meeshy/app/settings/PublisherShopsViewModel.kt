package me.meeshy.app.settings

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.model.appearance.AppearancePackDomain
import me.meeshy.sdk.model.pack.PackDomain
import me.meeshy.sdk.model.packs.PackPublisherPage
import me.meeshy.sdk.model.packs.PackPublisherRef
import me.meeshy.sdk.model.packs.PackShelfPhase
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.model.packs.PublisherShopPack
import me.meeshy.sdk.model.packs.PublisherShopsResponse
import me.meeshy.sdk.packs.PackShopRepository
import me.meeshy.sdk.packs.PublisherInstallOutcome
import me.meeshy.sdk.packs.PublisherShopsRepository
import me.meeshy.sdk.session.SessionRepository

/**
 * La fiche d'un créateur et ses boutiques, telles que l'écran les peint. [shops] est la dernière réponse du SERVEUR
 * (cache ou réseau), les gestes en vol peints par-dessus ; `null` à froid seulement.
 */
data class PublisherShopsUiState(
    val slug: String,
    val shop: PublisherShop? = null,
    val shops: PublisherShopsResponse? = null,
    val loadFailed: Boolean = false,
    val page: PackPublisherPage? = null,
    val pageLoaded: Boolean = false,
    val pending: Set<String> = emptySet(),
    val failed: Boolean = false,
    val contents: Map<String, ShopPackContents> = emptyMap(),
    val me: ShopViewerMe = ShopViewerMe(),
) {
    /** L'identité du créateur : ses boutiques la portent, sa page aussi ; l'adresse en dernier recours. */
    val publisher: PackPublisherRef
        get() = shops?.publisher ?: page?.publisher ?: PackPublisherRef(slug = slug, name = slug)

    /** Les boutiques à proposer ; une boutique sans pack n'a pas de bouton (absente, jamais grisée). */
    val offered: List<PublisherShop> get() = shops?.offered.orEmpty()

    /** Les packs de la boutique ouverte ; `null` à froid. */
    val packs: List<PublisherShopPack>? get() = shop?.let { opened -> shops?.packs(opened) }

    /** Ce que la fiche (ou la boutique) peint : des lignes fantômes à froid, jamais un spinner sur un cache non vide. */
    val phase: PackShelfPhase
        get() = PackShelfPhase.ofSize(if (shop == null) shops?.let { offered.size } else packs?.size, loadFailed)

    /** L'élément d'une décoration à dessiner par sa clé, s'il est connu de cet appareil. */
    fun drawnItem(pack: PublisherShopPack, key: String): ShopItem? =
        (contents[pack.id] as? ShopPackContents.Ready)?.items?.firstOrNull { it.key == key }
}

/**
 * Le créateur (#24018, iOS `PublisherPageView`) et ses trois boutiques. **Télécharger / Supprimer sont optimistes** : le
 * geste est peint par-dessus la réponse servie, jamais écrit dedans ; le serveur tranche, un refus retire seulement le
 * geste et le dit. Un pack payant n'est pas acheté ici : la vitrine unique, qui porte le solde, s'en charge.
 */
@HiltViewModel
class PublisherShopsViewModel @Inject constructor(
    private val repository: PublisherShopsRepository,
    private val resolver: ShopItemResolver,
    showcase: PackShopRepository,
    session: SessionRepository,
    savedState: SavedStateHandle,
) : ViewModel() {

    private val slug: String = savedState.get<String>(ARG_SLUG).orEmpty()
    private val opened: PublisherShop? = PublisherShop.fromWire(savedState.get<String>(ARG_SHOP))
    private val language: String = java.util.Locale.getDefault().language

    private val served = MutableStateFlow<PublisherShopsResponse?>(null)
    private val loadFailed = MutableStateFlow(false)
    private val page = MutableStateFlow<Pair<PackPublisherPage?, Boolean>>(null to false)
    private val installing = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    private val failed = MutableStateFlow(false)
    private val contents = MutableStateFlow<Map<String, ShopPackContents>>(emptyMap())
    private val asked = mutableSetOf<String>()

    private val base = combine(served, installing, loadFailed, page, failed) { shops, wanted, failure, (read, loaded), refused ->
        PublisherShopsUiState(
            slug = slug,
            shop = opened,
            shops = shops?.showingInstalls(wanted),
            loadFailed = failure && shops == null,
            page = read,
            pageLoaded = loaded,
            pending = wanted.keys,
            failed = refused,
        )
    }

    val state: StateFlow<PublisherShopsUiState> = combine(base, contents, session.currentUser) { ui, known, user ->
        ui.copy(contents = known, me = ShopViewerMe.of(user))
    }.stateIn(viewModelScope, SharingStarted.Eagerly, PublisherShopsUiState(slug = slug, shop = opened))

    init {
        viewModelScope.launch {
            repository.shops(slug, onSyncError = { loadFailed.value = true }).collect { result ->
                result.valueOrNull?.let { shops ->
                    served.value = shops
                    loadFailed.value = result is CacheResult.Failed
                    prepare(shops)
                }
            }
        }
        if (opened == null) viewModelScope.launch { page.value = repository.page(slug) to true }
        viewModelScope.launch { showcase.installations.collect { repository.onInstallationUpdated(it) } }
    }

    fun retry() {
        loadFailed.value = false
        viewModelScope.launch { reread() }
    }

    fun dismissFailure() {
        failed.value = false
    }

    /** Télécharger ou Supprimer : un seul geste à la fois par pack ; ni un pack payant pas encore à moi, ni un pack verrouillé. */
    fun toggle(pack: PublisherShopPack) {
        val current = served.value?.shops?.flatMap { it.packs }?.firstOrNull { it.id == pack.id } ?: return
        if (current.id in installing.value) return
        val summary = current.summary
        if (!summary.canToggleInstall || (current.installed && !current.removable)) return
        val wanted = !current.installed
        failed.value = false
        installing.update { it + (current.id to wanted) }
        viewModelScope.launch {
            val outcome = withContext(NonCancellable) {
                try {
                    repository.setInstalled(slug, current.packDomain, current.slug, installed = wanted)
                } catch (_: Exception) {
                    null
                }
            }
            if (outcome is PublisherInstallOutcome.Done) {
                served.update { it?.installSettled(current.domain, current.slug, outcome.installed) }
            } else {
                failed.value = true
            }
            installing.update { it - current.id }
            if (outcome is PublisherInstallOutcome.Refused && outcome.refusal.definitive) reread()
        }
    }

    /** Une décoration se dessine par sa clé : le contenu de son pack est lu une fois, depuis ce que l'app embarque. */
    private fun prepare(shops: PublisherShopsResponse) {
        shops.shops.flatMap { it.packs }
            .filter { pack -> pack.examples.any { it.imagePath == null } }
            .forEach { pack ->
                val domain = pack.packDomain.appearance() ?: return@forEach
                if (!asked.add(pack.id)) return@forEach
                viewModelScope.launch {
                    val read = try {
                        resolver.contents(domain, pack.slug, language)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        asked.remove(pack.id)
                        ShopPackContents.DownloadRequired
                    }
                    contents.update { it + (pack.id to read) }
                }
            }
    }

    private suspend fun reread() {
        try {
            repository.refresh(slug)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            loadFailed.value = true
        }
    }

    companion object {
        const val ARG_SLUG = "slug"
        const val ARG_SHOP = "shop"

        private fun PackDomain.appearance(): AppearancePackDomain? =
            AppearancePackDomain.entries.firstOrNull { it.wire == wire }
    }
}
