package me.meeshy.app.chat.export

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.flow.first
import me.meeshy.app.chat.LinkPreviewStore
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.contentcard.LocalContentLinkCards

/** Ce que l'atelier fait de lui-même : peindre, charger les images, lire l'adresse, ramener ce qui joue. */
@Composable
internal fun CardExportEffects(state: CardExportState, subject: CardSubject, card: ImagerCard, previews: LinkPreviewStore, tools: CardExportTools, files: CardMediaFiles, sealed: Boolean) {
    val context = LocalContext.current
    LaunchedEffect(state.renderKey, state.seeded) { state.renderPreview() }
    LaunchedEffect(state, subject.pictured) {
        state.loadPictures(
            subject.pictured,
            inMemory = { CardPictureLoader.inMemory(context, it) },
            each = { media, onPicture -> CardPictureLoader.each(context, media, onPicture) },
        )
    }
    val kinds = CardKind.entries.associateWith { CardLabels.kind(it) }
    state.kindLabel = kinds::getValue
    LinkEffect(state, previews, kinds, mayAskSite(tools.prefersLinkPreviews, sealed))
    MediaEffect(state, subject, card, tools, files)
}

@Composable
private fun LinkEffect(state: CardExportState, previews: LinkPreviewStore, kinds: Map<CardKind, String>, asksSite: Boolean) {
    val context = LocalContext.current
    val cards = LocalContentLinkCards.current
    val mediaBaseUrl = LocalMediaBaseUrl.current
    val labels = rememberUpdatedState(kinds)
    val url = state.link?.url
    LaunchedEffect(state, url, asksSite) {
        state.forgetLink()
        if (url == null) return@LaunchedEffect
        val source = CardLinkSource(context, previews, cards, { labels.value.getValue(it) }, mediaBaseUrl, asksSite)
        source.held(url)?.let { state.answerLink(CardLinkAnswer(it, null, null, settled = false)) }
        snapshotFlow { state.rendered != null || state.failed }.first { it }
        source.read(url, state::answerLink)
    }
}

/** Un son se lit dès l'ouverture, pour son onde ; une vidéo, seulement quand une sortie animée la demande. */
@Composable
private fun MediaEffect(state: CardExportState, subject: CardSubject, card: ImagerCard, tools: CardExportTools, files: CardMediaFiles) {
    DisposableEffect(files) { onDispose { files.clear() } }
    val soundUrl = subject.sound?.url
    LaunchedEffect(state, soundUrl) {
        if (soundUrl == null) return@LaunchedEffect
        snapshotFlow { state.rendered != null || state.failed }.first { it }
        state.bring(files, soundUrl, isVideo = false)?.let { state.motion.hear(soundUrl, tools.levels(it.file)) }
    }
    val needed = state.movingOf(card).needed
    LaunchedEffect(state, needed.map { it.url }) { needed.forEach { state.bring(files, it.url, it.isVideo) } }
}

private suspend fun CardExportState.bring(files: CardMediaFiles, url: String, isVideo: Boolean): CardLocalMedia? {
    motion.files[url]?.let { return it }
    val local = files.file(url, isVideo)?.let { CardLocalMedia(it, files.seconds(it)) }
    motion.hold(url, local)
    return local
}
