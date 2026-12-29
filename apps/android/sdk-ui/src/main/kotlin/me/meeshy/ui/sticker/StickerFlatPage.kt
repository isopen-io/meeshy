package me.meeshy.ui.sticker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Locale
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.sticker.MeeIntent
import me.meeshy.sdk.model.sticker.StickerFlatChip
import me.meeshy.sdk.model.sticker.StickerKind
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.ui.R
import me.meeshy.ui.component.rememberEmojiCatalog
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal val StickerArtCellSize = 76.dp
internal val StickerArtSize = 64.dp

/** La grille de la vue : des cases d'art de 76 dp adaptées à la largeur, sept colonnes de 44 dp pour les emoji. */
@Composable
internal fun StickerFlatGrid(
    view: StickerFlatView,
    onOpenShop: (() -> Unit)?,
    columns: GridCells = GridCells.Adaptive(StickerArtCellSize),
    content: LazyGridScope.() -> Unit,
) {
    LazyVerticalGrid(
        columns = columns,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.sm, bottom = MeeshySpacing.xxxl),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        content()
        if (onOpenShop != null) {
            item(key = "shop:more", span = { GridItemSpan(maxLineSpan) }, contentType = "shopMore") { StickerShopRow(view.accent, onOpenShop) }
        }
    }
}

/** Ce qu'une puce montre. `key(chip)` : en changer reconstruit la grille, donc repart du haut, sans filtre de catégorie. [query] : ce que cherche la puce GIF. */
@Composable
internal fun StickerFlatPage(view: StickerFlatView, chip: StickerFlatChip, onOpenShop: (() -> Unit)?, query: String = "") = key(chip) {
    var category by rememberSaveable { mutableStateOf<MeeIntent?>(null) }
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val emojiColumns = GridCells.Fixed(STICKER_EMOJI_COLUMNS)
    when (chip) {
        StickerFlatChip.FAVORITES -> StickerFlatGrid(view, onOpenShop, emojiColumns) { usageCells("favorites", view.favorites, view) }
        StickerFlatChip.RECENTS -> StickerFlatGrid(view, onOpenShop, emojiColumns) { usageCells("recents", view.recents, view) }
        StickerFlatChip.SMILEYS -> StickerFlatGrid(view, onOpenShop, emojiColumns) {
            view.capabilities.emojiCategories.forEach { family ->
                stickerSectionHeader("cat:${family.id}", family.title)
                stickerEmojiCells("cat:${family.id}", family.emojis, view.actions)
            }
        }
        StickerFlatChip.NORMAL -> StickerFlatGrid(view, onOpenShop) { normalContent(view, category) { category = it } }
        StickerFlatChip.INSTANT -> {
            val typedLink = view.capabilities.scene?.linkSlotsOf(view.input.message)
            StickerFlatGrid(view, onOpenShop) {
                view.capabilities.construction?.let { instantContent(it, view.input, locale, typedLink, posesLinks = view.capabilities.scene != null) }
            }
        }
        StickerFlatChip.DUO -> StickerFlatGrid(view, onOpenShop) {
            val duos = view.shelf.items.filter { it.kind == StickerKind.DUO }
            items(duos.size, key = { duos[it].key }) { StickerShelfCell(duos[it], view.capabilities.packImage) }
        }
        StickerFlatChip.GIF -> view.capabilities.gif?.let { StickerGifPage(it, query, view.accent) }
        StickerFlatChip.LINK -> view.capabilities.scene?.let { StickerLinkPage(view, it) }
        StickerFlatChip.MENTION -> view.capabilities.scene?.mention?.invoke()
        StickerFlatChip.PUBLICATION -> view.capabilities.scene?.let { StickerPublicationPage(view, it) }
    }
}

/** Mee, Meo et leurs duos rangés par intention ; sans filtre, les packs de tiers puis Mes stickers. */
private fun LazyGridScope.normalContent(view: StickerFlatView, category: MeeIntent?, onChoose: (MeeIntent?) -> Unit) {
    val wanted = category?.takeIf { it in view.shelf.intents }
    if (view.shelf.intents.size > 1) {
        item(key = "filter", span = { GridItemSpan(maxLineSpan) }, contentType = "filter") {
            StickerCategoryMenu(view.shelf.intents, wanted, view.accent, onChoose)
        }
    }
    view.shelf.sections(wanted).forEach { meeSection(it) }
    if (wanted != null) return
    view.shelf.packs.forEach { packSection(it, view.shelf.packItems(it.slug), view.capabilities.packImage) }
    view.capabilities.construction?.library?.let { libraryShelf(it) }
}

/** Favoris et Récents, dans l'ordre de l'auteur. Une entrée que l'hôte ne sait pas dessiner n'arrive pas ici. */
private fun LazyGridScope.usageCells(prefix: String, entries: List<StickerUsageEntry>, view: StickerFlatView) {
    items(entries.size, key = { "$prefix:${entries[it].id}" }, contentType = { entries[it].kind }) { index ->
        val entry = entries[index]
        if (entry.kind == StickerUsageEntry.Kind.EMOJI) {
            StickerEmojiCell(entry.value, view.actions)
        } else {
            StickerEntryCell(entry, entry.value, view.actions) { view.capabilities.entryContent?.invoke(entry, Modifier) }
        }
    }
}

/** La recherche de la vue porte sur TOUT, quelle que soit la puce : par le nom, le pack, et le sens des emoji. */
@Composable
internal fun StickerFlatSearchPage(view: StickerFlatView, text: String, onOpenShop: (() -> Unit)?) {
    val catalog = rememberEmojiCatalog()
    val found = remember(view.shelf, view.smileys, text, catalog) {
        val index = StickerPanelIndex(view)
        index.found(null, ComposerPanelQuery(text), index.emojis(text, catalog))
    }
    StickerFlatGrid(view, onOpenShop) {
        if (found.isEmpty()) {
            item(key = "search:empty", span = { GridItemSpan(maxLineSpan) }, contentType = "empty") {
                Text(
                    text = stringResource(R.string.sticker_flat_search_empty),
                    color = MeeshyTheme.tokens.textMuted,
                    fontSize = 14.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = MeeshySpacing.xxl),
                )
            }
        }
        items(found.size, key = { found[it].key }, contentType = { found[it]::class }) { StickerFoundCell(found[it], view) }
    }
}
