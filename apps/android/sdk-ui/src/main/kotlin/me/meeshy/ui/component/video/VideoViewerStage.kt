package me.meeshy.ui.component.video

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.fullscreen.FullscreenChromeState
import me.meeshy.sdk.model.fullscreen.FullscreenVideoGestures
import me.meeshy.sdk.model.fullscreen.MediaStageSeek
import me.meeshy.sdk.model.fullscreen.SwipeDownOutcome
import me.meeshy.sdk.model.fullscreen.VideoScrub
import me.meeshy.sdk.model.fullscreen.VideoStageCenter
import me.meeshy.sdk.model.fullscreen.VideoStageLaw
import me.meeshy.sdk.model.media.formatMediaDurationMillis
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.audio.AudioProgressRingFrame
import me.meeshy.ui.component.audio.rememberScreenReaderRunning
import me.meeshy.ui.component.fullscreen.FullscreenChromeAutoHide
import me.meeshy.ui.component.fullscreen.FullscreenChromeButton
import me.meeshy.ui.component.fullscreen.FullscreenPlayPauseButton
import me.meeshy.ui.component.fullscreen.rememberFullscreenPlayPauseFade
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken

/** La scène de la vidéo plein écran, où se lisent le toucher et le glissement vers le bas. */
public const val VIDEO_VIEWER_STAGE_TAG: String = "meeshy.video.viewer.stage"

/** L'anneau d'attente posé autour du bouton central tant que la vidéo charge. */
public const val VIDEO_VIEWER_WAITING_TAG: String = "meeshy.video.viewer.waiting"

/** Le bouton « Réessayer » qui remplace le bouton central d'une vidéo qui n'a pas pu se lire. */
public const val VIDEO_VIEWER_RETRY_TAG: String = "meeshy.video.viewer.retry"

/**
 * L'état d'une vidéo plein écran, partagé par sa scène ([VideoViewerStage]), sa piste ([VideoStageTrack]) et son bouton
 * de son ([VideoStageSoundButton]) : la visionneuse d'un message et la page vidéo de la galerie du fil posent ces trois
 * pièces où leur chrome les veut, sur le même état.
 */
@Stable
internal class VideoStageState(mutedState: MutableState<Boolean>) {
    var handle: ReelPlayerHandle? by mutableStateOf<ReelPlayerHandle?>(null)
    var paused: Boolean by mutableStateOf(false)
    var progress: Float by mutableFloatStateOf(0f)
    var positionMs: Long by mutableLongStateOf(0L)
    var durationMs: Long by mutableLongStateOf(0L)
    var scrubbing: Boolean by mutableStateOf(false)
    var hideRearm: Int by mutableIntStateOf(0)
    var buffering: Boolean by mutableStateOf(false)
    var failed: Boolean by mutableStateOf(false)
    val center: VideoStageCenter get() = VideoStageLaw.center(buffering, failed)
    var muted: Boolean by mutedState
    val dragY: Animatable<Float, AnimationVector1D> = Animatable(0f)

    fun moveTo(targetMs: Long) {
        positionMs = targetMs
        progress = VideoScrub.fraction(targetMs, durationMs)
    }

    fun read(live: ReelPlayerHandle) {
        durationMs = live.durationMs()
        positionMs = live.positionMs()
        progress = VideoScrub.fraction(positionMs, durationMs)
    }

    fun readFrame(live: ReelPlayerHandle) {
        val position = live.positionMs()
        val duration = live.durationMs()
        progress = VideoScrub.fraction(position, duration)
        if (VideoStageLaw.clockMoved(positionMs, position)) positionMs = position
        durationMs = duration
    }

    fun fail() {
        failed = true
        paused = true
    }

    fun retry() {
        handle?.retry()
        failed = false
        paused = false
        hideRearm++
    }

    fun rest() {
        val rest = VideoStageLaw.ended()
        paused = rest.paused
        handle?.seekTo(rest.positionMs)
        positionMs = rest.positionMs
        progress = rest.fraction
    }
}

/** L'état d'une vidéo plein écran ; [key] change avec la vidéo montrée, le son coupé survit au changement. */
@Composable
internal fun rememberVideoStageState(key: Any? = null): VideoStageState {
    val muted = rememberSaveable { mutableStateOf(false) }
    return remember(key) { VideoStageState(muted) }
}

/**
 * **La scène d'une vidéo plein écran** : l'image, le bouton lecture/pause central cerclé de l'avancement (pourcentage à
 * midi), et ses gestes — un toucher ([onTapMedia]), deux touchers sur un bord pour sauter de dix secondes
 * ([MediaStageSeek]), un glissement vers le bas pour fermer ([onDismiss], en deçà du seuil la vidéo revient en ressort).
 * Le bouton central et son anneau suivent l'image pendant le glissement et s'estompent avec le fond.
 *
 * La vidéo ne reboucle pas : au bout, elle se met en pause au début et demande ses commandes ([onControlsWanted]).
 * Tant qu'elle charge, l'anneau d'avancement se tait et un anneau d'attente tourne autour du bouton ; si elle ne peut
 * pas se lire, le centre devient « Réessayer » ([VideoStageLaw.center]).
 * L'avancement est relu à chaque image tant que le lecteur joue ; au repos, quatre fois par seconde.
 */
@Composable
internal fun VideoViewerStage(
    state: VideoStageState,
    mediaUrl: String,
    onTapMedia: () -> Unit,
    onControlsWanted: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    secure: Boolean = false,
    showsCenter: Boolean = true,
    onDragProgress: (Float) -> Unit = {},
) {
    val playPauseFade = rememberFullscreenPlayPauseFade(isPlaying = !state.paused)
    val reduceMotion = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val dismissDistancePx = with(density) { FullscreenVideoGestures.DISMISS_DISTANCE.dp.toPx() }
    val currentReduceMotion = rememberUpdatedState(reduceMotion)
    val currentTap = rememberUpdatedState(onTapMedia)
    val currentControlsWanted = rememberUpdatedState(onControlsWanted)
    val currentDismiss = rememberUpdatedState(onDismiss)
    val currentDragProgress = rememberUpdatedState(onDragProgress)
    val center = state.center
    val centerShown = (playPauseFade.isVisible || VideoStageLaw.centerStays(center)) && showsCenter
    val ringAlpha by animateFloatAsState(
        targetValue = if (centerShown) 1f else 0f,
        animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Rise, reduce = reduceMotion),
        label = "videoViewerRingAlpha",
    )
    val handle = state.handle
    var playing by remember(handle) { mutableStateOf(handle?.isPlaying == true) }

    DisposableEffect(handle) {
        val stopPlaying = handle?.observePlaying { playing = it }
        val stopBuffering = handle?.observeBuffering { state.buffering = it }
        onDispose {
            stopPlaying?.invoke()
            stopBuffering?.invoke()
            state.buffering = false
        }
    }
    LaunchedEffect(handle, playing, state.scrubbing) {
        val live = handle ?: return@LaunchedEffect
        if (state.scrubbing) return@LaunchedEffect
        state.read(live)
        if (playing) {
            while (true) {
                withFrameNanos { }
                state.readFrame(live)
            }
        } else {
            while (true) {
                delay(REST_TICK_MILLIS)
                state.read(live)
            }
        }
    }
    LaunchedEffect(state) {
        snapshotFlow { VideoStageLaw.dragFraction(state.dragY.value, dismissDistancePx) }.collect { currentDragProgress.value(it) }
    }
    DisposableEffect(state) { onDispose { state.handle = null } }

    Box(
        modifier = modifier
            .fillMaxSize()
            .testTag(VIDEO_VIEWER_STAGE_TAG)
            .pointerInput(state) {
                var travel = 0f
                val settle: () -> Unit = {
                    scope.launch {
                        if (currentReduceMotion.value) state.dragY.snapTo(0f) else state.dragY.animateTo(0f, MeeshyMotion.springDefault())
                    }
                }
                detectVerticalDragGestures(
                    onDragStart = { travel = 0f },
                    onVerticalDrag = { change, dy ->
                        travel = FullscreenVideoGestures.dragOffset(travel + dy)
                        val follow = travel
                        scope.launch { state.dragY.snapTo(follow) }
                        change.consume()
                    },
                    onDragEnd = {
                        val travelDp = with(density) { travel.toDp().value }
                        when (FullscreenVideoGestures.swipeDownEnded(travelDp, isPlaying = false, pipActive = false)) {
                            is SwipeDownOutcome.Dismiss -> currentDismiss.value()
                            SwipeDownOutcome.SnapBack -> settle()
                        }
                    },
                    onDragCancel = settle,
                )
            }
            .pointerInput(state) {
                detectTapGestures(
                    onDoubleTap = { at ->
                        val live = state.handle ?: return@detectTapGestures
                        val jump = MediaStageSeek.resolve(
                            x = at.x,
                            width = size.width.toFloat(),
                            position = live.positionMs() / 1000.0,
                            duration = live.durationMs() / 1000.0,
                        )
                        val target = VideoScrub.jumpTargetMs(jump) ?: return@detectTapGestures
                        haptics.light()
                        live.seekTo(target)
                        state.durationMs = live.durationMs()
                        state.moveTo(target)
                        currentControlsWanted.value()
                        state.hideRearm++
                    },
                    onTap = {
                        currentTap.value()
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
            modifier = Modifier.fillMaxSize().graphicsLayer { translationY = state.dragY.value },
            muted = state.muted,
            paused = state.paused,
            fit = true,
            onPlayer = { state.handle = it },
            onAudioFocusLost = {
                state.paused = true
                currentControlsWanted.value()
            },
            cached = !secure,
            onPlaybackEnded = {
                state.rest()
                currentControlsWanted.value()
            },
            loops = VideoStageLaw.LOOPS,
            onPlaybackError = {
                state.fail()
                currentControlsWanted.value()
            },
        )
        if (showsCenter) {
            AudioProgressRingFrame(
                fraction = { state.progress.toDouble() },
                discDiameter = CENTER_BUTTON_DIAMETER,
                accent = MeeshyMediaChromeColors.OnMedia,
                ink = MeeshyMediaChromeColors.OnMedia,
                isLive = true,
                modifier = Modifier.graphicsLayer { translationY = state.dragY.value },
                labelInk = MeeshyMediaChromeColors.MediaBackdrop,
                showsProgress = VideoStageLaw.showsProgress(center),
                visibility = { VideoStageLaw.centerAlpha(ringAlpha, state.dragY.value, dismissDistancePx) },
            ) {
                if (center == VideoStageCenter.Retry) {
                    FullscreenChromeButton(
                        icon = MeeshyIcons.Refresh,
                        label = stringResource(R.string.viewer_retry),
                        onClick = {
                            haptics.light()
                            state.retry()
                        },
                        modifier = Modifier.testTag(VIDEO_VIEWER_RETRY_TAG),
                    )
                } else {
                    FullscreenPlayPauseButton(
                        isPlaying = !state.paused,
                        visible = centerShown,
                        onToggle = {
                            haptics.light()
                            state.paused = !state.paused
                            state.hideRearm++
                        },
                    )
                    VideoStageWaitingRing(
                        waiting = center == VideoStageCenter.Waiting,
                        reduceMotion = reduceMotion,
                        fade = { VideoStageLaw.centerAlpha(1f, state.dragY.value, dismissDistancePx) },
                    )
                }
            }
        }
    }
}

/**
 * L'effacement du chrome d'une vidéo plein écran, le même pour la vidéo d'un message et la page vidéo de la galerie :
 * [VideoStageLaw.autoHideDelay] dit quand il s'arme (jamais sous un lecteur d'écran), [FullscreenChromeAutoHide] l'attend.
 */
@Composable
internal fun VideoStageChromeAutoHide(
    state: VideoStageState,
    chrome: FullscreenChromeState,
    onAutoHide: () -> Unit,
    isActive: Boolean = true,
) {
    val screenReader = rememberScreenReaderRunning()
    val dragging by remember(state) { derivedStateOf { VideoStageLaw.isDragging(state.dragY.value) } }
    val armed = isActive && VideoStageLaw.autoHideDelay(
        chrome = chrome,
        paused = state.paused,
        scrubbing = state.scrubbing,
        dragging = dragging,
        center = state.center,
        screenReaderRunning = screenReader,
    ) != null
    FullscreenChromeAutoHide(state = chrome, isPlaying = armed, onAutoHide = onAutoHide, restartKey = state.hideRearm)
}

/** L'attente d'une vidéo qui charge : l'anneau indéterminé du kit, à la place de l'anneau d'avancement. */
@Composable
private fun VideoStageWaitingRing(waiting: Boolean, reduceMotion: Boolean, fade: () -> Float) {
    val shown by animateFloatAsState(
        targetValue = if (waiting) 1f else 0f,
        animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Rise, reduce = reduceMotion),
        label = "videoViewerWaitingAlpha",
    )
    if (!waiting && shown == 0f) return
    MeeshyProgressRing(
        progress = null,
        label = stringResource(R.string.kit_wave_player_buffering),
        modifier = Modifier.testTag(VIDEO_VIEWER_WAITING_TAG).graphicsLayer { alpha = shown * fade() },
        diameter = AudioProgressRing.diameterDp(CENTER_BUTTON_DIAMETER.value).dp,
        showsPercent = false,
        tone = MeeshyGlassTone.Deep,
    )
}

/** La piste d'une vidéo plein écran, branchée sur l'état de sa scène : on s'y déplace, le temps s'y lit au centre. */
@Composable
internal fun VideoStageTrack(state: VideoStageState, modifier: Modifier = Modifier) {
    VideoScrubTrack(
        fraction = { state.progress },
        elapsedLabel = formatMediaDurationMillis(state.positionMs).orEmpty(),
        durationLabel = formatMediaDurationMillis(state.durationMs).orEmpty(),
        onScrub = { wanted ->
            state.scrubbing = true
            val target = VideoScrub.positionMs(wanted, state.durationMs)
            state.handle?.seekTolerant(target, VideoScrub.SEEK_TOLERANCE_MS)
            state.moveTo(target)
        },
        onScrubEnd = { wanted ->
            val target = VideoScrub.positionMs(wanted, state.durationMs)
            state.handle?.endTolerantSeek()
            state.handle?.seekTo(target)
            state.moveTo(target)
            state.scrubbing = false
        },
        modifier = modifier,
    )
}

/** Le bouton du son d'une vidéo plein écran : il coupe et rend le son ; coupé, il s'annonce « sélectionné ». */
@Composable
internal fun VideoStageSoundButton(state: VideoStageState, modifier: Modifier = Modifier) {
    FullscreenChromeButton(
        icon = if (state.muted) MeeshyIcons.VolumeOff else MeeshyIcons.VolumeUp,
        label = stringResource(if (state.muted) R.string.a11y_feed_video_sound_unmute else R.string.a11y_feed_video_sound_mute),
        onClick = {
            state.muted = !state.muted
            state.hideRearm++
        },
        modifier = modifier,
        isActive = state.muted,
    )
}

private const val REST_TICK_MILLIS = 250L
private val CENTER_BUTTON_DIAMETER = 64.dp
