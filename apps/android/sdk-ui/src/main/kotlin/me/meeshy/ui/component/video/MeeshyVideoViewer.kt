package me.meeshy.ui.component.video

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.fullscreen.FullscreenVideoGestures
import me.meeshy.sdk.model.fullscreen.MediaStageSeek
import me.meeshy.sdk.model.fullscreen.SwipeDownOutcome
import me.meeshy.sdk.model.fullscreen.VideoScrub
import me.meeshy.sdk.model.media.formatMediaDurationMillis
import me.meeshy.sdk.model.playback.PipAspect
import me.meeshy.sdk.model.playback.VideoPresentation
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.audio.AudioProgressRingFrame
import me.meeshy.ui.component.chrome.FullscreenTopBar
import me.meeshy.ui.component.fullscreen.FullscreenChromeButton
import me.meeshy.ui.component.fullscreen.FullscreenChromeVisibility
import me.meeshy.ui.component.fullscreen.FullscreenPlayPauseButton
import me.meeshy.ui.component.fullscreen.FullscreenScrims
import me.meeshy.ui.component.fullscreen.rememberFullscreenPlayPauseFade
import me.meeshy.ui.component.viewer.ImageViewerExit
import me.meeshy.ui.component.viewer.ImageViewerMoreMenu
import me.meeshy.ui.component.viewer.ViewerDialog
import me.meeshy.ui.component.viewer.viewerDialogProperties
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Le lecteur vidéo plein écran de Meeshy : une vidéo se regarde ICI, pas dans l'application système. Il joue
 * [mediaUrl] (par le cache disque de [ReelVideoSurface]), son audible, en entier dans l'écran. Avec [secure], la fenêtre
 * est exclue des captures (FLAG_SECURE) et le média ne passe pas par le cache disque. Un autre son (vocal, appel) qui
 * prend le focus met la lecture en pause, comme partout ailleurs.
 *
 * Le bouton lecture/pause est au centre, cerclé de l'avancement, le pourcentage à midi ; il s'efface une seconde après
 * le début de la lecture. Un toucher sur l'image montre ou cache les commandes, deux touchers sur un bord sautent de dix
 * secondes ([MediaStageSeek]). La piste du bas se glisse au doigt ([VideoScrubTrack]) ; les commandes s'effacent après
 * quelques secondes de lecture, jamais pendant un glissement.
 *
 * Un glissement vers le bas au-delà du seuil de [FullscreenVideoGestures] ferme la vidéo, comme la visionneuse d'images ;
 * en deçà, elle revient en ressort. Le menu ⋯ porte les [exits] que l'hôte lui confie (Enregistrer, Partager —
 * #13915) et lui rend celle qu'on touche ; sans sortie, pas de menu.
 *
 * Le bouton du son, en haut, coupe et rend le son de la vidéo ; coupé, il s'annonce « sélectionné ».
 *
 * Le Picture-in-Picture (iOS `MeeshyVideoPlayer` plein écran, #13814) : quitter l'application pendant la lecture, ou
 * toucher le bouton PiP, fait continuer la vidéo seule dans la fenêtre flottante, sans contrôles ; fermer la fenêtre la
 * met en pause. Une vidéo [secure] (protégée) n'a ni bouton ni fenêtre.
 */
@Composable
public fun MeeshyVideoViewer(
    mediaUrl: String,
    onDismiss: () -> Unit,
    secure: Boolean = false,
    exits: List<ImageViewerExit> = emptyList(),
    onExit: (ImageViewerExit) -> Unit = {},
) {
    ViewerDialog(
        onDismissRequest = onDismiss,
        properties = viewerDialogProperties(secure),
    ) {
        var handle by remember { mutableStateOf<ReelPlayerHandle?>(null) }
        var paused by remember { mutableStateOf(false) }
        var controlsShown by remember { mutableStateOf(true) }
        var progress by remember { mutableFloatStateOf(0f) }
        var positionMs by remember { mutableLongStateOf(0L) }
        var durationMs by remember { mutableLongStateOf(0L) }
        var scrubbing by remember { mutableStateOf(false) }
        var hideRearm by remember { mutableIntStateOf(0) }
        var muted by rememberSaveable { mutableStateOf(false) }
        val pip = rememberVideoPictureInPicture(
            presentation = VideoPresentation.FULLSCREEN,
            isProtected = secure,
            player = handle,
            fallback = PipAspect.LANDSCAPE,
            onWindowClosed = {
                paused = true
                controlsShown = true
            },
        )
        val chromeShown = controlsShown && !pip.inPip
        val playPauseFade = rememberFullscreenPlayPauseFade(isPlaying = !paused)
        val reduceMotion = LocalReduceMotion.current
        val haptics = rememberMeeshyHaptics()
        val density = LocalDensity.current
        val scope = rememberCoroutineScope()
        val dragY = remember { Animatable(0f) }
        val leave: () -> Unit = this::dismiss
        val dismissDistancePx = with(density) { FullscreenVideoGestures.DISMISS_DISTANCE.dp.toPx() }
        val currentHandle = rememberUpdatedState(handle)
        val currentReduceMotion = rememberUpdatedState(reduceMotion)
        val centerShown = playPauseFade.isVisible && !pip.inPip
        val ringAlpha by animateFloatAsState(
            targetValue = if (centerShown) 1f else 0f,
            animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Rise, reduce = reduceMotion),
            label = "videoViewerRingAlpha",
        )

        LaunchedEffect(handle, scrubbing) {
            val live = handle ?: return@LaunchedEffect
            if (scrubbing) return@LaunchedEffect
            while (true) {
                durationMs = live.durationMs()
                positionMs = live.positionMs()
                progress = VideoScrub.fraction(positionMs, durationMs)
                delay(PROGRESS_TICK_MILLIS)
            }
        }
        LaunchedEffect(controlsShown, paused, scrubbing, hideRearm) {
            if (controlsShown && !paused && !scrubbing) {
                delay(CONTROLS_HIDE_MILLIS)
                controlsShown = false
            }
        }
        DisposableEffect(Unit) { onDispose { handle = null } }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .drawBehind {
                    val fade = STAGE_FADE_ON_DRAG * (dragY.value / dismissDistancePx).coerceIn(0f, 1f)
                    drawRect(MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = 1f - fade))
                }
                .testTag(VIDEO_VIEWER_STAGE_TAG)
                .pointerInput(Unit) {
                    var travel = 0f
                    val settle: () -> Unit = {
                        scope.launch {
                            if (currentReduceMotion.value) dragY.snapTo(0f) else dragY.animateTo(0f, MeeshyMotion.springDefault())
                        }
                    }
                    detectVerticalDragGestures(
                        onDragStart = { travel = 0f },
                        onVerticalDrag = { change, dy ->
                            travel = FullscreenVideoGestures.dragOffset(travel + dy)
                            val follow = travel
                            scope.launch { dragY.snapTo(follow) }
                            change.consume()
                        },
                        onDragEnd = {
                            val travelDp = with(density) { travel.toDp().value }
                            when (FullscreenVideoGestures.swipeDownEnded(travelDp, isPlaying = false, pipActive = false)) {
                                is SwipeDownOutcome.Dismiss -> leave()
                                SwipeDownOutcome.SnapBack -> settle()
                            }
                        },
                        onDragCancel = settle,
                    )
                }
                .pointerInput(Unit) {
                    detectTapGestures(
                        onDoubleTap = { at ->
                            val live = currentHandle.value ?: return@detectTapGestures
                            val jump = MediaStageSeek.resolve(
                                x = at.x,
                                width = size.width.toFloat(),
                                position = live.positionMs() / 1000.0,
                                duration = live.durationMs() / 1000.0,
                            )
                            val target = VideoScrub.jumpTargetMs(jump) ?: return@detectTapGestures
                            haptics.light()
                            live.seekTo(target)
                            positionMs = target
                            progress = VideoScrub.fraction(target, live.durationMs())
                            controlsShown = true
                            hideRearm++
                        },
                        onTap = {
                            controlsShown = !controlsShown
                            playPauseFade.onMediaTap()
                        },
                    )
                },
            contentAlignment = Alignment.Center,
        ) {
            ReelVideoSurface(
                mediaUrl = mediaUrl,
                isActive = true,
                rewindWhenInactive = false,
                modifier = Modifier.fillMaxSize().graphicsLayer { translationY = dragY.value },
                muted = muted,
                paused = paused,
                fit = true,
                onPlayer = { handle = it },
                onAudioFocusLost = { paused = true; controlsShown = true },
                cached = !secure,
            )
            FullscreenScrims(
                topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding(),
                chromeVisible = chromeShown,
            )
            if (!pip.inPip) {
                AudioProgressRingFrame(
                    fraction = { progress.toDouble() },
                    discDiameter = CENTER_BUTTON_DIAMETER,
                    accent = MeeshyMediaChromeColors.OnMedia,
                    ink = MeeshyMediaChromeColors.OnMedia,
                    isLive = true,
                    labelInk = MeeshyMediaChromeColors.MediaBackdrop,
                    visibility = { ringAlpha },
                ) {
                    FullscreenPlayPauseButton(
                        isPlaying = !paused,
                        visible = centerShown,
                        onToggle = {
                            haptics.light()
                            paused = !paused
                            hideRearm++
                        },
                    )
                }
            }
            FullscreenChromeVisibility(
                visible = chromeShown,
                onReveal = { controlsShown = true },
                modifier = Modifier.fillMaxSize(),
            ) {
                FullscreenTopBar(
                    onClose = leave,
                    modifier = Modifier.align(Alignment.TopCenter),
                    trailing = {
                        FullscreenChromeButton(
                            icon = if (muted) MeeshyIcons.VolumeOff else MeeshyIcons.VolumeUp,
                            label = stringResource(if (muted) R.string.a11y_feed_video_sound_unmute else R.string.a11y_feed_video_sound_mute),
                            onClick = {
                                muted = !muted
                                hideRearm++
                            },
                            isActive = muted,
                        )
                        if (pip.offersButton) {
                            FullscreenChromeButton(
                                icon = MeeshyIcons.PictureInPicture,
                                label = stringResource(R.string.media_video_pip_enter),
                                onClick = pip.enter,
                            )
                        }
                        if (exits.isNotEmpty()) ImageViewerMoreMenu(exits = exits, isBusy = false, onExit = onExit)
                    },
                )
                VideoScrubTrack(
                    fraction = { progress },
                    elapsedLabel = formatMediaDurationMillis(positionMs).orEmpty(),
                    durationLabel = formatMediaDurationMillis(durationMs).orEmpty(),
                    onScrub = { wanted ->
                        scrubbing = true
                        val target = VideoScrub.positionMs(wanted, durationMs)
                        handle?.seekTolerant(target, VideoScrub.SEEK_TOLERANCE_MS)
                        positionMs = target
                        progress = VideoScrub.fraction(target, durationMs)
                    },
                    onScrubEnd = { wanted ->
                        val target = VideoScrub.positionMs(wanted, durationMs)
                        handle?.endTolerantSeek()
                        handle?.seekTo(target)
                        positionMs = target
                        progress = VideoScrub.fraction(target, durationMs)
                        scrubbing = false
                    },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
                )
            }
        }
    }
}

/** La scène de la vidéo plein écran, où se lisent le toucher et le glissement vers le bas. */
public const val VIDEO_VIEWER_STAGE_TAG: String = "meeshy.video.viewer.stage"

/** How much of the black stage fades while a swipe down follows the finger (as the image viewer). */
private const val STAGE_FADE_ON_DRAG = 0.6f
private const val PROGRESS_TICK_MILLIS = 250L
private const val CONTROLS_HIDE_MILLIS = 3_000L
private val CENTER_BUTTON_DIAMETER = 64.dp
