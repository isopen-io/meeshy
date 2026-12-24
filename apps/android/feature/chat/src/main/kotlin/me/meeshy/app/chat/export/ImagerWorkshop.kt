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
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import me.meeshy.app.chat.LinkPreviewStore
import me.meeshy.app.chat.MadeMediaShareSheetHost
import me.meeshy.feature.chat.R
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
internal fun ImagerWorkshop(source: CardSource, viewer: CardViewer, conversationTitle: String?, previews: LinkPreviewStore, tools: CardExportTools, onDismiss: () -> Unit) {
    val state = rememberCardExportState(source, viewer, conversationTitle)
    // Le contenu VIVANT fait foi : supprimé ou protégé pendant que l'atelier est ouvert, il ne s'image plus.
    val subject = state.subject
    if (subject == null || !source.stillAllowed(System.currentTimeMillis())) {
        LaunchedEffect(Unit) { onDismiss() }
        return
    }
    state.anonymousLabel = stringResource(R.string.export_card_anonymous)
    val card = state.cardOf(subject)
    val context = LocalContext.current
    state.forwardedLine = { who, on -> context.getString(R.string.export_card_forwarded_by, who, on) }
    val files = remember(state) { CardMediaFiles(context) }
    CardExportEffects(state, subject, card, previews, tools, files, source.sealed)
    val preview = rememberCardPreviewPlayer(state)
    // Le passage qui joue est celui de la carte montrée : un réglage qui la change le tait.
    LaunchedEffect(state.previewKey) { preview.stop() }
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
            CardExportTray(state, card, remember(state.thumbContext(state.neutralModel), subject) { state.modelThumbSource(thumbnails, subject) }, preview)
            ImagerOutputBar(state, card, permissions, announcer, onStart = preview::stop, job = {
                state.motionJob { media, window -> tools.passage(media.file, window, checkNotNull(media.seconds), files.directory) }
            }, onDismiss = onDismiss)
        }
        PermissionFlowHost(permissions)
        ExportAnnouncerHost(sheetAnnouncer)
    }
    if (state.galleryOpen) Gallery(state, subject, thumbnails)
    state.sending?.let { made ->
        MadeMediaShareSheetHost(made, onClose = { hasLeft ->
            state.sending = null
            if (hasLeft) {
                state.recordUse()
                onDismiss()
            }
        })
    }
}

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

/** La carte sous les cadrages du moment et à l'instant joué, repeinte de sa mise en page déjà calculée. */
private fun DrawScope.paintLive(state: CardExportState) {
    val frame = state.motion.frame
    if (!state.livesFraming && frame == null) return
    val scene = state.rendered?.scene ?: return
    val layout = scene.layout.reframed(state.choices.framings)
    val scale = (size.width / layout.width).toFloat()
    val pictures = state.painted + frame?.pictures.orEmpty()
    drawIntoCanvas { canvas ->
        val native = canvas.nativeCanvas
        native.save()
        native.scale(scale, scale)
        CardRenderer.paint(
            native, layout, scene.input, scene.fonts, pictures, offset = null,
            moment = frame?.moment.takeIf { scene.input.clip != null }, playing = frame?.playing.orEmpty(),
        )
        native.restore()
    }
}
