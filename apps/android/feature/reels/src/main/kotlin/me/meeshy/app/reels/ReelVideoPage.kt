package me.meeshy.app.reels

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import coil.compose.AsyncImage
import me.meeshy.sdk.model.ReelChromeState
import me.meeshy.sdk.model.ReelPosterPhase
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshySkeletonBox
import me.meeshy.ui.component.media.rememberThumbHashPainter
import me.meeshy.ui.component.video.ReelPlayerHandle
import me.meeshy.ui.component.video.ReelVideoSurface

/**
 * La page vidéo d'un réel : son fond (ThumbHash) dès la première composition, le poster dès qu'il est chargé, puis la
 * vidéo qui prend le relais — le poster s'efface en fondu (0,25 s ; coupe sèche sous « Réduire les animations »)
 * au PREMIER plan réellement lu, pas à l'ouverture du lecteur.
 *
 * **Cadrage.** La vidéo tient en entier dans la page (`fit`, iOS `resizeAspect`) posée sur son poster flouté
 * ([ReelVideoBackdrop], qui ne s'efface jamais) : un plan paysage n'a pas de bande noire, ses marges sont de l'image floutée, et rien du
 * plan n'est rogné — le choix du crop est réservé à la scène, qui compose son propre cadre.
 * La vidéo boucle (le moteur la rejoue) et ne joue que si [playing] : élue, révélée, hors appel, non pausée.
 */
@Composable
internal fun ReelVideoPage(
    posterUrl: String?,
    backdrop: ReelVideoBackdrop,
    mediaUrl: String,
    isElected: Boolean,
    loadsMedia: Boolean,
    muted: Boolean,
    playing: Boolean,
    onPlayer: (ReelPlayerHandle?) -> Unit,
    onAudioFocusLost: () -> Unit,
    onAudioFocusGained: () -> Unit,
    onAudioFocusLostForGood: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var cover by remember(mediaUrl) { mutableStateOf(ReelVideoCover()) }
    val phase = cover.phase(hasPoster = posterUrl != null)
    val reduceMotion = LocalReduceMotion.current
    val posterAlpha by animateFloatAsState(
        targetValue = if (phase == ReelPosterPhase.VIDEO) 0f else 1f,
        animationSpec = tween(durationMillis = if (reduceMotion) 0 else ReelChromeState.FADE_MILLIS),
        label = "reel-poster-fade",
    )
    val thumbHash = (backdrop as? ReelVideoBackdrop.ThumbHash)?.let { rememberThumbHashPainter(it.hash) }
    Box(modifier.fillMaxSize()) {
        ReelVideoBackdropLayer(backdrop, thumbHash)
        ReelVideoSurface(
            mediaUrl = mediaUrl,
            isActive = isElected,
            modifier = Modifier.fillMaxSize(),
            muted = muted,
            showsPicture = true,
            loads = loadsMedia,
            paused = !playing,
            onAudioFocusLost = onAudioFocusLost,
            onAudioFocusGained = onAudioFocusGained,
            onAudioFocusLostForGood = onAudioFocusLostForGood,
            onFirstFrame = { cover = cover.onFirstFrame() },
            onPlayer = { handle ->
                if (handle == null) cover = cover.onPlayerReleased()
                onPlayer(handle)
            },
            fit = true,
        )
        // Au-dessus de la surface tant qu'aucune image n'est lue : une `SurfaceView` vide perce la fenêtre
        // jusqu'au noir, le fond posé dessous n'y suffirait pas.
        if (posterAlpha > 0f) {
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = posterAlpha }) {
                ReelVideoBackdropLayer(backdrop, thumbHash)
                if (cover.showsShimmer(hasPoster = posterUrl != null, hasThumbHash = thumbHash != null)) {
                    MeeshySkeletonBox(Modifier.fillMaxSize(), shape = RectangleShape)
                }
                if (posterUrl != null) {
                    AsyncImage(
                        model = posterUrl,
                        contentDescription = null,
                        contentScale = ContentScale.Fit,
                        onSuccess = { cover = cover.onPosterLoaded() },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
        }
    }
}

/** Le fond sous la vidéo : le ThumbHash étiré et voilé comme sur iOS, sinon le poster flouté. */
@Composable
private fun ReelVideoBackdropLayer(backdrop: ReelVideoBackdrop, thumbHash: Painter?) {
    when (backdrop) {
        is ReelVideoBackdrop.ThumbHash -> thumbHash?.let { painter ->
            Image(
                painter = painter,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        scaleX = BACKDROP_SCALE
                        scaleY = BACKDROP_SCALE
                    },
            )
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = BACKDROP_VEIL)))
        }
        is ReelVideoBackdrop.BlurredPoster -> ReelBlurredFill(backdrop.url)
        ReelVideoBackdrop.None -> Unit
    }
}

private const val BACKDROP_SCALE = 1.18f
private const val BACKDROP_VEIL = 0.22f
