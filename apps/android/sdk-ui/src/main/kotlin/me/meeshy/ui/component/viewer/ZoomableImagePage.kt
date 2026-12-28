package me.meeshy.ui.component.viewer

import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.compose.AsyncImagePainter
import coil.imageLoader
import coil.memory.MemoryCache
import coil.request.CachePolicy
import coil.request.ImageRequest
import kotlin.math.abs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import me.meeshy.sdk.model.fullscreen.FullscreenVideoGestures
import me.meeshy.sdk.model.fullscreen.ImageViewerDismissLaw
import me.meeshy.sdk.model.fullscreen.ImageViewerDismissOutcome
import me.meeshy.sdk.model.fullscreen.GalleryImageLoadPhase
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.media.holdsOnDisk
import me.meeshy.ui.theme.MeeshyMotion

/** Radius of the blurred backdrop shown behind an image that has not resolved to a sharp frame yet (#3878). */
private val BACKDROP_BLUR_RADIUS = 24.dp

private enum class PageGesture { Undecided, Transform, DismissDrag, Released }

/**
 * Une page image du plein écran — miroir de `GalleryImagePage`
 * (`ConversationMediaGalleryView+Pages.swift`).
 *
 * - Un toucher simple bascule le chrome ([onTap]) ; le double toucher zoome. Rien ne ferme sur
 *   un toucher : seuls la croix et le glissement vers le bas ferment.
 * - Au repos, un glissement vertical de plus de 30 dp suit le doigt et ferme au-delà de 200 dp ou si le geste est lancé
 *   ([ImageViewerDismissLaw]) ; en deçà, l'image revient en ressort. Un média agrandi se
 *   déplace sous le doigt et ne se ferme pas.
 * - Une page qui n'est plus [isActive] revient au repos.
 * - Un échec de chargement est un état DESSINÉ ([GalleryImageLoadPhase]) : « Réessayer » rejoue
 *   la requête.
 * - Une image qui n'est pas encore là part de la plus nette de ses [previews] déjà en mémoire (#26656) : celle que la
 *   bulle montrait. Quand l'original n'arrive pas, elle reste, ou celle que le disque tient d'une session passée
 *   (miroir de `sharpestOnDevice`, iOS) : hors ligne, une photo déjà vue se revoit. Rien de tenu : « Réessayer ».
 */
@Composable
internal fun ZoomableImagePage(
    url: String,
    thumbnailUrl: String?,
    altText: String?,
    isActive: Boolean,
    onZoomChanged: (Boolean) -> Unit,
    onTap: () -> Unit,
    onDragProgress: (Float) -> Unit,
    onDismiss: () -> Unit,
    secure: Boolean = false,
    onLongPress: (() -> Unit)? = null,
    /** Les variantes de l'image, de la plus nette à la plus étroite ; jamais sa vignette (#3878). */
    previews: List<String> = emptyList(),
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    var isFullDisplayed by remember(url) {
        mutableStateOf(context.imageLoader.memoryCache?.get(MemoryCache.Key(url)) != null)
    }
    var phase by remember(url) { mutableStateOf(GalleryImageLoadPhase()) }
    val cover = remember(url, previews) {
        ImageViewerSource.cover(previews) { context.imageLoader.memoryCache?.get(MemoryCache.Key(it)) != null }
    }
    val skipsDisk = secure || previews.isEmpty()
    var fallback by remember(url, previews, secure) { mutableStateOf(OriginalFallback(cover, diskRead = skipsDisk)) }
    LaunchedEffect(phase.isFailed, fallback) {
        if (!phase.isFailed || !fallback.wantsDisk) return@LaunchedEffect
        val untried = previews.filter { it != fallback.url }
        val held = withContext(Dispatchers.IO) { ImageViewerSource.cover(untried, context.imageLoader::holdsOnDisk) }
        fallback = OriginalFallback(held, diskRead = true)
    }
    val canRenderBlurredBackdrop = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val mount = remember(url, thumbnailUrl, isFullDisplayed, canRenderBlurredBackdrop) {
        ImageViewerSource.resolve(
            fullUrl = url,
            thumbnailUrl = thumbnailUrl,
            isFullResident = isFullDisplayed,
            canRenderBlurredBackdrop = canRenderBlurredBackdrop,
        )
    }

    var scale by remember { mutableFloatStateOf(ImageViewerTransform.MIN_SCALE) }
    var offsetX by remember { mutableFloatStateOf(0f) }
    var offsetY by remember { mutableFloatStateOf(0f) }
    val dragY = remember { Animatable(0f) }
    val latestOnZoomChanged by rememberUpdatedState(onZoomChanged)
    val latestOnTap by rememberUpdatedState(onTap)
    val latestOnLongPress by rememberUpdatedState(onLongPress)
    val latestOnDragProgress by rememberUpdatedState(onDragProgress)
    val latestOnDismiss by rememberUpdatedState(onDismiss)
    val reduceMotion = LocalReduceMotion.current
    val dragStartPx = with(density) { FullscreenVideoGestures.DRAG_START_DISTANCE.dp.toPx() }

    LaunchedEffect(isActive) {
        if (isActive) return@LaunchedEffect
        scale = ImageViewerTransform.MIN_SCALE
        offsetX = 0f
        offsetY = 0f
        dragY.snapTo(0f)
    }

    fun settleDrag(travelPx: Float, velocityPxPerSecond: Float) {
        val travelDp = with(density) { travelPx.toDp().value }
        val velocityDp = with(density) { velocityPxPerSecond.toDp().value }
        when (ImageViewerDismissLaw.outcome(travelDp, velocityDp, scale)) {
            ImageViewerDismissOutcome.Dismiss -> latestOnDismiss()
            ImageViewerDismissOutcome.SpringBack -> scope.launch {
                latestOnDragProgress(0f)
                if (reduceMotion) dragY.snapTo(0f) else dragY.animateTo(0f, MeeshyMotion.springDefault())
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                detectTapGestures(
                    onTap = { latestOnTap() },
                    onLongPress = { latestOnLongPress?.invoke() },
                    onDoubleTap = {
                        offsetX = 0f
                        offsetY = 0f
                        scale = ImageViewerTransform.clampScale(ImageViewerTransform.doubleTapTarget(scale))
                        latestOnZoomChanged(scale > ImageViewerTransform.MIN_SCALE)
                    },
                )
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    var mode = PageGesture.Undecided
                    var travel = Offset.Zero
                    var dragPx = 0f
                    val velocity = VelocityTracker()
                    while (true) {
                        val event = awaitPointerEvent()
                        event.changes.forEach { velocity.addPointerInputChange(it) }
                        if (event.changes.none { it.pressed }) break
                        val pan = event.calculatePan()
                        val zoom = event.calculateZoom()
                        if (mode == PageGesture.Undecided) {
                            travel += pan
                            val pointers = event.changes.count { it.pressed }
                            mode = when {
                                pointers > 1 || !ImageViewerTransform.dismissDragEnabled(scale) -> PageGesture.Transform
                                abs(travel.y) > dragStartPx && abs(travel.y) > abs(travel.x) -> PageGesture.DismissDrag
                                abs(travel.x) > viewConfiguration.touchSlop -> PageGesture.Released
                                else -> PageGesture.Undecided
                            }
                            if (mode == PageGesture.DismissDrag) dragPx = travel.y - pan.y
                        }
                        when (mode) {
                            PageGesture.Transform -> {
                                val newScale = ImageViewerTransform.clampScale(scale * zoom)
                                scale = newScale
                                offsetX = ImageViewerTransform.clampOffset(offsetX + pan.x, size.width.toFloat(), newScale)
                                offsetY = ImageViewerTransform.clampOffset(offsetY + pan.y, size.height.toFloat(), newScale)
                                latestOnZoomChanged(newScale > ImageViewerTransform.MIN_SCALE)
                                event.changes.forEach { it.consume() }
                            }
                            PageGesture.DismissDrag -> {
                                dragPx += pan.y
                                val follow = dragPx
                                scope.launch { dragY.snapTo(follow) }
                                latestOnDragProgress(ImageViewerDismissLaw.progress(with(density) { follow.toDp().value }))
                                event.changes.forEach { it.consume() }
                            }
                            PageGesture.Released -> break
                            PageGesture.Undecided -> Unit
                        }
                    }
                    if (mode == PageGesture.DismissDrag) settleDrag(dragPx, velocity.calculateVelocity().y)
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        when {
            mount == null -> MediaUnavailableState(onRetry = null)
            phase.isFailed && fallback.isMissing -> MediaUnavailableState(
                onRetry = {
                    fallback = OriginalFallback(url = null, diskRead = skipsDisk)
                    phase = phase.retried()
                },
            )
            else -> {
                mount.backdropUrl?.let { backdropUrl ->
                    AsyncImage(
                        model = backdropUrl,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxSize()
                            .blur(BACKDROP_BLUR_RADIUS),
                    )
                }
                val attempt = phase.attempt
                val shown = fallback.url?.takeIf { phase.isFailed } ?: mount.fullUrl
                val request = remember(shown, attempt) {
                    ImageRequest.Builder(context)
                        .data(shown)
                        .placeholderMemoryCacheKey(cover)
                        .apply {
                            if (secure) diskCachePolicy(CachePolicy.DISABLED)
                            if (shown != mount.fullUrl) networkCachePolicy(CachePolicy.DISABLED)
                        }
                        .setParameter(RETRY_PARAMETER, attempt, memoryCacheKey = null)
                        .build()
                }
                AsyncImage(
                    model = request,
                    contentDescription = altText ?: stringResource(R.string.bubble_image_description),
                    contentScale = ContentScale.Fit,
                    onState = { state ->
                        when (state) {
                            is AsyncImagePainter.State.Success -> isFullDisplayed = shown == mount.fullUrl
                            is AsyncImagePainter.State.Loading -> isFullDisplayed = false
                            is AsyncImagePainter.State.Error -> {
                                if (shown == mount.fullUrl) {
                                    phase = phase.failed(attempt)
                                } else {
                                    fallback = fallback.copy(isUnreadable = true)
                                }
                            }
                            else -> Unit
                        }
                    },
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            translationX = offsetX
                            translationY = offsetY + dragY.value
                        },
                )
            }
        }
    }
}

/** Ce que l'appareil tient à la place d'un original qui n'arrive pas : la mémoire d'abord, puis le disque, lu une seule fois. */
private data class OriginalFallback(val url: String?, val diskRead: Boolean, val isUnreadable: Boolean = false) {
    private val hasNothing: Boolean get() = url == null || isUnreadable
    val wantsDisk: Boolean get() = hasNothing && !diskRead
    val isMissing: Boolean get() = hasNothing && diskRead
}

private const val RETRY_PARAMETER = "meeshy.viewer.attempt"
