package me.meeshy.app.chat.export

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import me.meeshy.app.chat.LinkPreviewStore
import me.meeshy.app.chat.linkExposure
import me.meeshy.app.chat.rememberLinkPreviewStore
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.card.PostCommentCardSubject
import me.meeshy.sdk.model.link.MessageLinkExposure
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.export.ImagerPresenceEffect

/** Les aperçus de liens déjà lus par le fil : l'atelier s'en sert avant le réseau. `null` hors d'une conversation. */
internal val LocalLinkPreviews: ProvidableCompositionLocal<LinkPreviewStore?> = staticCompositionLocalOf { null }

/** Imager un message de la conversation. */
@Composable
internal fun CardExportSheet(
    bubble: BubbleContent,
    conversationTitle: String?,
    encrypted: Boolean,
    onDismiss: () -> Unit,
    viewModel: CardExportViewModel = hiltViewModel(),
) {
    val viewer = viewModel.viewer
    val source = remember(bubble, encrypted) { BubbleCardSource(bubble, viewer, System.currentTimeMillis(), encrypted) }
    ImagerDoor(source, conversationTitle, onDismiss, viewModel)
}

/**
 * Imager un COMMENTAIRE (#13922) : la carte que `PostCommentCardComposition` a composée. Comme sur iOS, elle ne porte aucun
 * titre de conversation.
 */
@Composable
fun CommentCardExportSheet(
    key: String,
    card: PostCommentCardSubject,
    onDismiss: () -> Unit,
    viewModel: CardExportViewModel = hiltViewModel(),
) {
    val mediaBaseUrl = LocalMediaBaseUrl.current
    val source = remember(key, card, mediaBaseUrl) { ComposedCardSource(key, CardSubjects.of(card, mediaBaseUrl), sealed = false) }
    ImagerDoor(source, conversationTitle = null, onDismiss = onDismiss, viewModel = viewModel)
}

/** Imager une publication, un réel ou une story ; une œuvre composée arrive quand son rendu ([render]) est prêt (#16393). */
@Composable
fun SceneCardExportSheet(
    key: String,
    card: PostCommentCardSubject,
    render: SceneCardRender?,
    onDismiss: () -> Unit,
    viewModel: CardExportViewModel = hiltViewModel(),
) {
    val mediaBaseUrl = LocalMediaBaseUrl.current
    val current = rememberUpdatedState(render)
    val source = remember(key, card, mediaBaseUrl) { RenderingCardSource(key, CardSubjects.of(card, mediaBaseUrl), current) }
    ImagerDoor(source, conversationTitle = null, onDismiss = onDismiss, viewModel = viewModel)
}

/** Imager la discussion (#14331) chargée jusqu'au message choisi. Rien à peindre : l'atelier se ferme. */
@Composable
internal fun DiscussionCardExportSheet(
    messages: List<BubbleContent>,
    endingAt: String,
    conversationTitle: String?,
    encrypted: Boolean,
    onDismiss: () -> Unit,
    viewModel: CardExportViewModel = hiltViewModel(),
) {
    val defaultTitle = stringResource(R.string.export_discussion_title)
    val viewer = viewModel.viewer
    val source = remember(endingAt, encrypted) {
        val window = CardDiscussion.window(messages, endingAt, System.currentTimeMillis())
        CardDiscussion.subject(window, viewer, conversationTitle, defaultTitle)?.let {
            ComposedCardSource("discussion:$endingAt", it, sealed = encrypted || window.any { bubble -> bubble.linkExposure() != MessageLinkExposure.OPEN })
        }
    }
    if (source == null) {
        LaunchedEffect(Unit) { onDismiss() }
        return
    }
    ImagerDoor(source, conversationTitle, onDismiss, viewModel)
}

/**
 * **LA SEULE PORTE DE L'ATELIER** (#25967) — tout « Imager » de l'application passe ici : ce qui joue se tait avant que la
 * feuille paraisse, et un contenu qui n'a plus le droit de partir (supprimé, éphémère, protégé) la referme sans rien peindre
 * ni demander.
 */
@Composable
private fun ImagerDoor(source: CardSource, conversationTitle: String?, onDismiss: () -> Unit, viewModel: CardExportViewModel) {
    if (source.subject(null) == null || !source.stillAllowed(System.currentTimeMillis())) {
        LaunchedEffect(Unit) { onDismiss() }
        return
    }
    ImagerPresenceEffect()
    DisposableEffect(source.key) {
        viewModel.silencePlayback()
        onDispose {}
    }
    val scope = rememberCoroutineScope()
    val previews = LocalLinkPreviews.current ?: rememberLinkPreviewStore(scope)
    ImagerWorkshop(source, viewModel.viewer, conversationTitle, previews, viewModel.tools, onDismiss)
}
