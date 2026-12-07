package me.meeshy.app.chat

import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration

/**
 * Les tuiles de l'onglet « Plus » du tiroir du (+), dans l'ordre d'iOS (`ComposerAttachmentTileKind`) : photothèque,
 * fichier, contact, sondage, position. Une feature, une porte (#22113, loi 1) : ni caméra, à l'angle de la plaque, ni
 * vocal, au micro du champ, ni emoji, qui a son onglet, ni sticker, à sa porte de la rangée d'outils.
 */
enum class AttachmentTileKind { Photo, File, Contact, Poll, Location }

/**
 * One ladder entry — its [kind] and the deterministic gradient [colorHex] iOS
 * paints it with. The Composable maps [kind] onto an icon + label + tap handler;
 * keeping the colour here locks colour parity with iOS as a pure, testable fact.
 */
data class AttachmentTile(
    val kind: AttachmentTileKind,
    val colorHex: String,
)

/**
 * Loi pure de l'échelle du (+) — miroir d'iOS `ComposerAttachmentLadder` (#21965) : QUELLES tuiles et dans QUEL ordre.
 *
 * Deux familles de gardes, comme iOS :
 *  - **Le droit** ([ComposerAffordances]) : un invité privé d'une capacité ne voit jamais sa tuile. La photothèque suit
 *    la capture (`canSendImages` OU `canSendVideos`) ; le Contact (#13703) part en `.vcf` par le chemin du fichier, donc
 *    `canSendFiles` — une conversation de bout en bout, dont les droits sont fermés, ne l'offre jamais ; le Sondage
 *    (#21277) suit le droit d'écrire, la question partant en texte.
 *  - **L'hôte** (les drapeaux `show*` et [hasRecentMediaStrip]) : une tuile ne mène jamais nulle part. La tuile Photos
 *    disparaît quand la bande des récents (l'onglet Récents) ouvre déjà la photothèque.
 */
object ComposerAttachmentLadder {
    fun tiles(
        affordances: ComposerAffordances,
        hasRecentMediaStrip: Boolean = false,
        showContact: Boolean = true,
        showLocation: Boolean = true,
        showPoll: Boolean = false,
        configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
    ): List<AttachmentTile> {
        val canCapture = affordances.canSendImages || affordances.canSendVideos
        val offered = TILE_CAPABILITY.filterValues(configuration::offers).keys
        return listOfNotNull(
            AttachmentTile(AttachmentTileKind.Photo, COLOR_PHOTO)
                .takeIf { canCapture && !hasRecentMediaStrip },
            AttachmentTile(AttachmentTileKind.File, COLOR_FILE)
                .takeIf { affordances.canSendFiles },
            AttachmentTile(AttachmentTileKind.Contact, COLOR_CONTACT)
                .takeIf { affordances.canSendFiles && showContact },
            AttachmentTile(AttachmentTileKind.Poll, COLOR_POLL)
                .takeIf { affordances.canSendText && showPoll },
            AttachmentTile(AttachmentTileKind.Location, COLOR_LOCATION)
                .takeIf { affordances.canSendLocations && showLocation },
        ).filter { it.kind in offered }
    }

    /** La porte du réglage (#14265) qui ouvre chaque tuile : une tuile dont le réglage ferme la porte ne s'affiche pas. */
    private val TILE_CAPABILITY: Map<AttachmentTileKind, ComposerCapability> = mapOf(
        AttachmentTileKind.Photo to ComposerCapability.PHOTO_LIBRARY,
        AttachmentTileKind.File to ComposerCapability.FILE,
        AttachmentTileKind.Contact to ComposerCapability.CONTACT,
        AttachmentTileKind.Poll to ComposerCapability.POLL,
        AttachmentTileKind.Location to ComposerCapability.LOCATION,
    )

    private const val COLOR_PHOTO = "9B59B6"
    private const val COLOR_FILE = "45B7D1"
    private const val COLOR_CONTACT = "5B8DEF"
    private const val COLOR_POLL = "6366F1"
    private const val COLOR_LOCATION = "2ECC71"
}

/** Un onglet du tiroir du (+) (iOS `ComposerDrawerTab`, #22111). Pas d'onglet Caméra : la caméra vit à l'angle de la plaque. */
enum class ComposerDrawerTab { Recents, Emoji, Plus }

/**
 * **Les onglets du tiroir du (+)** (iOS `ComposerDrawerTabs`) : Récents · Emoji · Plus, chacun servi seulement si sa
 * porte est câblée. L'onglet Stickers d'iOS n'a pas encore de jumeau : la feuille de stickers d'Android est une feuille
 * modale, donc le sticker garde sa porte dans la rangée d'outils (iOS `offersStickerDoor`, quand le tiroir ne sert pas
 * les stickers).
 */
object ComposerDrawerTabs {
    fun tabs(recentMedia: Boolean, emoji: Boolean, plusTiles: List<AttachmentTile>): List<ComposerDrawerTab> =
        ComposerDrawerTab.entries.filter { tab ->
            when (tab) {
                ComposerDrawerTab.Recents -> recentMedia
                ComposerDrawerTab.Emoji -> emoji
                ComposerDrawerTab.Plus -> plusTiles.isNotEmpty()
            }
        }

    /** L'onglet montré : celui qu'on a choisi s'il est encore servi, sinon le premier. */
    fun selected(remembered: ComposerDrawerTab?, tabs: List<ComposerDrawerTab>): ComposerDrawerTab? =
        remembered?.takeIf { it in tabs } ?: tabs.firstOrNull()
}

/** La pastille du (+) (iOS `ComposerPlusBadge`, #22110) : le nombre de pièces en attente. */
object ComposerPlusBadge {
    fun count(pending: Int): Int = pending.coerceAtLeast(0)
}
