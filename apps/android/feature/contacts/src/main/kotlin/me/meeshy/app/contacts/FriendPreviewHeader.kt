package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.appearance.AppearanceDesign
import me.meeshy.sdk.model.appearance.BannerFrameDesign
import me.meeshy.sdk.model.appearance.ProfileDecorResolver
import me.meeshy.ui.appearance.BannerDesignView
import me.meeshy.ui.appearance.BannerFrameView
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshyTheme

/** Étiquette de test de la bannière qui fait l'en-tête de la carte d'aperçu. */
internal const val FriendPreviewBannerTestTag: String = "friend-preview-banner"

/**
 * LA BANNIÈRE DE L'APERÇU (vue Amis v3, K2, #22741) : celle que la personne a équipée, dans le cadre qu'elle a équipé —
 * lus de son décor SERVI (`profileDecor.banner`, `profileDecor.bannerFrame`) et résolus par le catalogue des apparences.
 * Sans bannière servie, ou tant que le catalogue ne sait pas la peindre : `null`, et la carte garde son en-tête actuel.
 * Un cadre sans bannière ne pose rien.
 */
internal data class FriendPreviewBanner(val design: AppearanceDesign, val frame: BannerFrameDesign?) {
    internal companion object {
        fun of(decor: ServedProfileDecor, catalog: AppearanceCatalog): FriendPreviewBanner? =
            ProfileDecorResolver.banner(decor.banner, catalog)?.let { design ->
                FriendPreviewBanner(design, ProfileDecorResolver.bannerFrame(decor.bannerFrame, catalog))
            }
    }
}

/**
 * L'en-tête en bannière : les dessins du kit, ceux de l'en-tête de profil ([BannerDesignView] sous [BannerFrameView]),
 * au format de la bannière. Décor muet pour TalkBack ; l'animation suit « réduire les animations » (le kit le lit).
 */
@Composable
internal fun FriendPreviewBannerHeader(banner: FriendPreviewBanner, accentHex: String, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.lg))
            .testTag(FriendPreviewBannerTestTag)
            .clearAndSetSemantics { },
    ) {
        BannerDesignView(
            design = banner.design,
            isDark = MeeshyTheme.isDark,
            accentHex = accentHex,
            modifier = Modifier.fillMaxWidth(),
        )
        banner.frame?.let { BannerFrameView(design = it, modifier = Modifier.matchParentSize()) }
    }
}
