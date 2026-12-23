package me.meeshy.app.chat.export

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import me.meeshy.app.chat.LinkPreviewStore
import me.meeshy.feature.chat.R
import me.meeshy.sdk.link.LinkMetadata
import me.meeshy.sdk.link.LinkPreviewOutcome
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.ui.component.export.ExportAnnouncer
import me.meeshy.ui.component.export.ExportAnnouncerHost
import me.meeshy.ui.component.export.rememberExportAnnouncer
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.component.permission.rememberPermissionFlow
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * « IMAGER » — L'ATELIER UNIQUE (#25967, `docs/product/imager-vue-finale.md`). Il ne crée aucun contenu : il choisit comment
 * MONTRER ce qui existe, et la carte qu'on voit est celle qui part. Toucher une partie de l'aperçu ouvre la facette qui la
 * règle ; un seul réglage est à l'écran. La peinture tourne hors du thread principal, et rien n'est envoyé au serveur.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CardExportSheet(source: CardSource, viewer: CardViewer, conversationTitle: String?, previews: LinkPreviewStore, onDismiss: () -> Unit) {
    val state = rememberCardExportState(source, viewer, conversationTitle)
    // Le contenu VIVANT fait foi : supprimé ou protégé pendant que l'atelier est ouvert, il ne s'image plus.
    val subject = state.subject
    if (subject == null || !source.stillAllowed(System.currentTimeMillis())) {
        LaunchedEffect(Unit) { onDismiss() }
        return
    }
    state.anonymousLabel = stringResource(R.string.export_card_anonymous)
    CardExportEffects(state, subject, previews)
    val card = state.cardOf(subject)
    val thumbnails = remember { CardThumbnailStore() }
    DisposableEffect(thumbnails) { onDispose { thumbnails.clear() } }
    val permissions = rememberPermissionFlow()
    // La fin d'un export s'annonce APRÈS la feuille, par l'annonceur de l'application (#14557) ; le reste, dans la feuille.
    val announcer = rememberExportAnnouncer()
    val sheetAnnouncer = remember { ExportAnnouncer() }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
    ) {
        Column(
            Modifier.fillMaxHeight().navigationBarsPadding().padding(horizontal = MeeshySpacing.md),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            ImagerBar(state, sheetAnnouncer, onDismiss)
            Stage(state, card, Modifier.weight(1f))
            ImagerNotice(state)
            CardExportTray(state, card, remember(state.thumbContext(state.neutralModel), subject) { state.modelThumbSource(thumbnails, subject) })
            ImagerOutputBar(state, permissions, announcer, onDismiss)
        }
        PermissionFlowHost(permissions)
        ExportAnnouncerHost(sheetAnnouncer)
    }
    if (state.galleryOpen) Gallery(state, subject, thumbnails)
}

@Composable
private fun CardExportEffects(state: CardExportState, subject: CardSubject, previews: LinkPreviewStore) {
    val context = LocalContext.current
    LaunchedEffect(state.renderKey, state.seeded) { state.renderPreview() }
    LaunchedEffect(state, subject.pictured) {
        state.loadPictures(
            subject.pictured,
            inMemory = { CardPictureLoader.inMemory(context, it) },
            each = { media, onPicture -> CardPictureLoader.each(context, media, onPicture) },
        )
    }
    val url = state.link?.url
    LaunchedEffect(state, url) {
        state.forgetLink()
        if (url == null) return@LaunchedEffect
        (previews.outcomeFor(url) as? LinkPreviewOutcome.Resolved)?.let { held -> state.answerLink(previewOf(held.metadata, image = null), picture = null, settled = false) }
        snapshotFlow { state.rendered != null || state.failed }.first { it }
        previews.request(url)
        val metadata = (previews.cache.map { previews.outcomeFor(url) }.first { it != LinkPreviewOutcome.Pending } as? LinkPreviewOutcome.Resolved)?.metadata
        if (metadata == null) {
            state.answerLink(null, null)
            return@LaunchedEffect
        }
        val image = metadata.renderableImageUrl?.let { CardMedia(CardWebLink.MEDIA_ID, CardMediaKind.IMAGE, it) }
        if (image != null) state.answerLink(previewOf(metadata, image = null), picture = null, settled = false)
        val picture = image?.let { CardPictureLoader.one(context, it) }
        state.answerLink(previewOf(metadata, image.takeIf { picture != null }), picture)
    }
}

private fun previewOf(metadata: LinkMetadata, image: CardMedia?) = CardLinkPreview(metadata.title, metadata.description, image)

@Composable
private fun Gallery(state: CardExportState, subject: CardSubject, thumbnails: CardThumbnailStore) {
    val context = state.thumbContext(state.format.copy(template = CardTemplates.defaultId))
    CardExportGallery(
        usage = state.usage,
        selected = state.format.template,
        source = remember(context, subject) { state.thumbSource(thumbnails, subject) },
        onPick = { id ->
            state.format = state.format.dressed(id)
            state.galleryOpen = false
        },
        onClose = { state.galleryOpen = false },
    )
}

@Composable
private fun Stage(state: CardExportState, card: ImagerCard, modifier: Modifier) {
    val haptics = rememberMeeshyHaptics()
    val image = state.rendered
    val framing = if (state.facetShown(state.factsOf(card)) != ImagerFacet.FRAMING) null else StageFraming(
        frames = remember(image) { image?.scene?.layout?.pictureFrames().orEmpty() },
        framable = card.framable,
        selected = state.framedId(card),
        framingOf = state.choices::framingOf,
        onSelect = state::aim,
        onMove = { id, dx, dy, factor ->
            state.touched = true
            state.reframe(id) { current, pixels, frame -> CardFramingRule.followed(current, dx, dy, factor, pixels, frame) }
        },
        onAction = { id, action ->
            state.aim(id)
            if (state.reframe(id) { current, pixels, frame -> CardFramingRule.acted(action, current, pixels, frame) }) haptics.light()
        },
        onEdge = { haptics.light() },
    )
    CardExportStage(
        image = image, failed = state.failed, hint = !state.touched && state.ready, focus = state.focus,
        onPick = { part ->
            haptics.light()
            state.pick(part, card)
        },
        modifier = modifier,
        layoutKey = state.renderedLayoutKey,
        framing = framing,
        live = { paintLive(state) },
    )
}

/** La carte sous les cadrages du moment, repeinte de sa mise en page déjà calculée : le visuel suit le doigt. */
private fun DrawScope.paintLive(state: CardExportState) {
    if (!state.livesFraming) return
    val scene = state.rendered?.scene ?: return
    val layout = scene.layout.reframed(state.choices.framings)
    val scale = (size.width / layout.width).toFloat()
    val pictures = state.painted
    drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        native.save()
        native.scale(scale, scale)
        CardRenderer.paint(native, layout, scene.input, scene.fonts, pictures, offset = null)
        native.restore()
    }
}
