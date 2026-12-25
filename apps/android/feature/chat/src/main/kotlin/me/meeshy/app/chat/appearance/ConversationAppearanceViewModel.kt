package me.meeshy.app.chat.appearance

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.appearance.AppearanceCatalogLoader
import me.meeshy.sdk.appearance.WallpaperPackRepository
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.mediahub.ConversationBackgroundPhotos
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.appearance.AppearanceDesignPack
import me.meeshy.sdk.model.appearance.AppearancePackDomain
import me.meeshy.sdk.model.appearance.ConversationAppearance
import me.meeshy.sdk.model.appearance.ConversationBackground
import me.meeshy.sdk.model.appearance.ConversationBackgroundResolution
import me.meeshy.sdk.model.appearance.SharedConversationBackground
import me.meeshy.sdk.model.appearance.WallpaperPackOptions
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.RequestCredential
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.packs.PackShopRepository

@Immutable
data class ConversationAppearanceUiState(
    val appearance: ConversationAppearance = ConversationAppearance.DEFAULT,
    val catalog: AppearanceCatalog? = null,
    val packs: List<AppearanceDesignPack> = emptyList(),
    val saveFailed: Boolean = false,
    /** Le type de la conversation (`direct`, `group`…), qui choisit son fond signature (#24350) ; `null` tant qu'elle n'est pas lue. */
    val conversationType: String? = null,
    /** Le fond posé pour TOUS (#26356) : ce qui se peint tant que je n'ai rien choisi. */
    val shared: ConversationBackground? = null,
) {
    /** « Signature » veut dire « rien de choisi » ; par-dessus un fond commun, c'est le modèle du type, choisi pour moi. */
    val signatureChoice: ConversationBackground
        get() = shared?.let { catalog?.explicitSignature(conversationType) } ?: ConversationBackground.Signature
}

/**
 * Le choix du fond et de l'accent d'une conversation (miroir de `ConversationAppearanceViewModel` iOS, #10631). La
 * ligne Room des préférences est la SOURCE UNIQUE : chaque choix s'y écrit aussitôt (le fil ouvert se repeint, la
 * liste aussi), le snapshot part par l'outbox des préférences — hors ligne compris —, l'écho d'un autre appareil
 * (`user:preferences-updated`) arrive par la même ligne. Le serveur reste l'autorité (possession, pièce de la conversation).
 */
@HiltViewModel
class ConversationAppearanceViewModel @Inject constructor(
    private val conversations: ConversationRepository,
    private val loader: AppearanceCatalogLoader,
    private val packRepository: WallpaperPackRepository,
    private val shop: PackShopRepository,
    private val photos: ConversationBackgroundPhotos,
    private val tokenStore: TokenStore,
    config: MeeshyConfig,
) : ViewModel() {

    private val apiBaseUrl: String = config.apiBaseUrl

    private val _state = MutableStateFlow(ConversationAppearanceUiState(catalog = loader.current))
    val state: StateFlow<ConversationAppearanceUiState> = _state.asStateFlow()

    private var conversationId: String? = null
    private var observing: Job? = null
    private val borrowed = mutableSetOf<String>()

    /** Ouvre sur une conversation ; sans effet si elle est déjà suivie. */
    fun start(id: String) {
        if (conversationId == id) return
        conversationId = id
        observing?.cancel()
        observing = viewModelScope.launch {
            val catalog = runCatching { loader.catalog() }.getOrNull()
            _state.update { it.copy(catalog = catalog, packs = packsFor(catalog, packRepository.cached)) }
            conversations.conversationStream(id).collect { conversation ->
                val raw = conversation?.resolvedPreferences?.appearance
                val appearance = ConversationAppearance.read(raw) { key -> catalog?.gamut?.contains(key) ?: true }
                val shared = SharedConversationBackground.read(conversation?.sharedBackground)
                _state.update { it.copy(appearance = appearance, shared = shared, conversationType = conversation?.type ?: it.conversationType) }
                borrowSharedPack()
            }
        }
        viewModelScope.launch { refreshPacks() }
        // « Plus dans la boutique » installe puis revient (ou un autre appareil installe) : le sélecteur relit les packs.
        viewModelScope.launch {
            shop.installations.collect { event ->
                if (event.appearanceDomain == AppearancePackDomain.WALLPAPER) refreshPacks()
            }
        }
    }

    /**
     * Relit les packs installés ; ceux qui ne sont pas embarqués ont alors chargé leur contrat servi (#16265) et le
     * catalogue complété les peint — dans le sélecteur ET au fond du fil, qui lit le même catalogue.
     */
    private suspend fun refreshPacks() {
        val installed = packRepository.refresh()
        _state.update {
            val catalog = loader.current ?: it.catalog
            it.copy(catalog = catalog, packs = packsFor(catalog, installed ?: packRepository.cached))
        }
    }

    /** Le fond de tous peut venir d'un pack que je n'ai pas (#26356) : son contrat se demande une fois, puis le fil le peint. */
    private fun borrowSharedPack() {
        val ui = _state.value
        val pack = ui.catalog?.let { ConversationBackgroundResolution.packToLend(ui.appearance, ui.shared, it) } ?: return
        if (!borrowed.add(pack)) return
        viewModelScope.launch {
            packRepository.lend(pack)
            _state.update { it.copy(catalog = loader.current ?: it.catalog) }
        }
    }

    fun selectSignature() = commit { appearance ->
        (_state.value.signatureChoice as? ConversationBackground.Design)?.let { appearance.withDesign(it.pack, it.design) }
            ?: appearance.withSignature()
    }

    fun selectDesign(pack: String, design: String) = commit { it.withDesign(pack, design) }

    fun selectSolid(color: String) = commit { it.withSolid(color) }

    /** La photo choisie se mémorise (vignette + plein format) : le fond se repeint même hors de la fenêtre chargée du fil. */
    fun selectPhoto(attachmentId: String, source: BackgroundPhotoSource) {
        photos.remember(attachmentId, source)
        commit { it.withPhoto(attachmentId) }
    }

    fun setPhotoVeil(veil: Double) = commit { it.withPhotoVeil(veil) }

    fun setPhotoBlur(blur: Int) = commit { it.withPhotoBlur(blur) }

    /** `null` = l'accent calculé de la conversation (Automatique). */
    fun setAccent(key: String?) = commit { it.withAccent(key) }

    fun reset() = commit { ConversationAppearance.DEFAULT }

    fun photoSource(attachmentId: String): BackgroundPhotoSource =
        photos.resolve(conversationId.orEmpty(), attachmentId, apiBaseUrl)

    /**
     * L'en-tête d'identité pour une [BackgroundPhotoSource.authenticated] — la route par identifiant de la passerelle
     * refuse un chargement anonyme. Jamais posé sur une autre adresse.
     */
    fun photoHeaders(source: BackgroundPhotoSource): Map<String, String> =
        if (!source.authenticated) emptyMap()
        else RequestCredential.of(tokenStore)?.let { mapOf(it.header to it.value) }.orEmpty()

    private fun commit(change: (ConversationAppearance) -> ConversationAppearance) {
        val id = conversationId ?: return
        val current = _state.value.appearance
        val next = change(current)
        if (next == current) return
        _state.update { it.copy(appearance = next, saveFailed = false) }
        viewModelScope.launch {
            val written = conversations.setAppearanceOptimistic(id, next)
            if (!written) _state.update { if (it.appearance == next) it.copy(appearance = current, saveFailed = true) else it }
        }
    }

    private fun packsFor(catalog: AppearanceCatalog?, installed: List<me.meeshy.sdk.model.appearance.InstalledPackSummary>?) =
        catalog?.let { WallpaperPackOptions.packs(installed, it) }.orEmpty()
}
