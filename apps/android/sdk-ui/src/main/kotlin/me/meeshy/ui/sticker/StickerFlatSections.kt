package me.meeshy.ui.sticker

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.SubcomposeAsyncImage
import me.meeshy.sdk.model.sticker.MeeIntent
import me.meeshy.sdk.model.sticker.MeeSlot
import me.meeshy.sdk.model.sticker.StickerFlatSection
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerShelfItem
import me.meeshy.ui.R
import me.meeshy.ui.component.game.MeeFigure
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal val StickerArtCellSize = 76.dp
internal val StickerArtSize = 64.dp

/** Les films d'une intention, chacun en image fixe : la feuille ne joue pas cinquante films à la fois. */
internal fun LazyGridScope.meeSection(section: StickerFlatSection) {
    meeSectionHeader("mee:${section.intent.raw}", section.intent)
    items(section.items.size, key = { section.items[it].key }, contentType = { "mee" }) { StickerShelfCell(section.items[it]) }
}

/** L'en-tête d'une intention : son titre, puis la phrase qui dit quand l'employer (comme iOS). */
private fun LazyGridScope.meeSectionHeader(key: String, intent: MeeIntent) {
    item(key = "header:$key", span = { GridItemSpan(maxLineSpan) }, contentType = "header") {
        Column(Modifier.fillMaxWidth()) {
            StickerPageHeader(stringResource(meeIntentTitle(intent)))
            Text(
                text = stringResource(meeIntentHint(intent)),
                color = MeeshyTheme.tokens.textMuted,
                fontSize = 12.sp,
                modifier = Modifier.padding(bottom = MeeshySpacing.xs),
            )
        }
    }
}

@Composable
internal fun StickerPageHeader(title: String, modifier: Modifier = Modifier) {
    Text(
        text = title,
        color = MeeshyTheme.tokens.textSecondary,
        fontSize = 13.sp,
        fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold,
        modifier = modifier.fillMaxWidth().padding(top = MeeshySpacing.md, bottom = MeeshySpacing.xs),
    )
}

internal fun meeIntentTitle(intent: MeeIntent): Int = when (intent) {
    MeeIntent.BONJOUR -> R.string.sticker_sheet_intent_bonjour_title
    MeeIntent.AMOUR -> R.string.sticker_sheet_intent_amour_title
    MeeIntent.FETE -> R.string.sticker_sheet_intent_fete_title
    MeeIntent.SOUTIEN -> R.string.sticker_sheet_intent_soutien_title
    MeeIntent.RALE -> R.string.sticker_sheet_intent_rale_title
    MeeIntent.COUP_DE_MOU -> R.string.sticker_sheet_intent_coup_de_mou_title
    MeeIntent.SURPRISE -> R.string.sticker_sheet_intent_surprise_title
    MeeIntent.QUOTIDIEN -> R.string.sticker_sheet_intent_quotidien_title
    MeeIntent.HUMOUR_NOIR -> R.string.sticker_sheet_intent_humour_noir_title
}

private fun meeIntentHint(intent: MeeIntent): Int = when (intent) {
    MeeIntent.BONJOUR -> R.string.sticker_sheet_intent_bonjour_hint
    MeeIntent.AMOUR -> R.string.sticker_sheet_intent_amour_hint
    MeeIntent.FETE -> R.string.sticker_sheet_intent_fete_hint
    MeeIntent.SOUTIEN -> R.string.sticker_sheet_intent_soutien_hint
    MeeIntent.RALE -> R.string.sticker_sheet_intent_rale_hint
    MeeIntent.COUP_DE_MOU -> R.string.sticker_sheet_intent_coup_de_mou_hint
    MeeIntent.SURPRISE -> R.string.sticker_sheet_intent_surprise_hint
    MeeIntent.QUOTIDIEN -> R.string.sticker_sheet_intent_quotidien_hint
    MeeIntent.HUMOUR_NOIR -> R.string.sticker_sheet_intent_humour_noir_hint
}

/**
 * Un pack de TIERS installé : son nom, son auteur, puis ses stickers posables (un Instant de tiers demande le moteur de
 * zones de texte : il n'est pas offert). [imageModel] résout l'adresse servie en modèle Coil ; l'emoji du sticker la
 * remplace si elle ne vient pas.
 */
internal fun LazyGridScope.packSection(pack: StickerPackSummary, items: List<StickerShelfItem.Pack>, imageModel: (String) -> Any?) {
    item(key = "header:pack:${pack.slug}", span = { GridItemSpan(maxLineSpan) }, contentType = "header") {
        Column(Modifier.fillMaxWidth()) {
            StickerPageHeader(pack.title)
            pack.author?.takeIf { it.isNotBlank() }?.let {
                Text(stringResource(R.string.sticker_pack_by, it), color = MeeshyTheme.tokens.textMuted, fontSize = 12.sp)
            }
        }
    }
    items(items.size, key = { items[it].key }, contentType = { "pack" }) { StickerShelfCell(items[it], imageModel) }
}

/** La case d'un sticker de la vue à plat ; un Instant montre ce qui partira, les mots [typed] posés dessus. */
@Composable
internal fun StickerShelfCell(
    item: StickerShelfItem,
    imageModel: (String) -> Any? = { null },
    typed: Map<MeeSlot, String> = emptyMap(),
) {
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        when (item) {
            is StickerShelfItem.Mee -> StickerChoiceCell(StickerSheetChoice.Mee(item.sticker.id), item.sticker.title, StickerArtCellSize) {
                MeeFigure(filmId = item.sticker.id, side = StickerArtSize, animates = false)
            }
            is StickerShelfItem.Instant -> StickerChoiceCell(
                StickerSheetChoice.Instant(item.instant.id, item.instant.wireSlots(typed)), item.instant.title, StickerArtCellSize,
            ) { MeeInstantArtwork(item.instant, typed, side = StickerArtSize, animates = false) }
            is StickerShelfItem.Pack -> StickerChoiceCell(
                StickerSheetChoice.PackItem(item.pack.slug, item.item.key), item.item.title.ifBlank { item.item.emoji }, StickerArtCellSize,
            ) { StickerRemoteArt(imageModel(item.item.fileUrl), item.item.emoji) }
        }
    }
}

/** Une image servie ; l'emoji ne paraît que si elle ne vient pas, jamais en l'attendant (#23119). */
@Composable
internal fun StickerRemoteArt(model: Any?, emoji: String, modifier: Modifier = Modifier) {
    val placeholder: @Composable () -> Unit = { Text(emoji, fontSize = 34.sp) }
    Box(modifier, contentAlignment = Alignment.Center) {
        if (model == null) {
            placeholder()
        } else {
            SubcomposeAsyncImage(
                model = model,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.padding(4.dp),
                loading = {},
                error = { placeholder() },
            )
        }
    }
}
