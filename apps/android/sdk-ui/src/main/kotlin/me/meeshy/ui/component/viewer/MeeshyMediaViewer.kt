package me.meeshy.ui.component.viewer

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import coil.compose.AsyncImage
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.GalleryPage
import me.meeshy.sdk.model.GalleryPageKind
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.SocialMediaGallery
import me.meeshy.sdk.model.fullscreen.FullscreenChromeState
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MediaPieceActionLaw
import me.meeshy.sdk.model.piece.MediaPieceOffers
import me.meeshy.ui.R
import me.meeshy.ui.component.fullscreen.FullscreenChromeDimens
import me.meeshy.ui.component.fullscreen.FullscreenChromeVisibility
import me.meeshy.ui.component.fullscreen.FullscreenScrims
import me.meeshy.ui.component.fullscreen.MediaPieceRail
import me.meeshy.ui.component.fullscreen.MediaPieceRailState
import me.meeshy.ui.component.kernel.rememberKernelLinkKeep
import me.meeshy.ui.component.video.VideoStageChromeAutoHide
import me.meeshy.ui.component.video.VideoStageSoundButton
import me.meeshy.ui.component.video.VideoStageTrack
import me.meeshy.ui.component.video.VideoViewerStage
import me.meeshy.ui.component.video.rememberVideoStageState
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **LE plein écran des médias sociaux** — fil, détail, commentaire et reel l'ouvrent avec la MÊME composition
 * ([SocialMediaGallery], un site unique côté modèle). Fond noir, glisser horizontal entre les pages typées :
 * image (zoom, glisser vers le bas pour fermer), vidéo (la scène de la vidéo plein écran : lecture/pause cerclée de
 * l'avancement, piste, son en haut comme la vidéo d'un message, chrome qui s'efface après trois secondes de lecture,
 * glisser vers le bas pour fermer, aucune boucle) ou scène ([scenePage], l'emplacement que le lot de
 * scène branche ; sans lui, la vignette). En pied : l'auteur de la page, sa légende servie par le Prisme (repliable,
 * « Développer »), puis la pellicule soulignée de l'[accent].
 *
 * [onCommentMedia] émet la page dont on veut parler à l'hôte (qui en tire la citation `postMediaId`) ; le bouton n'est
 * offert que si [canCommentMedia] l'accepte — un média de commentaire ne se cite pas. Il ouvre la colonne d'actions, la
 * même que celle d'une photo de conversation ([MediaPieceActionLaw.actions], #25206) : Répondre, Enregistrer, Kernel.
 *
 * [kernelMark] rend le lien que la page garde au Kernel (#26059) : « Ajouter au Kernel » suit alors « Enregistrer ».
 */
@Composable
public fun MeeshyMediaViewer(
    gallery: SocialMediaGallery,
    initialIndex: Int,
    accent: Color,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    timestampFor: (GalleryPage) -> String? = { it.attribution.createdAtIso },
    canCommentMedia: (GalleryPage) -> Boolean = { false },
    onCommentMedia: ((GalleryPage) -> Unit)? = null,
    scenePage: (@Composable BoxScope.(page: GalleryPage, isActive: Boolean) -> Unit)? = null,
    onImageSaved: ((Result<Unit>) -> Unit)? = null,
    kernelMark: (GalleryPage) -> KernelLinkMark? = { null },
) {
    if (gallery.isEmpty) return
    ViewerDialog(onDismissRequest = onDismiss, properties = viewerDialogProperties(secure = false)) {
        MediaViewerContent(
            gallery = gallery,
            initialIndex = initialIndex,
            accent = accent,
            onDismiss = this::dismiss,
            modifier = modifier,
            timestampFor = timestampFor,
            canCommentMedia = canCommentMedia,
            onCommentMedia = onCommentMedia,
            scenePage = scenePage,
            onImageSaved = onImageSaved,
            kernelMark = kernelMark,
        )
    }
}

@Composable
internal fun MediaViewerContent(
    gallery: SocialMediaGallery,
    initialIndex: Int,
    accent: Color,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    timestampFor: (GalleryPage) -> String? = { it.attribution.createdAtIso },
    canCommentMedia: (GalleryPage) -> Boolean = { false },
    onCommentMedia: ((GalleryPage) -> Unit)? = null,
    scenePage: (@Composable BoxScope.(page: GalleryPage, isActive: Boolean) -> Unit)? = null,
    onImageSaved: ((Result<Unit>) -> Unit)? = null,
    kernelMark: (GalleryPage) -> KernelLinkMark? = { null },
) {
    val pages = gallery.pages
    val pagerState = rememberPagerState(initialPage = initialIndex.coerceIn(0, pages.lastIndex), pageCount = { pages.size })
    var zoomed by rememberSaveable { mutableStateOf(false) }
    var chrome by remember { mutableStateOf(FullscreenChromeState.Initial) }
    var dragProgress by remember { mutableFloatStateOf(0f) }
    var busy by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val shareTitle = stringResource(R.string.viewer_share_outside)
    val menu = rememberImageViewerMenu()

    SystemBarsForViewer(immersive = !chrome.showsChrome)
    LaunchedEffect(pagerState) {
        snapshotFlow { pagerState.settledPage }.drop(1).collect {
            haptics.light()
            chrome = chrome.turningPage()
            zoomed = false
        }
    }

    val page = pages[pagerState.settledPage.coerceIn(0, pages.lastIndex)]
    val videoStage = rememberVideoStageState(key = page.id)
    val showsVideoControls = page.kind == GalleryPageKind.VIDEO && page.url != null
    VideoStageChromeAutoHide(
        state = videoStage,
        chrome = chrome,
        onAutoHide = { chrome = chrome.autoHiding() },
        isActive = showsVideoControls && dragProgress == 0f,
    )
    val exits = ImageViewerExits.offered(
        isExportable = page.isExportable,
        canSave = onImageSaved != null && GalleryImageSaver.isSupported,
        canShare = true,
    )
    val keepPage = rememberKernelLinkKeep(kernelMark(page))
    val pieceOffers = MediaPieceOffers(
        reply = onCommentMedia != null && canCommentMedia(page),
        save = ImageViewerExit.Save in exits,
        keepInKernel = keepPage != null,
        share = ImageViewerExit.Share in exits,
    )
    val menuEntries = MediaPieceActionLaw.overflow(pieceOffers)
    fun runExit(exit: ImageViewerExit) {
        val url = page.url ?: return
        if (busy) return
        busy = true
        scope.launch {
            when (exit) {
                ImageViewerExit.Save -> GalleryImageSaver.save(context, url, mimeHint = page.saveMimeHint).also { busy = false; onImageSaved?.invoke(it) }
                ImageViewerExit.Share -> GalleryMediaSharer.share(context, url, shareTitle).also { busy = false; if (it.isFailure) haptics.error() }
            }
        }
    }

    fun runAction(action: MediaPieceAction) {
        when (action) {
            MediaPieceAction.REPLY -> onCommentMedia?.invoke(page)
            // La feuille du Kernel se présente sous la visionneuse : celle-ci se referme pour la laisser voir.
            MediaPieceAction.KEEP_IN_KERNEL -> keepPage?.let { keep ->
                keep()
                onDismiss()
            }
            else -> action.asExit()?.let(::runExit)
        }
    }

    Box(modifier = modifier.fillMaxSize().background(Color.Black.copy(alpha = 1f - STAGE_FADE_ON_DRAG * dragProgress))) {
        HorizontalPager(
            state = pagerState,
            userScrollEnabled = !zoomed,
            flingBehavior = rememberPagerSwipeCommitFling(pagerState),
            key = { pages[it].id },
            modifier = Modifier.fillMaxSize(),
        ) { index ->
            val item = pages[index]
            val active = index == pagerState.settledPage
            when (item.kind) {
                GalleryPageKind.IMAGE -> ZoomableImagePage(
                    url = item.url.orEmpty(),
                    thumbnailUrl = item.thumbnailUrl,
                    altText = item.alt,
                    isActive = active,
                    onZoomChanged = { z -> if (index == pagerState.settledPage) zoomed = z },
                    onTap = { chrome = chrome.tappingMedia() },
                    onDragProgress = { dragProgress = it },
                    onDismiss = onDismiss,
                )
                GalleryPageKind.VIDEO -> Box(Modifier.fillMaxSize()) {
                    if (active && item.url != null) {
                        VideoViewerStage(
                            state = videoStage,
                            mediaUrl = item.url.orEmpty(),
                            onTapMedia = { chrome = chrome.tappingMedia() },
                            onControlsWanted = { chrome = chrome.revealing() },
                            onDismiss = onDismiss,
                            onDragProgress = { dragProgress = it },
                        )
                    } else {
                        PosterPage(item)
                    }
                }
                GalleryPageKind.SCENE -> Box(Modifier.fillMaxSize()) {
                    if (scenePage != null) scenePage(item, active) else PosterPage(item)
                }
            }
        }

        val chromeVisible = chrome.showsChrome && dragProgress == 0f
        FullscreenScrims(topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding(), chromeVisible = chromeVisible)
        FullscreenChromeVisibility(visible = chromeVisible, onReveal = { chrome = chrome.revealing() }, modifier = Modifier.fillMaxSize()) {
            ImageViewerTopBar(
                onClose = onDismiss,
                menu = menu.takeIf { menuEntries.isNotEmpty() },
                isBusy = busy,
                modifier = Modifier.align(Alignment.TopCenter).statusBarsPadding(),
                trailing = { if (showsVideoControls) VideoStageSoundButton(videoStage) },
            )
            AnimatedVisibility(
                visible = !zoomed,
                enter = meeshyReducedFadeIn(),
                exit = meeshyReducedFadeOut(),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .statusBarsPadding()
                    .padding(top = FullscreenChromeDimens.topBarReserve)
                    .navigationBarsPadding(),
            ) {
                Column {
                    MediaPieceRail(
                        actions = MediaPieceActionLaw.actions(pieceOffers),
                        onAction = ::runAction,
                        modifier = Modifier
                            .align(Alignment.End)
                            .weight(1f, fill = false)
                            .padding(horizontal = FullscreenChromeDimens.edgeInset),
                        state = MediaPieceRailState(isBusy = busy),
                    )
                    if (showsVideoControls) {
                        VideoStageTrack(
                            state = videoStage,
                            modifier = Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
                        )
                    }
                    ImageViewerMetadataBlock(
                        author = page.attribution.name?.takeIf { it.isNotBlank() },
                        timestamp = timestampFor(page)?.takeIf { it.isNotBlank() },
                        caption = page.caption,
                        captionKey = page.id,
                        identity = page.attribution.name?.let { ImageViewerAuthor(userId = page.attribution.userId, avatarUrl = page.attribution.avatarUrl) },
                    )
                    MediaFilmstrip(
                        pages = pages,
                        current = pagerState.settledPage,
                        accent = accent,
                        onSelect = { target -> scope.launch { pagerState.animateScrollToPage(target) } },
                    )
                }
            }
        }
        ImageViewerMenuHost(
            menu = menu,
            entries = menuEntries,
            onSelect = ::runAction,
        )
    }
}

@Composable
private fun PosterPage(page: GalleryPage) {
    AsyncImage(
        model = page.thumbnailUrl ?: page.url.takeIf { page.kind == GalleryPageKind.IMAGE },
        contentDescription = page.alt,
        contentScale = ContentScale.Fit,
        modifier = Modifier.fillMaxSize(),
    )
}

private const val STAGE_FADE_ON_DRAG = 0.6f
