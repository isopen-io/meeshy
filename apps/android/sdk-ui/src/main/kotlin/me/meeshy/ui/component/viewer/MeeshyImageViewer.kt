package me.meeshy.ui.component.viewer

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import coil.request.CachePolicy
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import coil.imageLoader
import coil.request.ImageRequest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.sdk.model.fullscreen.FullscreenChromeState
import me.meeshy.sdk.model.fullscreen.FullscreenOverlay
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MediaPieceActionLaw
import me.meeshy.ui.component.fullscreen.FullscreenChromeDimens
import me.meeshy.ui.component.fullscreen.MediaPieceRail
import me.meeshy.ui.component.fullscreen.MediaPieceRailState
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.R
import me.meeshy.ui.component.fullscreen.FullscreenChromeVisibility
import me.meeshy.ui.component.fullscreen.FullscreenScrims
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/**
 * Fullscreen swipeable image viewer — port of iOS `ConversationMediaGalleryView` for images.
 *
 * - The black stage covers the whole screen, system bars included; in immersion (a tap on the
 *   media, [FullscreenChromeState.tappingMedia]) the chrome and the system bars leave.
 * - The chrome is the kit's: the close disc, the ⋯ menu ([MediaPieceActionLaw.overflow], iOS order: save, add to Kernel —
 *   #24445, when the host has the page's address in clear and the Kernel is there —, picture it, forward; share outside
 *   Meeshy only where the send sheet does not open, #25206 — absent for a protected page, [ImageViewerExits]) drawn inside the viewer ([ImageViewerMenuHost]), the readability
 *   scrims, then at the bottom the author line and the folding caption with, on their right, the column of [actions]
 *   (react, reply, forward, picture it, save, add to Kernel — [MediaPieceActionLaw.actions]), and the filmstrip that shows the position.
 * - React opens the emoji row in place; reply and picture it close the viewer to reach the composer or the workshop;
 *   forward lays its sheet over the viewer.
 * - Each page zooms up to ×5 and closes on a swipe down at rest ([ZoomableImagePage]); a page
 *   change gives a light haptic.
 */
@Composable
public fun MeeshyImageViewer(
    imageUrls: List<String>,
    initialIndex: Int,
    onDismiss: () -> Unit,
    captions: List<String?> = emptyList(),
    authors: List<String?> = emptyList(),
    /** Per page, the author's face (account + photo) for the live presence dot; a page past the end shows the name alone. */
    authorIdentities: List<ImageViewerAuthor?> = emptyList(),
    timestamps: List<String?> = emptyList(),
    /**
     * Per-page low-res thumbnail, positionally aligned with [imageUrls] (#3878) — the blurred
     * backdrop while the full image loads, and the filmstrip tile. Never the displayed sharp image.
     */
    thumbnailUrls: List<String?> = emptyList(),
    /**
     * Per page, the lighter forms of the image, sharpest first (#26656): the one the thread was showing covers the wait for
     * the original. Never the server thumbnail.
     */
    previewUrls: List<List<String>> = emptyList(),
    /** Per-page author-authored accessibility description (#6739, #6813), aligned with [imageUrls]. */
    altTexts: List<String?> = emptyList(),
    /**
     * Per page, whether the piece may leave Meeshy (save, share). A page past the end of this list
     * may leave; a `false` page (view-once, blurred) offers neither, and has no ⋯ menu unless it is [keepable].
     */
    exportable: List<Boolean> = emptyList(),
    /**
     * Per page, whether the piece may be kept in the Kernel: by default, what may leave. A photo opened from an end-to-end
     * message is keepable without being exportable (#24618).
     */
    keepable: List<Boolean> = exportable,
    onImageSaved: ((Result<Unit>) -> Unit)? = null,
    /** Un contenu protégé : fenêtre exclue des captures, aucune copie dans le cache disque d'images. */
    secure: Boolean = false,
    /** Réagir, Répondre, Transférer, Imager sur la page (#21926) ; `null` : aucune colonne, le menu ⋯ seul porte les sorties. */
    actions: ImageViewerActions? = null,
    /** Ce que l'hôte dit PAR-DESSUS la photo : cette fenêtre recouvre la sienne, un avancement ou un échec resterait caché dessous. */
    overlay: @Composable () -> Unit = {},
) {
    if (imageUrls.isEmpty()) return
    ViewerDialog(
        onDismissRequest = onDismiss,
        properties = viewerDialogProperties(secure),
    ) {
        val leave: () -> Unit = this::dismiss
        val pagerState = rememberPagerState(
            initialPage = initialIndex.coerceIn(0, imageUrls.lastIndex),
            pageCount = { imageUrls.size },
        )
        var currentPageZoomed by rememberSaveable { mutableStateOf(false) }
        var chrome by remember { mutableStateOf(FullscreenChromeState.Initial) }
        var dragProgress by remember { mutableFloatStateOf(0f) }
        var busy by remember { mutableStateOf(false) }
        val menu = rememberImageViewerMenu()
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val haptics = rememberMeeshyHaptics()
        val kernelKeep = LocalKernelKeep.current
        val kernelOffered = kernelKeepOffered()
        val shareTitle = stringResource(R.string.viewer_share_outside)
        val positionLabel = stringResource(R.string.viewer_position, pagerState.settledPage + 1, imageUrls.size)

        SystemBarsForViewer(immersive = chrome.isImmersive)

        LaunchedEffect(pagerState.settledPage, imageUrls) {
            val loader = context.imageLoader
            ImageViewerPrefetch.neighbors(currentIndex = pagerState.settledPage, total = imageUrls.size)
                .forEach { index -> loader.enqueue(
                    ImageRequest.Builder(context).data(imageUrls[index])
                        .apply { if (secure) diskCachePolicy(CachePolicy.DISABLED) }
                        .build(),
                ) }
        }
        LaunchedEffect(pagerState) {
            snapshotFlow { pagerState.settledPage }.drop(1).collect {
                haptics.light()
                chrome = chrome.turningPage()
            }
        }

        val page = pagerState.settledPage
        val exits = ImageViewerExits.offered(
            isExportable = ImageViewerExits.isExportable(exportable, page),
            canSave = onImageSaved != null && GalleryImageSaver.isSupported,
            canShare = true,
        )
        // Le geste de fermeture recompose cette portée à chaque image (dragProgress) : la loi de la page ne se rejuge
        // que si la page, l'hôte ou le Kernel changent (relecture 2 de la PR #24615).
        val offer = remember(actions, page) { actions?.offer(page) ?: AudioFullscreenOffer.None }
        val canSave = ImageViewerExit.Save in exits
        val pageKeepable = keepable.getOrElse(page) { true }
        val keepRequest = remember(actions, page, kernelOffered, pageKeepable) {
            actions?.takeIf { kernelOffered && pageKeepable }?.kernelKeepRequest(page)
        }
        val pieceOffers = offer.pieceOffers(save = canSave, keepInKernel = keepRequest != null, share = ImageViewerExit.Share in exits)
        val railActions = if (actions == null) emptyList() else MediaPieceActionLaw.actions(pieceOffers)
        val menuEntries = MediaPieceActionLaw.overflow(pieceOffers)
        val reactionsOpen = chrome.isOpen(FullscreenOverlay.Reactions) && offer.react
        fun runExit(exit: ImageViewerExit) {
            if (busy) return
            busy = true
            val url = imageUrls[pagerState.settledPage]
            scope.launch {
                when (exit) {
                    ImageViewerExit.Save -> {
                        val result = GalleryImageSaver.save(context, url)
                        busy = false
                        onImageSaved?.invoke(result)
                    }
                    ImageViewerExit.Share -> {
                        val result = GalleryMediaSharer.share(context, url, shareTitle)
                        busy = false
                        if (result.isFailure) haptics.error()
                    }
                }
            }
        }

        fun runAction(action: MediaPieceAction) {
            val host = actions
            when (action) {
                MediaPieceAction.REACT -> {
                    haptics.light()
                    chrome = chrome.toggling(FullscreenOverlay.Reactions)
                }
                MediaPieceAction.REPLY -> if (host != null) {
                    haptics.light()
                    host.reply(page)
                    leave()
                }
                MediaPieceAction.FORWARD -> host?.forward(page)
                MediaPieceAction.IMAGER -> if (host != null) {
                    host.imager(page)
                    leave()
                }
                MediaPieceAction.SAVE, MediaPieceAction.SHARE -> action.asExit()?.let(::runExit)
                MediaPieceAction.POST_IT -> Unit
                // La feuille du Kernel se présente sous la visionneuse : celle-ci se referme pour la laisser voir.
                MediaPieceAction.KEEP_IN_KERNEL -> keepRequest?.let { request ->
                    kernelKeep.keep(listOf(request))
                    leave()
                }
            }
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 1f - STAGE_FADE_ON_DRAG * dragProgress)),
        ) {
            HorizontalPager(
                state = pagerState,
                userScrollEnabled = !currentPageZoomed,
                flingBehavior = rememberPagerSwipeCommitFling(pagerState),
                modifier = Modifier
                    .fillMaxSize()
                    .semantics { stateDescription = positionLabel },
            ) { index ->
                ZoomableImagePage(
                    url = imageUrls[index],
                    thumbnailUrl = thumbnailUrls.getOrNull(index),
                    previews = previewUrls.getOrNull(index).orEmpty(),
                    altText = altTexts.getOrNull(index)?.takeIf { it.isNotBlank() },
                    isActive = index == pagerState.settledPage,
                    onZoomChanged = { zoomed -> if (index == pagerState.settledPage) currentPageZoomed = zoomed },
                    onTap = { chrome = chrome.tappingMedia() },
                    onDragProgress = { dragProgress = it },
                    onDismiss = leave,
                    secure = secure,
                    onLongPress = {
                        if (menuEntries.isNotEmpty()) {
                            chrome = chrome.revealing()
                            menu.isOpen = true
                        }
                    },
                )
            }

            val chromeVisible = chrome.showsChrome && dragProgress == 0f
            FullscreenScrims(
                topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding(),
                chromeVisible = chromeVisible,
            )
            FullscreenChromeVisibility(
                visible = chromeVisible,
                onReveal = { chrome = chrome.revealing() },
                modifier = Modifier.fillMaxSize(),
            ) {
                ImageViewerTopBar(
                    onClose = leave,
                    menu = menu.takeIf { menuEntries.isNotEmpty() },
                    isBusy = busy,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .statusBarsPadding(),
                )
                AnimatedVisibility(
                    visible = !currentPageZoomed,
                    enter = meeshyReducedFadeIn(),
                    exit = meeshyReducedFadeOut(),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .statusBarsPadding()
                        .padding(top = FullscreenChromeDimens.topBarReserve)
                        .navigationBarsPadding(),
                ) {
                    Column {
                        Row(verticalAlignment = Alignment.Bottom, modifier = Modifier.weight(1f, fill = false)) {
                            Box(Modifier.weight(1f)) {
                                ImageViewerMetadataBlock(
                                    author = authors.getOrNull(page)?.takeIf { it.isNotBlank() },
                                    timestamp = timestamps.getOrNull(page)?.takeIf { it.isNotBlank() },
                                    caption = captions.getOrNull(page)?.takeIf { it.isNotBlank() },
                                    captionKey = page,
                                    identity = authorIdentities.getOrNull(page),
                                )
                            }
                            AnimatedVisibility(
                                visible = !reactionsOpen,
                                enter = meeshyReducedFadeIn(),
                                exit = meeshyReducedFadeOut(),
                            ) {
                                MediaPieceRail(
                                    actions = railActions,
                                    onAction = ::runAction,
                                    modifier = Modifier.padding(end = FullscreenChromeDimens.edgeInset, bottom = MeeshySpacing.sm),
                                    state = MediaPieceRailState(reactionsOpen, isBusy = busy, replyHint = R.string.media_reply_a11y_thread),
                                )
                            }
                        }
                        ImageViewerFilmstrip(
                            thumbnails = imageUrls.indices.map { thumbnailUrls.getOrNull(it) ?: imageUrls[it] },
                            current = page,
                            onSelect = { target -> scope.launch { pagerState.animateScrollToPage(target) } },
                        )
                    }
                }
            }
            if (actions != null) {
                ImageViewerReactionStrip(
                    visible = reactionsOpen && dragProgress == 0f,
                    quickEmojis = actions.quickReactions(),
                    ownReactions = actions.ownReactions(page),
                    onReact = { emoji ->
                        actions.react(page, emoji)
                        haptics.success()
                        chrome = chrome.closingOverlay()
                    },
                )
            }
            ImageViewerMenuHost(menu = menu, entries = menuEntries, onSelect = ::runAction)
            overlay()
        }
    }
}

/** How much of the black stage fades while a swipe down follows the finger. */
private const val STAGE_FADE_ON_DRAG = 0.6f

/**
 * The viewer's own window draws under the system bars (light glyphs on the black stage) and hides
 * them in immersion — iOS hands the whole height to the media.
 */
@Composable
internal fun SystemBarsForViewer(immersive: Boolean) {
    ViewerWindowCoversBars()
    val view = LocalView.current
    val window = (view.parent as? DialogWindowProvider)?.window ?: return
    LaunchedEffect(window, immersive) {
        val controller = WindowCompat.getInsetsController(window, view)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (immersive) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
}
