package me.meeshy.ui.sticker

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import java.time.Instant
import java.time.ZoneId
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.model.sticker.StickerUsageEntry

/** Une section de la page Smileys : une catégorie Unicode et ses glyphes. */
@Immutable
public data class StickerEmojiCategory(
    public val id: String,
    public val title: String,
    public val emojis: List<String>,
)

/**
 * Ce que l'auteur fabrique : [library], « Mes stickers » (`null` : l'hôte n'en sert pas), et les cadres qui écrivent ses mots
 * ou l'heure de [openedAt]. [instants] : les Instants de Mee et Meo (#14345), chez un hôte qui sait les envoyer.
 */
@Immutable
public class StickerConstruction(
    public val library: StickerLibraryShelf?,
    public val openedAt: Instant,
    public val instants: Boolean = false,
    public val zone: ZoneId = ZoneId.systemDefault(),
)

/**
 * Ce que l'hôte injecte pour que la feuille montre ses onglets. La feuille ne charge rien et ne décide
 * de rien : une capacité ABSENTE retire sa puce au lieu de la griser (#23116).
 *
 * - [emojiCategories] / [emojiSearch] : le catalogue d'emoji (les huit catégories) et la recherche par
 *   mots-clés, surplus assumé d'Android sur la recherche par titre.
 * - [installedPacks] : `null` tant qu'on ne sait pas, et [isReadingPacks] tant qu'on les demande ; [posesPacks] : l'hôte sait
 *   poser un sticker de tiers, dont [packImage] rend l'image d'après l'adresse servie.
 * - [construction] : Mes stickers sous Normal, les données et les cadres sous Instant ; [shop] : la Boutique, au bout de la
 *   liste.
 * - [entryContent] : le dessin d'une entrée non-emoji des Favoris/Récents ; sans lui, ces entrées sont des
 *   orphelines (ignorées à l'affichage, jamais purgées).
 * - [gif] : la puce GIF de KLIPY (#22993).
 * - [scene] : les puces Lien, Mention et Publication (#26804, #26805, #26806), au-dessus d'une scène seulement.
 */
@Immutable
public class StickerCapabilities(
    public val emojiCategories: List<StickerEmojiCategory>,
    public val emojiSearch: (String) -> List<String> = { emptyList() },
    public val installedPacks: List<StickerPackSummary>? = null,
    public val hasMee: Boolean = false,
    public val isReadingPacks: Boolean = false,
    public val packImage: (String) -> Any? = { null },
    public val posesPacks: Boolean = false,
    public val construction: StickerConstruction? = null,
    public val shop: (@Composable () -> Unit)? = null,
    public val entryContent: (@Composable (entry: StickerUsageEntry, modifier: Modifier) -> Unit)? = null,
    public val gif: StickerGifShelf? = null,
    public val scene: StickerSceneShelf? = null,
) {
    public fun knows(entry: StickerUsageEntry): Boolean =
        entry.kind == StickerUsageEntry.Kind.EMOJI || entryContent != null
}
