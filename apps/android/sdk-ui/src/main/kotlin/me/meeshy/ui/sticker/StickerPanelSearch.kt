package me.meeshy.ui.sticker

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import me.meeshy.sdk.model.EmojiCatalogSnapshot
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.sticker.MeeStickerCatalog
import me.meeshy.sdk.model.sticker.StickerFlatChip
import me.meeshy.sdk.model.sticker.StickerShelfItem
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.ui.R
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.component.rememberEmojiCatalog

/** Un sticker que la recherche a trouvé. */
internal sealed interface StickerFound {
    val key: String

    data class Emoji(val glyph: String) : StickerFound {
        override val key: String get() = "emoji:$glyph"
    }

    data class Item(val item: StickerShelfItem) : StickerFound {
        override val key: String get() = item.key
    }
}

/**
 * Tout ce que la vue Stickers offre à la recherche (#23116, #26246) : ses stickers par leur nom, celui de leur pack ou leur
 * emoji, puis, hors du panneau d'ajout, les smileys par leurs mots-clés.
 */
internal class StickerPanelIndex(private val view: StickerFlatView) {
    private val smileys: List<String> =
        if (view.smileys) view.capabilities.emojiCategories.flatMap { it.emojis }.distinct() else emptyList()

    /** Les emojis que désignent les mots écrits ; [catalog] ajoute les mots-clés de toutes les langues dès qu'il est lu. */
    fun emojis(text: String, catalog: EmojiCatalogSnapshot?): Set<String> =
        view.capabilities.emojiSearch(text).toSet() + catalog?.index?.search(text, limit = Int.MAX_VALUE).orEmpty()

    /** [chip] `null` : partout. */
    fun found(chip: StickerFlatChip?, query: ComposerPanelQuery, emojis: Set<String>): List<StickerFound> = when (chip) {
        null -> answering(view.shelf.items, query, emojis) + glyphs(emojis)
        StickerFlatChip.FAVORITES -> kept(view.searchedFavorites, query, emojis)
        StickerFlatChip.RECENTS -> kept(view.searchedRecents, query, emojis)
        StickerFlatChip.SMILEYS -> glyphs(emojis)
        StickerFlatChip.GIF, StickerFlatChip.LINK, StickerFlatChip.MENTION, StickerFlatChip.PUBLICATION -> emptyList()
        StickerFlatChip.NORMAL, StickerFlatChip.INSTANT, StickerFlatChip.DUO -> answering(view.shelf.shown(chip), query, emojis)
    }

    private fun answering(items: List<StickerShelfItem>, query: ComposerPanelQuery, emojis: Set<String>): List<StickerFound> =
        items.filter { it.answers(query, emojis) }.map(StickerFound::Item)

    private fun glyphs(emojis: Set<String>): List<StickerFound> = smileys.filter { it in emojis }.map(StickerFound::Emoji)

    private fun kept(used: List<StickerUsageEntry>, query: ComposerPanelQuery, emojis: Set<String>): List<StickerFound> =
        used.mapNotNull { entry ->
            when (entry.kind) {
                StickerUsageEntry.Kind.EMOJI -> StickerFound.Emoji(entry.value).takeIf { entry.value in emojis }
                StickerUsageEntry.Kind.MEE -> MeeStickerCatalog.stickerById(entry.value)?.takeIf { view.capabilities.hasMee }
                    ?.let(StickerShelfItem::Mee)?.takeIf { it.answers(query, emojis) }?.let(StickerFound::Item)
                StickerUsageEntry.Kind.TEMPLATE, StickerUsageEntry.Kind.LIBRARY -> null
            }
        }
}

/** La Boutique dans le panneau : elle filtre ses packs, et dit elle-même quand aucun ne répond. */
internal class StickerShopSearch(val query: ComposerPanelQuery, val nothing: @Composable () -> Unit)

internal val LocalStickerShopSearch = compositionLocalOf<StickerShopSearch?> { null }

/** La vue cherchée depuis le panneau : les résultats de la puce, ou ce que le panneau dit sans résultat ; [shop] ouverte filtre ses packs. */
@Composable
internal fun StickerPanelSearchPage(
    view: StickerFlatView,
    chip: StickerFlatChip?,
    shop: (@Composable () -> Unit)?,
    search: ComposerPanelPageSearch,
    onOpenShop: (() -> Unit)?,
) {
    val text = search.text()
    val everywhere = search.isEverywhere() || chip == null
    val catalog = rememberEmojiCatalog()
    val index = remember(view.shelf, view.searchedFavorites, view.searchedRecents, view.capabilities) { StickerPanelIndex(view) }
    val query = remember(text) { ComposerPanelQuery(text) }
    val emojis = remember(index, text, catalog) { index.emojis(text, catalog) }
    val all = remember(index, query, emojis) { index.found(null, query, emojis) }
    val isReading = catalog == null || view.capabilities.isReadingPacks
    if (shop != null && !search.isEverywhere()) {
        val outcome = ComposerPanelSearchOutcome.of(isSearching = true, inFilter = 0, isReading = isReading) { all.size }
        val title = stringResource(R.string.sticker_sheet_tab_shop)
        CompositionLocalProvider(
            LocalStickerShopSearch provides StickerShopSearch(query) { search.nothing(outcome, title) },
            content = shop,
        )
        return
    }
    val shown = if (everywhere) all else remember(index, chip, query, emojis) { index.found(chip, query, emojis) }
    val outcome = ComposerPanelSearchOutcome.of(isSearching = true, inFilter = shown.size, isReading = isReading) { all.size }
    if (outcome != ComposerPanelSearchOutcome.LIST) return search.nothing(outcome, chip?.let { stickerChipTitle(it) }.orEmpty())
    StickerFlatGrid(view, onOpenShop) {
        items(shown.size, key = { shown[it].key }, contentType = { shown[it]::class }) { StickerFoundCell(shown[it], view) }
    }
}

@Composable
internal fun StickerFoundCell(found: StickerFound, view: StickerFlatView) = when (found) {
    is StickerFound.Emoji -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { StickerEmojiCell(found.glyph, view.actions) }
    is StickerFound.Item -> StickerShelfCell(found.item, view.capabilities.packImage, view.input.slots)
}
