package me.meeshy.app.chat.appearance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import coil.request.ImageRequest
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.model.appearance.ConversationBackgroundPhotoVerdict
import me.meeshy.sdk.model.appearance.ConversationBackgroundResolution
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.rememberPowerSaver
import me.meeshy.ui.component.chrome.rememberReduceTransparency
import me.meeshy.ui.component.video.ReelVideoSurface
import me.meeshy.ui.theme.MeeshyTheme

/** La photo d'un fond. Une pièce disparue ou refusée (403/404/410) rend le fond du type ; une panne passagère garde la couche. */
@Composable
internal fun ConversationPhotoLayer(
    photo: ConversationBackgroundResolution.Photo,
    host: ConversationAppearanceHost,
    modifier: Modifier,
    drift: ThreadBackdropDrift?,
) {
    val source = remember(photo.attachmentId) { host.photoSource(photo.attachmentId) }
    var gone by remember(photo.attachmentId) { mutableStateOf(false) }
    if (gone) {
        ConversationBackgroundPaint(host.fallbackResolution, host, drift)
        return
    }
    BackgroundFileFrame(photo, modifier) { BackgroundFileImage(source, host, photo.blur) { gone = true } }
}

/**
 * La vidéo d'un fond (#26356) : muette et en boucle, par-dessus son image fixe, qui tient la place tant que le film n'est
 * pas sur l'appareil ou qu'il ne se lit pas. UN lecteur, en pause hors premier plan et rendu en quittant le fil ; muet, il
 * ne touche jamais au focus audio. Une vignette absente ne dit rien de la pièce : la passerelle tranche.
 */
@Composable
internal fun ConversationVideoLayer(
    video: ConversationBackgroundResolution.Video,
    host: ConversationAppearanceHost,
    modifier: Modifier,
    drift: ThreadBackdropDrift?,
) {
    val films = host.films
    val source = remember(video.attachmentId) { host.photoSource(video.attachmentId) }
    val film by remember(films, source) { films?.film(video.attachmentId, source) ?: flowOf(BackgroundFilm.Still) }
        .collectAsStateWithLifecycle(BackgroundFilm.Still)
    val dataSaver by remember(films) { films?.dataSaver ?: flowOf(false) }.collectAsStateWithLifecycle(false)
    val plays = ConversationBackgroundResolution.playsVideo(LocalReduceMotion.current, rememberPowerSaver(), dataSaver)
    var stillMissing by remember(video.attachmentId) { mutableStateOf(source.still == null) }
    var unplayable by remember(film) { mutableStateOf(false) }
    var gone by remember(video.attachmentId) { mutableStateOf(false) }
    LaunchedEffect(films, stillMissing) {
        if (stillMissing && films?.isGone(video.attachmentId) == true) gone = true
    }
    if (gone || film == BackgroundFilm.Gone) {
        ConversationBackgroundPaint(host.fallbackResolution, host, drift)
        return
    }
    BackgroundFileFrame(video, modifier) {
        source.still?.takeUnless { stillMissing }?.let { still -> BackgroundFileImage(still, host, video.blur) { stillMissing = true } }
        (film as? BackgroundFilm.Ready)?.takeUnless { unplayable }?.let { ready ->
            ReelVideoSurface(
                mediaUrl = ready.address,
                isActive = plays,
                rewindWhenInactive = false,
                modifier = Modifier.fillMaxSize().blur(video.blur.dp, BlurredEdgeTreatment.Unbounded),
                muted = true,
                textured = true,
                onPlaybackError = { unplayable = true },
            )
        }
    }
}

/** Le fichier entre la couleur du thème et son voile, à laquelle « Réduire la transparence » donne un plancher. */
@Composable
private fun BackgroundFileFrame(media: ConversationBackgroundResolution.Media, modifier: Modifier, file: @Composable BoxScope.() -> Unit) {
    val backdrop = MeeshyTheme.tokens.backgroundPrimary
    val veil = ConversationBackgroundResolution.effectiveVeil(media.veil, reduceTransparency = rememberReduceTransparency())
    Box(modifier.background(backdrop).clipToBounds()) {
        file()
        Box(Modifier.fillMaxSize().background(backdrop.copy(alpha = veil.toFloat())))
    }
}

/** L'image d'une pièce. Refusée sous l'adresse connue, qui a pu échoir, elle se redemande UNE fois par la route de la pièce. */
@Composable
private fun BackgroundFileImage(source: BackgroundPhotoSource, host: ConversationAppearanceHost, blur: Int, onGone: () -> Unit) {
    val context = LocalContext.current
    var asked by remember(source) { mutableStateOf(source) }
    val request = remember(asked) {
        ImageRequest.Builder(context).data(asked.fullUrl).apply {
            host.photoHeaders(asked).forEach { (name, value) -> addHeader(name, value) }
        }.build()
    }
    AsyncImage(
        model = request,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        onError = { error ->
            val status = (error.result.throwable as? coil.network.HttpException)?.response?.code
            if (ConversationBackgroundPhotoVerdict.of(status) == ConversationBackgroundPhotoVerdict.GONE) {
                asked.byIdentity?.let { asked = it } ?: onGone()
            }
        },
        modifier = Modifier.fillMaxSize().blur(blur.dp, BlurredEdgeTreatment.Unbounded),
    )
}
