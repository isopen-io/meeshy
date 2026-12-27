package me.meeshy.ui.sticker

import android.os.Build
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import coil.compose.AsyncImage
import coil.decode.BitmapFactoryDecoder
import coil.decode.GifDecoder
import coil.decode.ImageDecoderDecoder
import coil.request.CachePolicy
import coil.request.ImageRequest
import java.nio.ByteBuffer
import me.meeshy.sdk.integrations.ProviderMediaResolving
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion

/** Ce qui résout les GIF et stickers de fournisseur, posé par `:app` à la racine ; sans lui, la carte titrée. */
public val LocalProviderMedia: ProvidableCompositionLocal<ProviderMediaResolving?> = staticCompositionLocalOf { null }

private sealed interface ProviderMediaPhase {
    data object Pending : ProviderMediaPhase
    data object Missing : ProviderMediaPhase
    class Loaded(val bytes: ByteArray) : ProviderMediaPhase
}

/**
 * **Un GIF ou un sticker de fournisseur, tel que le LECTEUR le voit** (#22993, miroir d'iOS `ProviderMediaView`) : la carte
 * titrée en attendant, le rendu animé une fois résolu (sa première image sous « Réduire les animations »), la carte et
 * « GIF indisponible » quand il manque. L'hôte pose la boîte, à SES proportions : la bulle ne saute pas.
 */
@Composable
internal fun ProviderMediaArtwork(media: ProviderMediaRef, animates: Boolean, modifier: Modifier = Modifier) {
    val resolver = LocalProviderMedia.current
    var phase by remember(media, resolver) {
        mutableStateOf(resolver?.stored(media)?.let(ProviderMediaPhase::Loaded) ?: ProviderMediaPhase.Pending)
    }
    LaunchedEffect(media, resolver) {
        if (phase !is ProviderMediaPhase.Loaded) {
            phase = resolver?.resolve(media)?.let(ProviderMediaPhase::Loaded) ?: ProviderMediaPhase.Missing
        }
    }
    Box(modifier) {
        when (val shown = phase) {
            is ProviderMediaPhase.Loaded -> AsyncImage(
                model = providerMediaRequest(shown.bytes, animates && !LocalReduceMotion.current),
                contentDescription = null,
                contentScale = ContentScale.Fit,
                onError = { phase = ProviderMediaPhase.Missing },
                modifier = Modifier.fillMaxSize(),
            )
            ProviderMediaPhase.Pending -> ProviderMediaCard(media.title, unavailable = null, modifier = Modifier.fillMaxSize())
            ProviderMediaPhase.Missing ->
                ProviderMediaCard(media.title, unavailable = stringResource(R.string.sticker_ref_media_unavailable), modifier = Modifier.fillMaxSize())
        }
    }
}

/** Les octets restent en mémoire : rien de KLIPY ne s'écrit dans un cache disque. */
@Composable
internal fun providerMediaRequest(bytes: ByteArray, animates: Boolean): ImageRequest {
    val context = LocalContext.current
    return remember(bytes, animates, context) {
        val decoder = when {
            !animates -> BitmapFactoryDecoder.Factory()
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.P -> ImageDecoderDecoder.Factory()
            else -> GifDecoder.Factory()
        }
        ImageRequest.Builder(context)
            .data(ByteBuffer.wrap(bytes))
            .diskCachePolicy(CachePolicy.DISABLED)
            .crossfade(false)
            .decoderFactory(decoder)
            .build()
    }
}
