package me.meeshy.ui.sticker

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import me.meeshy.sdk.model.EmojiCatalogSnapshot
import me.meeshy.sdk.model.StickerSheetPage
import me.meeshy.sdk.model.StickerSheetTab
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.sticker.MeeSticker
import me.meeshy.sdk.model.sticker.MeeStickerCatalog
import me.meeshy.sdk.model.sticker.StickerPackItemSummary
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.component.game.MeeFigure
import me.meeshy.ui.component.rememberEmojiCatalog

/** Un sticker que la recherche du panneau a trouvé. */
internal sealed interface StickerFound {
    val key: String

    data class Emoji(val glyph: String) : StickerFound {
        override val key: String get() = "emoji:$glyph"
    }

    data class Film(val sticker: MeeSticker) : StickerFound {
        override val key: String get() = "mee:${sticker.id}"
    }

    data class Piece(val pack: StickerPackSummary, val item: StickerPackItemSummary) : StickerFound {
        override val key: String get() = "pack:${pack.slug}:${item.key}"
    }
}

/**
 * Tout ce que l'onglet Stickers offre à la recherche du panneau (#26246), replié une fois : les stickers des packs installés par
 * leur nom, celui de leur pack ou leur emoji, puis les smileys par leurs mots-clés.
 */
internal class StickerPanelIndex(private val capabilities: StickerCapabilities, pages: List<StickerSheetPage>) {
    private class Shelf(val slug: String, val stickers: List<Triple<StickerFound, String, String>>)

    private val shelves: List<Shelf> = pages.filterIsInstance<StickerSheetPage.Pack>().map { Shelf(it.slug, stickers(it.slug)) }
    private val smileys: List<String> = capabilities.emojiCategories.flatMap { it.emojis }.distinct()

    /** Les emojis que désignent les mots écrits ; [catalog] ajoute les mots-clés de toutes les langues dès qu'il est lu. */
    fun emojis(text: String, catalog: EmojiCatalogSnapshot?): Set<String> =
        capabilities.emojiSearch(text).toSet() + catalog?.index?.search(text, limit = Int.MAX_VALUE).orEmpty()

    /** [page] `null` : partout. */
    fun found(
        page: StickerSheetPage?,
        query: ComposerPanelQuery,
        emojis: Set<String>,
        used: List<StickerUsageEntry>,
    ): List<StickerFound> = when (page) {
        null -> shelves.flatMap { it.found(query, emojis) } + glyphs(emojis)
        is StickerSheetPage.Pack -> shelves.firstOrNull { it.slug == page.slug }?.found(query, emojis).orEmpty()
        is StickerSheetPage.Fixed -> when (page.tab) {
            StickerSheetTab.FAVORITES, StickerSheetTab.RECENTS -> kept(used, query, emojis)
            StickerSheetTab.SMILEYS, StickerSheetTab.SEARCH -> glyphs(emojis)
            StickerSheetTab.CUSTOM -> emptyList()
        }
        StickerSheetPage.Shop -> emptyList()
    }

    private fun glyphs(emojis: Set<String>) = smileys.filter { it in emojis }.map(StickerFound::Emoji)

    private fun kept(used: List<StickerUsageEntry>, query: ComposerPanelQuery, emojis: Set<String>): List<StickerFound> =
        used.mapNotNull { entry ->
            when (entry.kind) {
                StickerUsageEntry.Kind.EMOJI -> StickerFound.Emoji(entry.value).takeIf { entry.value in emojis }
                StickerUsageEntry.Kind.MEE -> MeeStickerCatalog.stickerById(entry.value)?.takeIf {
                    capabilities.hasMee && (it.emoji in emojis || query.matches(ComposerPanelQuery.haystack(it.title)))
                }?.let(StickerFound::Film)
                StickerUsageEntry.Kind.TEMPLATE, StickerUsageEntry.Kind.LIBRARY -> null
            }
        }

    private fun Shelf.found(query: ComposerPanelQuery, emojis: Set<String>): List<StickerFound> =
        stickers.filter { (_, folded, emoji) -> query.matches(folded) || emoji in emojis }.map { it.first }

    private fun stickers(slug: String): List<Triple<StickerFound, String, String>> {
        val cast = MeeStickerCatalog.cast(slug)
        if (cast != null) {
            val name = MeeStickerCatalog.builtinPackTitle(slug)
            return MeeStickerCatalog.stickers(cast).map { Triple(StickerFound.Film(it), ComposerPanelQuery.haystack(it.title, name), it.emoji) }
        }
        val pack = capabilities.installedPacks?.firstOrNull { it.slug == slug } ?: return emptyList()
        return pack.sendableItems.map { Triple(StickerFound.Piece(pack, it), ComposerPanelQuery.haystack(it.title, pack.title), it.emoji) }
    }
}

/** La Boutique dans le panneau : elle filtre ses packs, et dit elle-même quand aucun ne répond. */
internal class StickerShopSearch(val query: ComposerPanelQuery, val nothing: @Composable () -> Unit)

internal val LocalStickerShopSearch = compositionLocalOf<StickerShopSearch?> { null }

/**
 * La page cherchée : les résultats de la puce, ou ce que le panneau dit sans résultat. « Personnalisés » n'a rien à
 * chercher et renvoie donc ailleurs ; la Boutique ([shop]) filtre ses propres packs.
 */
@Composable
internal fun StickerPanelSearchPage(
    page: StickerSheetPage,
    title: String,
    search: ComposerPanelPageSearch,
    index: StickerPanelIndex,
    used: List<StickerUsageEntry>,
    capabilities: StickerCapabilities,
    actions: StickerCellActions,
    shop: @Composable () -> Unit,
) {
    val text = search.text()
    val everywhere = search.isEverywhere()
    val catalog = rememberEmojiCatalog()
    val query = remember(text) { ComposerPanelQuery(text) }
    val emojis = remember(index, text, catalog) { index.emojis(text, catalog) }
    val all = remember(index, query, emojis) { index.found(null, query, emojis, emptyList()) }
    val isReading = catalog == null || capabilities.isReadingPacks
    if (page == StickerSheetPage.Shop && !everywhere) {
        val outcome = ComposerPanelSearchOutcome.of(isSearching = true, inFilter = 0, isReading = isReading) { all.size }
        CompositionLocalProvider(
            LocalStickerShopSearch provides StickerShopSearch(query) { search.nothing(outcome, title) },
            content = shop,
        )
        return
    }
    val shown = if (everywhere) all else remember(index, page, query, emojis, used) { index.found(page, query, emojis, used) }
    val outcome = ComposerPanelSearchOutcome.of(isSearching = true, inFilter = shown.size, isReading = isReading) { all.size }
    if (outcome != ComposerPanelSearchOutcome.LIST) return search.nothing(outcome, title)
    StickerArtGrid {
        items(shown.size, key = { shown[it].key }, contentType = { shown[it]::class }) { at ->
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { StickerFoundCell(shown[at], capabilities, actions) }
        }
    }
}

@Composable
private fun StickerFoundCell(found: StickerFound, capabilities: StickerCapabilities, actions: StickerCellActions) = when (found) {
    is StickerFound.Emoji -> StickerEmojiCell(found.glyph, actions)
    is StickerFound.Film -> StickerChoiceCell(StickerSheetChoice.Mee(found.sticker.id), found.sticker.title, StickerArtCellSize) {
        MeeFigure(filmId = found.sticker.id, side = StickerArtSize, animates = false)
    }
    is StickerFound.Piece -> StickerChoiceCell(
        StickerSheetChoice.PackItem(found.pack.slug, found.item.key),
        found.item.title.ifBlank { found.item.emoji },
        StickerArtCellSize,
    ) { StickerRemoteArt(capabilities.packImage(found.item.fileUrl), found.item.emoji) }
}
