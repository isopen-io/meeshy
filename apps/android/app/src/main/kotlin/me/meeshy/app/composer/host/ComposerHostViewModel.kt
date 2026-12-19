package me.meeshy.app.composer.host

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.app.composer.inbound.ComposerSeedStore
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.MosaicLayoutMode
import me.meeshy.sdk.model.composer.ComposerOrigin
import me.meeshy.sdk.model.composer.postsItsOwnMatter
import me.meeshy.app.stories.StoryComposerFacts
import me.meeshy.sdk.model.composer.ComposerFormat
import me.meeshy.sdk.model.composer.ComposerHostState
import me.meeshy.sdk.model.composer.ComposerIntent
import me.meeshy.sdk.model.composer.ComposerOpening
import me.meeshy.sdk.model.composer.ComposerPortal
import me.meeshy.sdk.model.composer.ComposerPortalSlot
import me.meeshy.sdk.model.composer.ComposerProfile
import me.meeshy.sdk.model.composer.ComposerTextSelection
import me.meeshy.sdk.model.composer.sceneOpening
import javax.inject.Inject

/**
 * Le document de l'hôte unique : UN état (loi pure [ComposerHostState]) que la scène (story, post, réel) ou l'humeur
 * alimente de ce qu'elle sait (texte, médias, scène, nombre de scènes) et dont elle lit le format qui gouverne. Aucune règle ici : ce
 * ViewModel relaie, la loi décide.
 */
@HiltViewModel
class ComposerHostViewModel @Inject constructor(
    private val saved: SavedStateHandle,
    private val seeds: ComposerSeedStore,
) : ViewModel() {
    val door: ComposerHostRoute.Door = ComposerHostRoute.door(
        wire = saved.get<String>(ComposerHostRoute.ORIGIN_ARG),
        id = saved.get<String>(ComposerHostRoute.ID_ARG),
        sub = saved.get<String>(ComposerHostRoute.SUB_ARG),
        seed = saved.get<String>(ComposerHostRoute.SEED_ARG),
        community = saved.get<String>(ComposerHostRoute.COMMUNITY_ARG),
    )

    private val _state = MutableStateFlow(ComposerHostState.open(ComposerIntent(door.origin, opening = door.origin.sceneOpening)))
    val state: StateFlow<ComposerHostState> = _state.asStateFlow()

    /** La porte pose elle-même la matière : le brouillon enregistré ne se restaure pas par-dessus (iOS `seededByDoor`). */
    val seededByDoor: Boolean = door.origin.postsItsOwnMatter

    /** Ce que la porte promet que la scène vide ouvrira d'un geste : le viseur photo et vidéo, ou vidéo seulement (#13849). */
    val opening: ComposerOpening get() = ComposerProfile.of(door.origin).opensWith

    /**
     * La porte a promis qu'on écrirait d'emblée sur une surface sans scène ([ComposerProfile.raisesKeyboardOnOpen]) : dû
     * jusqu'à ce que le champ ait pris le clavier, UNE fois — ni une bascule de format, ni une rotation, ni la restauration
     * après la mort du processus ne le rejouent (la dette payée vit dans le [SavedStateHandle]). Une scène s'ouvre au repos,
     * comme la story (#16203).
     */
    val keyboardOwed: StateFlow<Boolean> =
        saved.getStateFlow(KEYBOARD_OWED_KEY, ComposerProfile.of(door.origin).raisesKeyboardOnOpen)

    fun onKeyboardRaised() {
        saved[KEYBOARD_OWED_KEY] = false
    }

    /**
     * Le curseur et la sélection du texte du document, là où l'auteur les a laissés : la bascule démonte une surface et en
     * monte une autre, qui les reprend au montage (iOS : le document garde son état d'édition). Ce n'est PAS de l'état
     * observé — chaque déplacement du curseur réveillerait tout l'hôte pendant la frappe — mais une valeur lue au montage.
     */
    var selection: ComposerTextSelection = ComposerTextSelection.AT_END
        private set

    fun onSelection(value: ComposerTextSelection) {
        selection = value
    }

    private val _seed = MutableStateFlow<SeedState>(if (door.origin === ComposerOrigin.Share) SeedState.Loading else SeedState.None)

    /** La matière reçue de l'extérieur, reprise UNE fois du relais ([ComposerSeedStore.take]) et rendue à la scène qui la monte. */
    val seed: StateFlow<SeedState> = _seed.asStateFlow()

    init {
        if (door.origin === ComposerOrigin.Share) {
            viewModelScope.launch {
                val items = withContext(Dispatchers.IO) { seeds.take(door.seedToken) }
                _seed.value = if (items.isEmpty()) SeedState.Lost else SeedState.Ready(items)
            }
        }
    }

    /** La scène a pris la matière : elle ne lui est jamais remise deux fois (changement de format, rotation). */
    fun onSeedApplied() {
        _seed.update { if (it is SeedState.Ready) SeedState.None else it }
    }

    private val _portal = MutableStateFlow(ComposerPortalSlot())

    /** La feuille modale ouverte : une seule à la fois, ouvrir la suivante ferme la précédente ([ComposerPortalSlot]). */
    val portal: StateFlow<ComposerPortalSlot> = _portal.asStateFlow()

    fun present(portal: ComposerPortal) = _portal.update { it.present(portal) }

    fun dismiss(portal: ComposerPortal) = _portal.update { it.dismiss(portal) }

    fun choose(format: ComposerFormat) = _state.update { it.choose(format) }

    /** Coche ou décoche un format au chevron de « Publier » (#13919) : jamais zéro, la scène suit le premier coché. */
    fun toggle(format: ComposerFormat) = _state.update { it.toggle(format) }

    /** Les formats d'un brouillon rouvert, ou ceux qu'un échec partiel laisse à republier. */
    fun restore(formats: List<ComposerFormat>) = _state.update { it.restore(formats) }

    fun chooseLayout(mode: MosaicLayoutMode) = _state.update { it.chooseLayout(mode) }

    fun onSceneFacts(facts: StoryComposerFacts) = _state.update {
        it.withText(facts.text).withMedia(facts.media).withScene(facts.hasScene).withSceneCount(facts.sceneCount)
    }

    fun onMoodFacts(text: String, emoji: String?) = _state.update { it.withText(text).withMoodEmoji(emoji) }

    private companion object {
        const val KEYBOARD_OWED_KEY = "composer.keyboardOwed"
    }
}

/** Où en est la matière que la porte pose : à venir, prête, rien (pas de graine ou déjà prise), ou perdue (périmée, déjà reprise : rien à composer). */
sealed interface SeedState {
    data object Loading : SeedState
    data object None : SeedState
    data object Lost : SeedState
    data class Ready(val items: List<MediaUploadItem>) : SeedState
}
