package me.meeshy.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.pack.PackDomain
import me.meeshy.sdk.model.packs.PackRowAction
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.model.packs.PublisherShopExample
import me.meeshy.sdk.model.packs.PublisherShopPack
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.packs.PackExampleArt
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.meeshyText

internal val PublisherTarget = 48.dp

internal fun PublisherShop.titleRes(): Int = when (this) {
    PublisherShop.STICKERS -> R.string.publisher_shop_stickers
    PublisherShop.DECORATIONS -> R.string.publisher_shop_decorations
    PublisherShop.ACHIEVEMENTS -> R.string.publisher_shop_achievements
}

internal fun PublisherShop.hintRes(): Int = when (this) {
    PublisherShop.STICKERS -> R.string.publisher_shop_stickers_hint
    PublisherShop.DECORATIONS -> R.string.publisher_shop_decorations_hint
    PublisherShop.ACHIEVEMENTS -> R.string.publisher_shop_achievements_hint
}

internal val PublisherShop.icon: ImageVector
    get() = when (this) {
        PublisherShop.STICKERS -> MeeshyIcons.Sticker
        PublisherShop.DECORATIONS -> MeeshyIcons.Palette
        PublisherShop.ACHIEVEMENTS -> MeeshyIcons.Trophy
    }

private val PackDomain.fallbackIcon: ImageVector
    get() = when (this) {
        PackDomain.STICKER -> MeeshyIcons.Sticker
        PackDomain.GLORY_FRAME -> MeeshyIcons.Trophy
        else -> MeeshyIcons.Palette
    }

/**
 * Un exemple d'un pack, dans sa case : l'image ou le film servis — coupés au cadre —, sinon la décoration posée sur
 * mon avatar ou ma bannière, dessinée par sa clé ([drawn]) ; « téléchargement requis » si cet appareil ne la connaît pas.
 */
@Composable
internal fun PublisherExampleTile(
    pack: PublisherShopPack,
    example: PublisherShopExample,
    drawn: ShopItem?,
    me: ShopViewerMe,
    side: Dp,
    modifier: Modifier = Modifier,
) {
    val base = LocalMediaBaseUrl.current
    val url = remember(example.imagePath, base) { example.imagePath?.let { resolveMediaUrl(it, base) } }
    val frame = modifier
        .size(side)
        .clip(RoundedCornerShape(MeeshyRadius.sm))
        .background(MeeshyTheme.tokens.surfaceFill)
    if (url == null) {
        ShopItemStage(drawn, me, compact = true, animates = false, modifier = frame.clearAndSetSemantics { })
    } else {
        PackExampleArt(url = url, isFilm = example.isFilm, modifier = frame, fallback = pack.packDomain.fallbackIcon)
    }
}

/**
 * Le geste d'un pack de créateur : **Télécharger** tant qu'il n'est pas là, **Supprimer** ensuite (jamais sur un pack
 * qui ne se retire pas), le prix d'un pack payant (la vitrine unique l'achète), ou le cadenas.
 */
@Composable
internal fun PublisherPackAction(pack: PublisherShopPack, name: String, busy: Boolean, onToggle: () -> Unit, onBuy: (() -> Unit)?) {
    when (val action = pack.action) {
        PackRowAction.Install -> InstallButton(name, installed = false, busy = busy, onClick = onToggle, label = stringResource(R.string.publisher_pack_download))
        PackRowAction.Remove -> InstallButton(name, installed = true, busy = busy, onClick = onToggle, label = stringResource(R.string.publisher_pack_delete))
        is PackRowAction.Buy -> onBuy?.let { buy -> PackAction(action, name, busy, onBuy = buy, onToggleInstall = {}) }
        PackRowAction.Locked -> PackAction(action, name, busy, onBuy = {}, onToggleInstall = {})
        PackRowAction.None -> Unit
    }
}

@Composable
internal fun PublisherLoadFailure(onRetry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = stringResource(R.string.pack_shop_error_load),
            style = meeshyText(MeeshyFontSize.subhead, FontWeight.Medium),
            color = MeeshyTheme.tokens.errorInk,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
        Box(
            modifier = Modifier
                .sizeIn(minHeight = PublisherTarget, minWidth = PublisherTarget)
                .clip(RoundedCornerShape(percent = 50))
                .background(MeeshyTheme.tokens.controlFill)
                .clickable(role = Role.Button, onClick = onRetry)
                .padding(horizontal = 14.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(stringResource(R.string.pack_shop_retry), style = meeshyText(MeeshyFontSize.subhead, FontWeight.SemiBold), color = MeeshyTheme.tokens.textPrimary)
        }
    }
}

/** Une ligne fantôme, à froid seulement. */
@Composable
internal fun PublisherSkeleton(height: Dp) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(MeeshyTheme.tokens.surfaceFill)
            .clearAndSetSemantics { },
    )
}

@Composable
internal fun PublisherFailureLine(text: String) {
    Text(
        text = text,
        style = meeshyText(MeeshyFontSize.subhead, FontWeight.Medium),
        color = MeeshyTheme.tokens.errorInk,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    )
}

/** Le bouton d'une boutique sur la fiche du créateur : son icône, son nom, ce qu'elle contient. */
@Composable
internal fun PublisherShopButton(shop: PublisherShop, onOpen: () -> Unit) {
    val hint = stringResource(R.string.publisher_shop_open_hint)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .sizeIn(minHeight = PublisherTarget)
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(MeeshyTheme.tokens.surfaceFill)
            .clickable(role = Role.Button, onClickLabel = hint, onClick = onOpen)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(40.dp).clip(RoundedCornerShape(percent = 50)).background(MeeshyPalette.Indigo500),
            contentAlignment = Alignment.Center,
        ) {
            androidx.compose.material3.Icon(shop.icon, contentDescription = null, tint = MeeshyPalette.White, modifier = Modifier.size(22.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(stringResource(shop.titleRes()), style = meeshyText(MeeshyFontSize.body, FontWeight.SemiBold), color = MeeshyTheme.tokens.textPrimary)
            Text(stringResource(shop.hintRes()), style = meeshyText(MeeshyFontSize.small), color = MeeshyTheme.tokens.textSecondary)
        }
        androidx.compose.material3.Icon(MeeshyIcons.ChevronForward, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(20.dp))
    }
}

/** La case d'un exemple qu'on touche pour ouvrir sa boutique (échantillon de la fiche). */
@Composable
internal fun PublisherSampleCell(label: String, onOpen: () -> Unit, content: @Composable () -> Unit) {
    Box(
        Modifier
            .sizeIn(minWidth = PublisherTarget, minHeight = PublisherTarget)
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .clickable(role = Role.Button, onClickLabel = label, onClick = onOpen)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { content() }
}
