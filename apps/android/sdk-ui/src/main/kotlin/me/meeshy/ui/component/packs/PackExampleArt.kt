package me.meeshy.ui.component.packs

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import coil.compose.SubcomposeAsyncImage
import com.airbnb.lottie.compose.LottieAnimation
import com.airbnb.lottie.compose.LottieCompositionSpec
import com.airbnb.lottie.compose.LottieConstants
import com.airbnb.lottie.compose.rememberLottieComposition
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/** Ce qu'un exemple de pack peint : un film, une image fixe, ou rien de servi (l'hôte le dessine par sa clé). */
public enum class PackExampleArtKind {
    FILM,
    STILL,
    DRAWN,
    ;

    public companion object {
        /** [url] est l'adresse résolue de l'exemple (`null` = pas d'image servie) ; [isFilm] vient de son extension. */
        public fun of(url: String?, isFilm: Boolean): PackExampleArtKind = when {
            url.isNullOrBlank() -> DRAWN
            isFilm -> FILM
            else -> STILL
        }
    }
}

/**
 * **L'exemple d'un pack dans une boutique de créateur** (#24018) : un film Lottie (`.lottie`, Mee, Meo, Mee & Meo) qui
 * tourne en boucle, ou une image fixe. **Rien ne sort du cadre** : la case coupe à ses bords et le film à ceux de sa
 * composition — 52 films de Mee et de Meo dessinent hors de leur toile (mesuré au 2026-12-15, #24022), Android les
 * coupe comme le fait déjà la feuille de stickers. Réduire les animations fige le film. L'icône [fallback] tient la
 * place tant que rien n'est chargé, et à la place d'un fichier illisible. Décoratif pour TalkBack : l'hôte nomme le pack.
 */
@Composable
public fun PackExampleArt(
    url: String?,
    isFilm: Boolean,
    modifier: Modifier = Modifier,
    fallback: ImageVector = MeeshyIcons.Sticker,
) {
    val placeholder: @Composable () -> Unit = {
        Icon(fallback, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(20.dp))
    }
    Box(modifier.clipToBounds().clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        when (PackExampleArtKind.of(url, isFilm)) {
            PackExampleArtKind.FILM -> ExampleFilm(checkNotNull(url), placeholder)
            PackExampleArtKind.STILL -> SubcomposeAsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().padding(4.dp),
                loading = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { placeholder() } },
                error = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { placeholder() } },
            )
            PackExampleArtKind.DRAWN -> placeholder()
        }
    }
}

/** Le film tourne coupé à sa composition ET à sa case ; tant qu'il n'est pas lu (ou s'il est illisible), l'icône tient la place. */
@Composable
private fun ExampleFilm(url: String, placeholder: @Composable () -> Unit) {
    val composition by rememberLottieComposition(LottieCompositionSpec.Url(url))
    if (composition == null) {
        placeholder()
        return
    }
    LottieAnimation(
        composition = composition,
        isPlaying = !LocalReduceMotion.current,
        iterations = LottieConstants.IterateForever,
        clipToCompositionBounds = true,
        contentScale = ContentScale.Fit,
        modifier = Modifier.fillMaxSize().padding(4.dp).clipToBounds(),
    )
}
