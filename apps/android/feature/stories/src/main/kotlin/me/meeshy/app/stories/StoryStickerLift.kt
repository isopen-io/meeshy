package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch

/** « Faire un sticker » d'une image posée : [busy] pendant le détourage, qui prend une à plusieurs secondes sur l'appareil. */
internal class StickerLift(val busy: Boolean, val run: () -> Unit)

/**
 * « Faire un sticker » d'une IMAGE posée (#13847, entrée du « Modifier », #13973) : son sujet est détouré sur l'appareil,
 * gardé dans Mes stickers et posé sur la scène. `null` quand le détourage n'est pas servi ici, et pour tout ce qui n'est pas
 * une image arrivée (vidéo, envoi en attente) — loi 4 : une porte sans effet n'existe pas.
 */
@Composable
internal fun rememberStickerLift(state: StoryComposerUiState, mediaId: String?, viewModel: StoryComposerViewModel): StickerLift? {
    val file = mediaId?.let(state.deck.selectedSlide::mediaFileOf)
    val image = state.attachments.firstOrNull { it.id == file && it.mimeType.startsWith("image/") } ?: return null
    val lift = LocalStickerLift.current.lift(image.url, viewModel) ?: return null
    val lifts = viewModel.stickerLifts
    return StickerLift(busy = lifts.isRunning(image.url)) { viewModel.viewModelScope.launch { lifts.run(image.url, lift) } }
}

/**
 * Les images en cours de détourage (#26814). Tenues par le composeur et non par le rail : désélectionner l'image n'éteint
 * pas son anneau, et un second toucher ne détoure pas deux fois la même.
 */
internal class ComposerStickerLifts {
    private var running by mutableStateOf(emptySet<String>())

    fun isRunning(url: String): Boolean = url in running

    suspend fun run(url: String, lift: suspend () -> Unit) {
        if (url in running) return
        running = running + url
        try {
            lift()
        } finally {
            running = running - url
        }
    }
}

/** Qui détoure : l'appareil par défaut ; un témoin le remplace sans monter le graphe d'injection. */
internal class StickerLiftSource(val lift: @Composable (url: String, viewModel: StoryComposerViewModel) -> (suspend () -> Unit)?)

internal val LocalStickerLift = staticCompositionLocalOf { StickerLiftSource { url, viewModel -> rememberDeviceStickerLift(url, viewModel) } }

@Composable
private fun rememberDeviceStickerLift(url: String, viewModel: StoryComposerViewModel): (suspend () -> Unit)? {
    val kit = rememberStoryStickerKit()
    val served by produceState(false, kit) { value = kit.images.isLiftServed() }
    val context = LocalContext.current
    if (!served) return null
    return {
        val outcome = kit.images.liftIntoLibrary(ComposerMediaAddress.of(url, viewModel.mediaBaseUrl))
        context.sayLift(outcome)
        if (outcome is StickerLiftOutcome.Saved) kit.images.libraryPose(outcome.item.id)?.let(viewModel::onAddImageSticker)
    }
}
