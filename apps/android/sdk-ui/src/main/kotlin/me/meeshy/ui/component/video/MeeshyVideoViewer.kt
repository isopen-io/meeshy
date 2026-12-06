package me.meeshy.ui.component.video

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.fullscreen.FullscreenChromeState
import me.meeshy.sdk.model.fullscreen.FullscreenVideoGestures
import me.meeshy.sdk.model.fullscreen.VideoStageLaw
import me.meeshy.sdk.model.playback.PipAspect
import me.meeshy.sdk.model.playback.VideoPresentation
import me.meeshy.ui.R
import me.meeshy.ui.component.chrome.FullscreenTopBar
import me.meeshy.ui.component.fullscreen.FullscreenChromeButton
import me.meeshy.ui.component.fullscreen.FullscreenChromeDimens
import me.meeshy.ui.component.fullscreen.FullscreenChromeVisibility
import me.meeshy.ui.component.fullscreen.FullscreenScrims
import me.meeshy.ui.component.viewer.ImageViewerExit
import me.meeshy.ui.component.viewer.ImageViewerMenuHost
import me.meeshy.ui.component.viewer.ImageViewerMoreButton
import me.meeshy.ui.component.viewer.ViewerWindowCoversBars
import me.meeshy.ui.component.viewer.asExit
import me.meeshy.ui.component.viewer.asMenuAction
import me.meeshy.ui.component.viewer.rememberImageViewerMenu
import me.meeshy.ui.component.viewer.ViewerDialog
import me.meeshy.ui.component.viewer.ViewerExitNotice
import me.meeshy.ui.component.viewer.ViewerExitNoticeCapsule
import me.meeshy.ui.component.viewer.viewerDialogProperties
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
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
 * trois secondes de lecture ([VideoStageChromeAutoHide]) — jamais pendant un glissement, tant que la vidéo charge, ni sous
 * un lecteur d'écran.
 *
 * Un glissement vers le bas au-delà du seuil de [FullscreenVideoGestures] ferme la vidéo, comme la visionneuse d'images ;
 * en deçà, elle revient en ressort. Le menu ⋯ porte les [exits] que l'hôte lui confie (Enregistrer, Partager —
 * #13915) et lui rend celle qu'on touche ; sans sortie, pas de menu.
 *
 * Le bouton du son, en haut, coupe et rend le son de la vidéo ; coupé, il s'annonce « sélectionné ». Au bout, la vidéo
 * s'arrête au début, en pause, commandes montrées : elle ne reboucle pas. [isBusy] : une sortie est en cours, le menu ⋯
 * le montre ; son résultat ([notice]) se dit dans une capsule sous ce menu, chrome effacé ou non.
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
    isBusy: Boolean = false,
    notice: ViewerExitNotice? = null,
) {
    ViewerDialog(
        onDismissRequest = onDismiss,
        properties = viewerDialogProperties(secure),
    ) {
        ViewerWindowCoversBars()
        val stage = rememberVideoStageState()
        val menu = rememberImageViewerMenu()
        var chrome by remember { mutableStateOf(FullscreenChromeState.Initial) }
        val pip = rememberVideoPictureInPicture(
            presentation = VideoPresentation.FULLSCREEN,
            isProtected = secure,
            player = stage.handle,
            fallback = PipAspect.LANDSCAPE,
            onWindowClosed = {
                stage.paused = true
                chrome = chrome.revealing()
            },
        )
        val dragging by remember(stage) { derivedStateOf { VideoStageLaw.isDragging(stage.dragY.value) } }
        val chromeShown = VideoStageLaw.chromeShown(chrome.showsChrome, pip.inPip, dragging)
        val density = LocalDensity.current
        val leave: () -> Unit = this::dismiss
        val dismissDistancePx = with(density) { FullscreenVideoGestures.DISMISS_DISTANCE.dp.toPx() }

        VideoStageChromeAutoHide(state = stage, chrome = chrome, onAutoHide = { chrome = chrome.autoHiding() }, isActive = !pip.inPip)

        Box(
            modifier = Modifier
                .fillMaxSize()
                .drawBehind {
                    val fade = STAGE_FADE_ON_DRAG * VideoStageLaw.dragFraction(stage.dragY.value, dismissDistancePx)
                    drawRect(MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = 1f - fade))
                },
            contentAlignment = Alignment.Center,
        ) {
            VideoViewerStage(
                state = stage,
                mediaUrl = mediaUrl,
                onTapMedia = { chrome = chrome.tappingMedia() },
                onControlsWanted = { chrome = chrome.revealing() },
                onDismiss = leave,
                secure = secure,
                showsCenter = !pip.inPip,
            )
            FullscreenScrims(
                topInset = WindowInsets.statusBars.asPaddingValues().calculateTopPadding(),
                chromeVisible = chromeShown,
            )
            FullscreenChromeVisibility(
                visible = chromeShown,
                onReveal = { chrome = chrome.revealing() },
                modifier = Modifier.fillMaxSize(),
            ) {
                FullscreenTopBar(
                    onClose = leave,
                    modifier = Modifier.align(Alignment.TopCenter),
                    trailing = {
                        VideoStageSoundButton(stage)
                        if (pip.offersButton) {
                            FullscreenChromeButton(
                                icon = MeeshyIcons.PictureInPicture,
                                label = stringResource(R.string.media_video_pip_enter),
                                onClick = pip.enter,
                            )
                        }
                        if (exits.isNotEmpty()) ImageViewerMoreButton(menu = menu, isBusy = isBusy)
                    },
                )
                VideoStageTrack(
                    state = stage,
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
                )
            }
            if (!pip.inPip) {
                ViewerExitNoticeCapsule(
                    notice = notice,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .statusBarsPadding()
                        .padding(
                            top = FullscreenChromeDimens.topInset + FullscreenChromeDimens.tapTarget + MeeshySpacing.sm,
                            end = FullscreenChromeDimens.edgeInset,
                        ),
                )
            }
            ImageViewerMenuHost(
                menu = menu,
                entries = exits.map { it.asMenuAction() },
                onSelect = { action -> action.asExit()?.let(onExit) },
            )
        }
    }
}

/** How much of the black stage fades while a swipe down follows the finger (as the image viewer). */
private const val STAGE_FADE_ON_DRAG = 0.6f
