package me.meeshy.sdk.model.sticker

import me.meeshy.sdk.model.composer.ComposerPanelQuery

/** Les trois packs intégrés, dans LEUR ordre (Mee, Meo, Mee & Meo). */
val BUILTIN_STICKER_PACK_SLUGS: List<String> = listOf("mee", "meo", "mee-et-meo")

/**
 * Les puces de la vue Stickers à plat (#23116, `StickerFlatChip` d'iOS) : les raccourcis de l'auteur, puis les types de
 * sticker. Une puce sans contenu n'existe pas. [SMILEYS] ne se sert que hors du panneau d'ajout, qui a son onglet Emoji.
 * [GIF] : KLIPY (#22993), seulement chez un hôte qui sait envoyer une référence et quand sa clé est servie.
 * [LINK], [MENTION], [PUBLICATION] (#26804, #26805, #26806) : ce qui s'ouvre au toucher, donc seulement sur une SCÈNE.
 */
enum class StickerFlatChip(val kind: StickerKind? = null) {
    FAVORITES,
    RECENTS,
    NORMAL(StickerKind.NORMAL),
    INSTANT(StickerKind.INSTANT),
    DUO(StickerKind.DUO),
    GIF,
    LINK,
    MENTION,
    PUBLICATION,
    SMILEYS;

    companion object {
        fun offered(
            favorites: Boolean,
            recents: Boolean,
            kinds: Set<StickerKind>,
            smileys: Boolean,
            gif: Boolean = false,
            scene: Boolean = false,
        ): List<StickerFlatChip> =
            entries.filter { chip ->
                when (chip) {
                    FAVORITES -> favorites
                    RECENTS -> recents
                    SMILEYS -> smileys
                    GIF -> gif
                    LINK, MENTION, PUBLICATION -> scene
                    NORMAL, INSTANT, DUO -> chip.kind in kinds
                }
            }

        /** L'ouverture : les récents s'il y en a, sinon les normaux, sinon les smileys. */
        fun opening(offered: List<StickerFlatChip>): StickerFlatChip? =
            listOf(RECENTS, NORMAL, SMILEYS).firstOrNull { it in offered } ?: offered.firstOrNull()

        /** La puce choisie si elle est encore servie, sinon l'ouverture. */
        fun resolved(chosen: StickerFlatChip?, offered: List<StickerFlatChip>): StickerFlatChip? =
            chosen?.takeIf { it in offered } ?: opening(offered)

        /**
         * Le choix qui survit à un changement d'offre (#23326) : une puce qui QUITTE l'offre s'oublie, sinon épingler un
         * sticker après avoir retiré le dernier favori ramènerait la vue sur Favoris, sous le doigt.
         */
        fun kept(chosen: StickerFlatChip?, before: List<StickerFlatChip>, after: List<StickerFlatChip>): StickerFlatChip? =
            chosen?.takeUnless { it in before && it !in after }
    }
}

/** Un élément de la vue à plat, quelle que soit sa source : chacun a UN type, donc une puce. */
sealed interface StickerShelfItem {
    val key: String
    val kind: StickerKind
    val emoji: String
    val words: String

    data class Mee(val sticker: MeeSticker) : StickerShelfItem {
        override val key: String get() = "mee:${sticker.id}"
        override val kind: StickerKind get() = sticker.stickerKind
        override val emoji: String get() = sticker.emoji
        override val words: String by lazy { ComposerPanelQuery.haystack(sticker.title, packTitle(sticker.character)) }
    }

    data class Instant(val instant: MeeInstant) : StickerShelfItem {
        override val key: String get() = "instant:${instant.id}"
        override val kind: StickerKind get() = instant.stickerKind
        override val emoji: String get() = instant.emoji
        override val words: String by lazy { ComposerPanelQuery.haystack(instant.title) }
    }

    data class Pack(val pack: StickerPackSummary, val item: StickerPackItemSummary) : StickerShelfItem {
        override val key: String get() = "pack:${pack.slug}:${item.key}"
        override val kind: StickerKind get() = item.stickerKind
        override val emoji: String get() = item.emoji
        override val words: String by lazy { ComposerPanelQuery.haystack(item.title, pack.title) }
    }

    /** Le mot et le sens : le titre ou le pack sans casse ni accent, ou un emoji que désignent les mots écrits. */
    fun answers(query: ComposerPanelQuery, emojis: Set<String>): Boolean = query.matches(words) || emoji in emojis

    private companion object {
        fun packTitle(cast: MeeCharacter): String? =
            BUILTIN_STICKER_PACK_SLUGS.firstOrNull { MeeStickerCatalog.cast(it) == cast }?.let(MeeStickerCatalog::builtinPackTitle)
    }
}

/** Une section de la grille : son intention, en intertitre. */
data class StickerFlatSection(val intent: MeeIntent, val items: List<StickerShelfItem.Mee>)

/** Ce que la vue à plat range (#23116) : rien ne se perd des anciens onglets, tout prend une puce. */
class StickerFlatShelf(val items: List<StickerShelfItem>) {
    val kinds: Set<StickerKind> = items.mapTo(LinkedHashSet()) { it.kind }

    /** Les intentions servies, dans l'ordre du catalogue : les intertitres et le filtre de catégorie. */
    val intents: List<MeeIntent> = items.filterIsInstance<StickerShelfItem.Mee>().map { it.sticker.intent }.toSet()
        .let { present -> MeeStickerCatalog.intentOrder.filter(present::contains) }

    val packs: List<StickerPackSummary> = items.filterIsInstance<StickerShelfItem.Pack>().map { it.pack }.distinctBy { it.slug }

    fun shown(chip: StickerFlatChip): List<StickerShelfItem> = items.filter { it.kind == chip.kind }

    fun sections(category: MeeIntent?): List<StickerFlatSection> = intents.filter { category == null || it == category }.map { intent ->
        StickerFlatSection(intent, items.filterIsInstance<StickerShelfItem.Mee>().filter { it.sticker.intent == intent })
    }

    fun packItems(slug: String): List<StickerShelfItem.Pack> =
        items.filterIsInstance<StickerShelfItem.Pack>().filter { it.pack.slug == slug }

    companion object {
        /**
         * - [hasMee] : l'hôte sait poser un film de Mee ; [hasInstants] : un Instant.
         * - [installed] : `null` tant qu'on ne sait pas — les trois packs intégrés le sont alors par défaut. Un pack intégré
         *   retiré emporte sa distribution.
         * - [posesPacks] : l'hôte sait poser un sticker de tiers ; un pack sans sticker posable ne se montre pas.
         */
        fun assembled(
            hasMee: Boolean,
            hasInstants: Boolean,
            installed: List<StickerPackSummary>?,
            posesPacks: Boolean,
        ): StickerFlatShelf {
            val slugs = installed?.mapTo(HashSet()) { it.slug }
            val casts = if (!hasMee) emptyList() else
                BUILTIN_STICKER_PACK_SLUGS.filter { slugs?.contains(it) ?: true }.mapNotNull(MeeStickerCatalog::cast)
            val mee = casts.flatMap { MeeStickerCatalog.stickers(it) }.map(StickerShelfItem::Mee)
            val instants = if (hasInstants) MeeInstantCatalog.all.map(StickerShelfItem::Instant) else emptyList()
            val packs = if (!posesPacks) emptyList() else
                installed.orEmpty().filter { it.slug !in BUILTIN_STICKER_PACK_SLUGS }
                    .flatMap { pack -> pack.sendableItems.map { StickerShelfItem.Pack(pack, it) } }
            return StickerFlatShelf(mee + packs + instants)
        }
    }
}
