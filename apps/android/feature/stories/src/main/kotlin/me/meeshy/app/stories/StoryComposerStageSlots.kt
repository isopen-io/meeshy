package me.meeshy.app.stories

import me.meeshy.sdk.model.composer.ComposerSelectionAction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import me.meeshy.sdk.model.composer.ComposerFormat
import me.meeshy.sdk.model.composer.ComposerLimitNotice
import me.meeshy.sdk.model.composer.ComposerObjectKind
import me.meeshy.ui.component.media.rememberComposerPicture
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.component.retouch.LocalComposerLookAuthor
import me.meeshy.ui.component.retouch.rememberComposerLookAuthor
import me.meeshy.ui.component.retouch.rememberStoryMediaLookModel
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.composer.scene.ComposerBackdropFraming
import me.meeshy.sdk.model.composer.scene.StoryFitMode
import me.meeshy.sdk.model.scene.BackgroundLongPressOutcome
import me.meeshy.sdk.model.scene.CanvasViewportZoomPolicy
import me.meeshy.ui.haptics.MeeshyHaptics
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * The scene of the story composer: the canvas. Touched or held, a background media is selected and lays its « Fond » level
 * in the rail (#13973) — no menu floats over the scene. Blank and at rest
 * ([captureOffered]), the scene arms [capture]'s viewfinder on a touch, and films on a hold (#13849); armed, the viewfinder
 * covers the scene alone.
 */
@Composable
internal fun StoryComposerScene(
    state: StoryComposerUiState,
    viewModel: StoryComposerViewModel,
    comparison: LookComparison,
    modifier: Modifier = Modifier,
    capture: StorySceneCapture? = null,
    captureOffered: Boolean = false,
    zoom: ComposerViewportZoom? = null,
) {
    val armsCapture = capture?.takeIf { captureOffered }
    val accentHex = viewModel.observedAuthorAccentHex()
    val haptics = rememberMeeshyHaptics()
    val rootPose = rememberRehearsalPose(viewModel.rehearsals.runs)
    CompositionLocalProvider(LocalComposerLookAuthor provides rememberComposerLookAuthor(viewModel.lookPerson)) {
    Box(modifier.followsSceneHold(capture)) {
            StoryCanvasSurface(
                rootPose = rootPose,
                transform = state.selectedSlideTransform,
                backgroundModel = rememberStoryMediaLookModel(rememberComposerPicture(state.selectedSlideBackdropModel(viewModel.mediaBaseUrl)), state.backgroundMediaLook(comparison.mediaId)),
                sceneBrush = remember(state.selectedSlideBackground, accentHex) {
                    StorySceneFill.resolve(state.selectedSlideBackground, accentHex).brush()
                },
                look = state.selectedSlideLook(comparison.mediaId),
                textElements = state.selectedSlideTextElements,
                selectedElement = state.selectedTextElement,
                sceneMenu = state.sceneContextMenu,
                inlineEditEnabled = state.isEditingTextElement,
                stickers = state.selectedSlideStickers,
                selectedStickerId = state.selectedStickerId,
                strokes = state.selectedSlideStrokes,
                isDrawingActive = state.isDrawingActive,
                drawColorHex = state.drawColorHex,
                drawWidthDesign = state.drawWidthDesign,
                drawTool = state.drawTool,
                drawSmoothing = state.drawSmoothing,
                onStrokeErased = { points -> if (viewModel.onEraseGesture(points)) haptics.light() },
                onStrokeCaptured = viewModel::onStrokeCaptured,
                onTransform = viewModel::onCanvasTransform,
                onElementTap = viewModel::onTapTextElement,
                onElementLongPress = viewModel::onOpenElementMenu,
                onSceneMenuAction = viewModel::onSceneMenuAction,
                onSceneMenuDismiss = viewModel::onDismissElementMenu,
                onElementDrag = viewModel::onTextElementMoved,
                onElementDragEnd = viewModel::onTextElementDragEnd,
                onElementTransform = viewModel::onTextElementTransform,
                onElementTextChange = viewModel::onTextChange,
                onInlineEditYield = viewModel::onInlineEditSuspended,
                onStickerTap = viewModel::onSelectSticker,
                onStickerLongPress = viewModel::onOpenStickerMenu,
                onStickerDrag = viewModel::onStickerMoved,
                onStickerDragEnd = viewModel::onStickerDragEnd,
                onStickerTransform = viewModel::onStickerTransform,
                placedMedia = remember(state.deck, state.attachments, state.pendingUploads, state.isOffline, state.resendingUploads, state.failedUploads, state.uploadProgress, comparison.mediaId) {
                    state.placedMediaFrames(viewModel.mediaBaseUrl, comparison.mediaId)
                },
                placedMediaGestures = remember(viewModel) {
                    PlacedMediaGestures(
                        viewModel::onMediaPlacementMoved,
                        viewModel::onMediaPlacementDragEnd,
                        viewModel::onMediaPlacementTransformed,
                        onTap = { id -> viewModel.onSceneReduce { s -> StoryComposerSelectionReducer.mediaSelected(s, id) } },
                    )
                },
                onBackgroundTap = armsCapture?.let { scene -> { scene.arm() } } ?: { viewModel.onSceneTap() },
                selectedMediaId = state.selectedMedia,
                snapFeedback = state.snapFeedback,
                modifier = Modifier.fillMaxSize(),
                fitMode = ComposerBackdropFraming.fitMode(state.deck.selectedSlide.frame.backgroundTransform()),
                backdrop = ComposerBackdropFraming.backdrop(state.deck.selectedSlide.frame.backgroundTransform()),
                backgroundRotationDeg = state.paintedBackgroundSetting.rotationDeg,
                backgroundCrop = state.paintedBackgroundSetting.crop,
                backgroundSourceAspect = state.backgroundSourceAspect,
                onBackgroundLongPress = when (BackgroundLongPressOutcome.resolve(true, null, state.selectedSlideBackdropMediaId)) {
                    is BackgroundLongPressOutcome.SelectBackground -> ({ viewModel.onSelectBackground() })
                    BackgroundLongPressOutcome.OpenViewfinder ->
                        armsCapture?.takeIf { scene -> scene.offer?.allowsVideo == true }?.let { scene -> { scene.arm(films = true) } }
                    BackgroundLongPressOutcome.Nothing -> null
                },
                onBackgroundDoubleTap = zoom?.let { z -> { onBackgroundDoubleTap(state, viewModel, z, haptics) } },
                viewportScale = zoom?.scale ?: 1f,
                onViewportScale = zoom?.let { z -> z::set },
                stack = remember(state.deck.selectedSlide) { StorySceneStack.order(state.deck.selectedSlide) },
                live = LocalComposerLive.current?.comparing(comparison.mediaId),
                canvasFormat = state.deck.selectedSlide.canvasFormat,
                pins = { ref, width, height -> ScenePin(state, viewModel, ref, width, height) },
                doubleTapOf = remember(state.deck.selectedSlide, viewModel, haptics) {
                    { ref -> viewModel.styleChange(state.deck.selectedSlide, ref)?.let { change -> { haptics.light(); change() } } }
                },
            )
            ComposerSceneAccessibility(state, viewModel)
            if (state.repositionedCount > 0) {
                ComposerRepositionedBanner(state.repositionedCount, Modifier.align(Alignment.TopCenter).padding(top = WAITING_BADGE_TOP))
            }
            state.selectedSlideBackdropPendingPhase?.let { phase ->
                IncomingWaitingBadge(
                    phase,
                    Modifier.align(Alignment.TopCenter).padding(top = WAITING_BADGE_TOP),
                    state.selectedSlideBackdropMediaId?.let(state::sendingFraction),
                )
            }
            zoom?.let { ViewportZoomResetButton(it, Modifier.align(Alignment.TopEnd).padding(top = 16.dp, end = 12.dp)) }
            capture?.takeIf { it.armed }?.let { scene -> scene.viewfinder(scene, Modifier.fillMaxSize()) }
    }
    }
}

/**
 * Le panneau du geste en cours, monté au bas de la scène (#13834) — un seul à la fois, résolu par [scenePanel] : les
 * réglages du pinceau, les sections de l'objet touché, l'outil ouvert, ce que le « ⋯ » a ouvert, ou le cadre et les effets
 * du fond. Au repos, rien : ni légende, ni compteur, ni trace du son, ni rangée des médias. Le texte qu'on écrit et la
 * légende ne passent pas par ici : c'est l'état de frappe, sa barre collée au clavier (#13835).
 */
@Composable
internal fun StoryComposerBottomPanel(
    panel: StoryScenePanel,
    state: StoryComposerUiState,
    viewModel: StoryComposerViewModel,
    comparison: LookComparison,
    toolPanel: @Composable () -> Unit,
    onCloseLocal: () -> Unit,
    zoom: ComposerViewportZoom? = null,
) {
    if (panel == StoryScenePanel.TOOL) {
        toolPanel()
        return
    }
    if (panel == StoryScenePanel.DRAWING) {
        ComposerDrawingPanel(state, viewModel, zoom)
        return
    }
    ScenePanelSurface {
        when (panel) {
            StoryScenePanel.DRAWING -> Unit
            StoryScenePanel.DURATION -> DurationPanel(state, viewModel, onCloseLocal)
            StoryScenePanel.SCENE_EFFECTS -> SceneEffectsDock(state, viewModel)
            StoryScenePanel.TOOL, StoryScenePanel.TEXT, StoryScenePanel.CAPTION -> Unit
        }
    }
}

/** Le fond lisible d'un panneau posé sur la scène, quelle que soit la couleur de la scène. */
@Composable
internal fun ScenePanelSurface(content: @Composable ColumnScope.() -> Unit) {
    Surface(
        color = MeeshyTheme.tokens.backgroundPrimary,
        shape = RoundedCornerShape(MeeshyRadius.lg),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().heightIn(max = PANEL_MAX_HEIGHT).verticalScroll(rememberScrollState()).padding(MeeshySpacing.smPlus),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            content = content,
        )
    }
}

/** La durée de la diapo, ouverte depuis « ⋯ » : un réglage court, refermé par OK. */
@Composable
private fun DurationPanel(state: StoryComposerUiState, viewModel: StoryComposerViewModel, onDone: () -> Unit) {
    DurationRow(seconds = state.selectedSlideDurationSeconds, onSecondsChange = viewModel::onSlideDurationChange)
    PanelDone(onDone)
}

/** La vibration d'une limite : une seule, au geste qui l'atteint ([ComposerLimitNotice.crossed]), jamais en deçà ni au-delà. */
@Composable
internal fun LimitReachedHaptic(used: Int, cap: Int) {
    val haptics = rememberMeeshyHaptics()
    var previous by remember { mutableIntStateOf(used) }
    LaunchedEffect(used) {
        if (ComposerLimitNotice.crossed(previous, used, cap)) haptics.warning()
        previous = used
    }
}

@Composable
private fun PanelDone(onDone: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        TextButton(onClick = onDone, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(stringResource(R.string.composer_scene_done))
        }
    }
}

/** Les médias de la diapo — fond, posé, retrait — et leur description (la Boucle vit dans Fond › Modifier, #13973) : dans le panneau Média, jamais au repos. */
@Composable
internal fun SlideMediaRows(state: StoryComposerUiState, viewModel: StoryComposerViewModel) {
    if (state.selectedSlideAttachments.isEmpty() && state.selectedSlidePending.isEmpty()) return
    MediaPreviewRow(
        attachments = state.selectedSlideAttachments,
        pending = state.selectedSlidePending,
        mediaBaseUrl = viewModel.mediaBaseUrl,
        backgroundMediaId = state.deck.selectedSlideBackgroundMediaId,
        onRemove = viewModel::onRemoveMedia,
        selectedMediaId = state.selectedMedia,
        onSelect = { id -> viewModel.onSceneReduce { s -> StoryComposerSelectionReducer.mediaSelected(s, id) } },
        onToggleBackground = viewModel::onToggleSlideBackgroundMedia,
        placedMediaIds = remember(state.deck.selectedSlide.placedMedia) { state.deck.selectedSlide.placedMedia.mapTo(mutableSetOf()) { it.mediaId } },
        onTogglePlaced = viewModel::onTogglePlacedMedia,
        pendingPhase = state::pendingPhase,
        onRetryPending = viewModel::onRetryPendingUpload,
    )
    ComposerMediaDescription(
        mediaIds = state.deck.selectedSlide.mediaIds,
        alt = state.draft.mediaAlt,
        caption = state.draft.mediaCaption,
        undescribedCount = state.undescribedMediaIds.size,
        offersSoundExtraction = state.offersSoundExtraction,
        allowSoundExtraction = state.draft.allowSoundExtraction == true,
        onAltChange = viewModel::onMediaAltChange,
        onCaptionChange = viewModel::onMediaCaptionChange,
        onAllowSoundExtractionChange = viewModel::onAllowSoundExtractionChange,
    )
}

/** Ce que l'éditeur dit de lui-même, au bas de la scène et seulement quand il a quelque chose à dire. */
@Composable
internal fun sceneNotice(state: StoryComposerUiState): String? = when (val error = state.errorMessage) {
    null, StoryPublishFailures.PUBLISH_FAILED -> publishFailedNotice(state.publishFailedFormats)
    StoryComposerUploadReducer.LOCATION_REFUSED -> stringResource(R.string.stories_composer_media_location_refused)
    StoryComposerUploadReducer.SLIDES_FULL -> stringResource(R.string.composer_slide_rail_capReached)
    StoryComposerUploadReducer.INTAKE_BUSY -> stringResource(R.string.story_composer_incoming_busy)
    StoryComposerUploadReducer.SOME_MEDIA_LOST -> stringResource(R.string.story_composer_incoming_some_lost)
    StoryComposerViewModel.MEDIA_FAILED -> stringResource(R.string.story_composer_incoming_failed)
    StoryComposerViewModel.STICKER_IMAGE_FAILED -> stringResource(R.string.story_sticker_image_failed)
    StoryComposerViewModel.SOUND_FAILED -> stringResource(R.string.story_sound_sheet_upload_failed)
    StoryEditErrors.FAILED -> stringResource(R.string.story_edit_error)
    StoryEditErrors.OFFLINE -> stringResource(R.string.story_edit_offline)
    StoryEditErrors.ONE_SLIDE -> stringResource(R.string.story_edit_one_slide)
    StoryEditErrors.UNAVAILABLE -> stringResource(R.string.story_edit_unavailable)
    else -> error
}

/** Les formats qu'un geste n'a pas fait partir (#13919), chacun nommé, dans l'ordre du menu. */
@Composable
private fun publishFailedNotice(failed: List<ComposerFormat>): String? = failed.map { format ->
    when (format) {
        ComposerFormat.POST -> stringResource(R.string.composer_publish_failed_post)
        ComposerFormat.REEL -> stringResource(R.string.composer_publish_failed_reel)
        else -> stringResource(R.string.composer_publish_failed_story)
    }
}.takeIf { it.isNotEmpty() }?.joinToString(" · ")

/** A place or a voice chip of the scene, at its rank in the stack: touched, it is selected; dragged, it moves. */
@Composable
private fun ScenePin(state: StoryComposerUiState, viewModel: StoryComposerViewModel, ref: SceneObjectRef, width: Float, height: Float) {
    val slide = state.deck.selectedSlide
    when (ref.kind) {
        ComposerObjectKind.PLACE -> slide.places.firstOrNull { it.id == ref.id }?.let { place ->
            ComposerPlaceLayer(
                place = place,
                selected = place.id == state.selectedPlaceId,
                canvasWidthPx = width,
                canvasHeightPx = height,
                onTap = { viewModel.onSelectPlace(place.id) },
                onDrag = { dx, dy -> viewModel.onPlaceMoved(place.id, dx, dy) },
                onDragEnd = viewModel::onStickerDragEnd,
            )
        }
        ComposerObjectKind.AUDIO -> slide.audio.firstOrNull { it.id == ref.id }?.let { track ->
            ComposerAudioChipLayer(
                track = track,
                selected = track.id == state.selectedSoundId,
                canvasWidthPx = width,
                canvasHeightPx = height,
                onTap = { viewModel.onSceneReduce { s -> StoryComposerSelectionReducer.soundSelected(s, track.id) } },
                onDrag = { dx, dy -> viewModel.onSoundMoved(track.id, dx, dy) },
                onTransform = { zoom, rotationDeg -> viewModel.onSoundTransformed(track.id, zoom, rotationDeg) },
                onDragEnd = viewModel::onStickerDragEnd,
                clock = LocalComposerLive.current?.soundClock(track.id) ?: AudioChipClock.Still,
            )
        }
        else -> Unit
    }
}

/** The open tool's panel, raised over the bottom of the scene, which shrinks whole above it. */
@Composable
internal fun StoryComposerPanel(
    state: StoryComposerUiState,
    viewModel: StoryComposerViewModel,
    onPickMedia: () -> Unit,
) {
        if (ComposerBandTools.showsPanel(state.isDrawingActive, state.isEditingTextElement)) {
            ComposerToolPanel(
                band = state.band,
                selectedFilter = state.selectedSlideFilter,
                filterIntensity = state.selectedSlideFilterIntensity,
                selectedBackground = state.selectedSlideBackground,
                canAddText = state.deck.selectedCanAddTextElement,
                isPreparingMedia = state.isPreparingMedia,
                uploadingMedia = state.uploadingMedia,
                isMediaFull = !state.deck.selectedCanAddMedia,
                onDismiss = viewModel::onBandDismiss,
                onAddText = viewModel::onAddTextElement,
                onPickMedia = onPickMedia,
                onEnterDrawing = viewModel::onEnterDrawingMode,
                onSelectFilter = viewModel::onSelectFilter,
                onFilterIntensityChange = viewModel::onFilterIntensityChange,
                onSelectBackground = viewModel::onSlideBackgroundChange,
                audio = state.selectedSlideAudio,
                selectedSoundId = state.selectedSoundId,
                onSelectSound = { id -> viewModel.onSceneReduce { s -> StoryComposerSelectionReducer.soundSelected(s, id) } },
                mediaExtras = { SlideMediaRows(state, viewModel) },
                onToggleSoundMute = viewModel::onToggleSoundMute,
                onRemoveSound = viewModel::onRemoveSound,
                timeline = { StoryPlanFrise(state, viewModel) },
            )
        }
}

private val PANEL_MAX_HEIGHT = 320.dp

/** Le badge « en attente » d'un fond hors ligne, sous la barre du haut et la rangée des diapos. */
private val WAITING_BADGE_TOP = 112.dp

/**
 * Le plan 2D de la scène (iOS `ComposerObjectPlanControls` → `Plan2DView`) : UN montage, deux portes — l'outil « temps »
 * de la bande et la section « plan » de la colonne droite d'un texte. Le même plan, les mêmes gestes ; l'empilement,
 * lui, reste aux actions de l'objet.
 */
/** L'objet posé qu'une piste de la frise désigne. */
private fun StoryComposerUiState.friseRef(id: String): SceneObjectRef? =
    StorySceneStack.order(deck.selectedSlide).firstOrNull { it.id == id }

@Composable
internal fun StoryPlanFrise(state: StoryComposerUiState, viewModel: StoryComposerViewModel) {
    val names = state.sceneTrackNames
    val words = SceneObjectFamily.entries.associateWith { familyWord(it) }
    SceneFrise(
        tracks = state.sceneTracks,
        labels = names.mapValues { (_, track) -> track.name ?: words.getValue(track.family) },
        editableIds = state.sceneEditableTrackIds,
        selectedId = state.selectedSceneObject?.id,
        slideDurationSeconds = state.selectedSlideDurationSeconds.toFloat(),
        playheadSeconds = state.playheadSeconds,
        onSelectTrack = { id, at ->
            viewModel.onFriseTrackSelected(id)
            viewModel.onPlayheadMoved(at)
        },
        onScrub = viewModel::onPlayheadMoved,
        onWindow = viewModel::onSceneObjectWindow,
        splittableIds = StoryComposerSplitReducer.splittableIds(state),
        // « Couper » à la tête (#14221, #14224) : une réduction, donc un seul pas d'annulation.
        onSplit = { id ->
            val newId = java.util.UUID.randomUUID().toString()
            viewModel.onSceneReduce { s -> StoryComposerSplitReducer.split(s, id, newId) }
        },
        visuals = state.friseBarVisuals(),
        onDuplicate = { id -> state.friseRef(id)?.let { viewModel.onSelectionAction(it, ComposerSelectionAction.DUPLICATE) {} } },
        onRemove = { id -> state.friseRef(id)?.let { viewModel.onSelectionAction(it, ComposerSelectionAction.REMOVE) {} } },
        // L'image clé à la tête (#14271) : une réduction, donc un seul pas d'annulation.
        keyframableIds = StoryComposerKeyframeReducer.keyframableIds(state),
        keyframeHeld = state.selectedSceneObject?.id?.let { StoryComposerKeyframeReducer.keyframeAtPlayhead(state, it) } != null,
        onKeyframe = { id -> viewModel.onSceneReduce { s -> StoryComposerKeyframeReducer.toggled(s, id) } },
    )
}

/** Le double-toucher du fond : remet la scène zoomée à l'échelle 1, sinon fait basculer le fond média entre ajusté et rempli. */
private fun onBackgroundDoubleTap(state: StoryComposerUiState, viewModel: StoryComposerViewModel, zoom: ComposerViewportZoom, haptics: MeeshyHaptics) {
    if (CanvasViewportZoomPolicy.doubleTapResetsViewport(zoom.zoomed, null)) {
        haptics.light()
        zoom.reset()
        return
    }
    if (state.selectedSlideBackdropMediaId == null) return
    val filled = StoryFitMode.rendersFilled(ComposerBackdropFraming.fitMode(state.deck.selectedSlide.frame.backgroundTransform()))
    haptics.light()
    viewModel.onSceneReduce { StoryComposerBackgroundReducer.fitModeSet(it, if (filled) StoryFitMode.FIT else StoryFitMode.FILL) }
}
