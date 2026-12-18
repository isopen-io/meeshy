package me.meeshy.ui.component.composer

import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration

/**
 * Les tuiles de l'onglet « Plus » du tiroir du (+), dans l'ordre d'iOS (`ComposerAttachmentTileKind`) : photothèque,
 * caméra, fichier, contact, sondage, position, sticker. Dans une conversation, ni vocal, au micro du champ, ni emoji, qui
 * a son onglet (#22113). La caméra, elle, garde trois chemins (G5 de la planche du 2026-12-17) : l'icône photo du champ,
 * l'appui long de (+) et sa tuile ici, quand l'hôte l'ouvre — c'est le seul chemin VISIBLE quand l'icône photo cède sa
 * place au texte d'une ligne étroite ou à la langue du champ en focus, et un appui long n'est jamais le seul (loi 1).
 * Le sticker n'a plus d'autre porte depuis que la barre tient sur une ligne (#24429) : sa tuile ferme l'échelle quand
 * l'hôte sert la feuille de stickers (iOS : l'onglet Stickers du tiroir). Sur une scène, le tiroir est la porte
 * « Ajouter » elle-même (#23034) : [ComposerAttachmentLadder.sceneTiles] y sert la caméra et le sticker.
 */
public enum class AttachmentTileKind { Photo, Camera, File, Contact, Poll, Location, Sticker }

/**
 * One ladder entry — its [kind] and the deterministic gradient [colorHex] iOS
 * paints it with. The Composable maps [kind] onto an icon + label + tap handler;
 * keeping the colour here locks colour parity with iOS as a pure, testable fact.
 */
public data class AttachmentTile(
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
public object ComposerAttachmentLadder {
    public fun tiles(
        affordances: ComposerAffordances,
        hasRecentMediaStrip: Boolean = false,
        showContact: Boolean = true,
        showLocation: Boolean = true,
        showPoll: Boolean = false,
        showSticker: Boolean = false,
        configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
        showCamera: Boolean = false,
    ): List<AttachmentTile> {
        val canCapture = affordances.canSendImages || affordances.canSendVideos
        val offered = TILE_CAPABILITY.filterValues(configuration::offers).keys
        return listOfNotNull(
            AttachmentTile(AttachmentTileKind.Photo, COLOR_PHOTO)
                .takeIf { canCapture && !hasRecentMediaStrip },
            AttachmentTile(AttachmentTileKind.Camera, COLOR_CAMERA)
                .takeIf { canCapture && showCamera },
            AttachmentTile(AttachmentTileKind.File, COLOR_FILE)
                .takeIf { affordances.canSendFiles },
            AttachmentTile(AttachmentTileKind.Contact, COLOR_CONTACT)
                .takeIf { affordances.canSendFiles && showContact },
            AttachmentTile(AttachmentTileKind.Poll, COLOR_POLL)
                .takeIf { affordances.canSendText && showPoll },
            AttachmentTile(AttachmentTileKind.Location, COLOR_LOCATION)
                .takeIf { affordances.canSendLocations && showLocation },
            AttachmentTile(AttachmentTileKind.Sticker, COLOR_STICKER)
                .takeIf { affordances.canSendImages && showSticker },
        ).filter { it.kind in offered }
    }

    /**
     * Les tuiles du tiroir posé sur une scène (#23034, iOS `ComposerAddPanelSeed.scene`) : la photothèque, la caméra de la
     * scène, les fichiers, puis le sticker. Ce que la scène ne sait pas poser n'a pas de tuile (loi 4) : sans place pour un
     * média ([picksMedia] faux), ni photothèque, ni caméra, ni fichiers ; la caméra seulement si la scène en sert une
     * ([cameraServed]) ; le sticker seulement si la diapo en reçoit encore un ([posesStickers]).
     */
    public fun sceneTiles(picksMedia: Boolean, cameraServed: Boolean, posesStickers: Boolean): List<AttachmentTile> = listOfNotNull(
        AttachmentTile(AttachmentTileKind.Photo, COLOR_PHOTO).takeIf { picksMedia },
        AttachmentTile(AttachmentTileKind.Camera, COLOR_CAMERA).takeIf { picksMedia && cameraServed },
        AttachmentTile(AttachmentTileKind.File, COLOR_FILE).takeIf { picksMedia },
        AttachmentTile(AttachmentTileKind.Sticker, COLOR_STICKER).takeIf { posesStickers },
    )

    /** La porte du réglage (#14265) qui ouvre chaque tuile : une tuile dont le réglage ferme la porte ne s'affiche pas. */
    private val TILE_CAPABILITY: Map<AttachmentTileKind, ComposerCapability> = mapOf(
        AttachmentTileKind.Photo to ComposerCapability.PHOTO_LIBRARY,
        AttachmentTileKind.Camera to ComposerCapability.CAMERA,
        AttachmentTileKind.File to ComposerCapability.FILE,
        AttachmentTileKind.Contact to ComposerCapability.CONTACT,
        AttachmentTileKind.Poll to ComposerCapability.POLL,
        AttachmentTileKind.Location to ComposerCapability.LOCATION,
        AttachmentTileKind.Sticker to ComposerCapability.STICKER,
    )

    private const val COLOR_PHOTO = "9B59B6"
    private const val COLOR_CAMERA = "F8B500"
    private const val COLOR_FILE = "45B7D1"
    private const val COLOR_CONTACT = "5B8DEF"
    private const val COLOR_POLL = "6366F1"
    private const val COLOR_LOCATION = "2ECC71"
    private const val COLOR_STICKER = "6C5CE7"
}

/**
 * Un onglet du tiroir du (+) (iOS `ComposerDrawerTab`, #22111). Pas d'onglet Caméra : la caméra a sa tuile dans l'onglet
 * Plus, l'icône photo du champ et l'appui long de (+) (G5).
 */
public enum class ComposerDrawerTab { Recents, Emoji, Plus }

/**
 * **Les onglets du tiroir du (+)** (iOS `ComposerDrawerTabs`) : Récents · Emoji · Plus, chacun servi seulement si sa
 * porte est câblée. L'onglet Stickers d'iOS n'a pas encore de jumeau : la feuille de stickers d'Android est une feuille
 * modale, ouverte par la tuile Sticker de l'onglet Plus ([ComposerAttachmentLadder.tiles]).
 */
public object ComposerDrawerTabs {
    public fun tabs(recentMedia: Boolean, emoji: Boolean, plusTiles: List<AttachmentTile>): List<ComposerDrawerTab> =
        ComposerDrawerTab.entries.filter { tab ->
            when (tab) {
                ComposerDrawerTab.Recents -> recentMedia
                ComposerDrawerTab.Emoji -> emoji
                ComposerDrawerTab.Plus -> plusTiles.isNotEmpty()
            }
        }

    /** L'onglet montré : celui qu'on a choisi s'il est encore servi, sinon le premier. */
    public fun selected(remembered: ComposerDrawerTab?, tabs: List<ComposerDrawerTab>): ComposerDrawerTab? =
        remembered?.takeIf { it in tabs } ?: tabs.firstOrNull()
}

/** La pastille du (+) (iOS `ComposerPlusBadge`, #22110) : le nombre de pièces en attente. */
public object ComposerPlusBadge {
    public fun count(pending: Int): Int = pending.coerceAtLeast(0)
}
