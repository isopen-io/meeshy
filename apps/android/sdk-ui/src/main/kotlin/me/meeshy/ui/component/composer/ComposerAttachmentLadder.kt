package me.meeshy.ui.component.composer

import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration

/**
 * Les tuiles de l'échelle du (+), dans l'ordre d'iOS (`ComposerAttachmentTileKind`) : photothèque, caméra, fichier, contact,
 * sondage, position, sticker. Dans la barre de saisie, chacune est la PORTE d'un onglet du panneau d'ajout
 * ([ComposerDrawerTab.door], #24434) ; ni vocal, au micro du champ, ni emoji, à la bande (#22113). La caméra garde trois
 * chemins (G5 de la planche du 2026-12-17) : l'icône photo du champ, l'appui long de (+) et la puce « Caméra » des filtres
 * de la Galerie — le seul chemin VISIBLE quand l'icône photo cède sa place au texte d'une ligne étroite ou à la langue du
 * champ en focus, et un appui long n'est jamais le seul (loi 1). Sur une scène, le tiroir est la porte « Ajouter »
 * elle-même (#23034) : [ComposerAttachmentLadder.sceneTiles] y sert la caméra et le sticker, en grille.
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
 *    disparaît quand la bande des récents (la page de la Galerie) ouvre déjà la photothèque.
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
 * **Ce que l'hôte sait ouvrir** (iOS `ComposerAttachmentOffer`) : chaque booléen est une porte, et une porte fermée n'a pas
 * d'onglet (planche `panneau-d-ajout-vue-finale`, loi 3 — jamais un onglet mort). L'offre se DÉRIVE des tuiles de
 * l'échelle ([of]), donc des droits, des portes de l'hôte et du réglage : aucune règle de droit n'est réécrite ici.
 *
 * [camera] n'a pas d'onglet : c'est la puce d'action « Caméra » des filtres de la Galerie, le chemin VISIBLE que la caméra
 * garde quand l'icône photo du champ cède sa place (G5). Sans photothèque, elle sert seule la Galerie.
 */
public data class ComposerAttachmentOffer(
    val photoLibrary: Boolean = false,
    val camera: Boolean = false,
    /** La bande des médias récents : la page de la Galerie (et de Récents, quand on le demande). */
    val recentMediaStrip: Boolean = false,
    val file: Boolean = false,
    val contact: Boolean = false,
    val poll: Boolean = false,
    val location: Boolean = false,
    /** L'onglet Stickers : la porte de la feuille de stickers, dont le choix rejoint l'hôte. */
    val sticker: Boolean = false,
    /** L'onglet Emoji, retenu hors du panneau sauf demandé (#23181). */
    val emoji: Boolean = false,
    /** L'onglet My Kernel (#24444) : un compte à qui le Kernel est servi, dans une conversation qui prend ses fichiers. */
    val kernel: Boolean = false,
) {
    public companion object {
        /** L'offre que portent les tuiles de [ComposerAttachmentLadder.tiles], plus ce qui n'a pas de tuile. */
        public fun of(
            tiles: List<AttachmentTile>,
            recentMediaStrip: Boolean = false,
            emoji: Boolean = false,
            kernel: Boolean = false,
        ): ComposerAttachmentOffer {
            val kinds = tiles.mapTo(HashSet()) { it.kind }
            return ComposerAttachmentOffer(
                photoLibrary = AttachmentTileKind.Photo in kinds,
                camera = AttachmentTileKind.Camera in kinds,
                recentMediaStrip = recentMediaStrip,
                file = AttachmentTileKind.File in kinds,
                contact = AttachmentTileKind.Contact in kinds,
                poll = AttachmentTileKind.Poll in kinds,
                location = AttachmentTileKind.Location in kinds,
                sticker = AttachmentTileKind.Sticker in kinds,
                emoji = emoji,
                kernel = kernel,
            )
        }
    }
}

/**
 * **Un onglet du panneau d'ajout du (+)** (iOS `ComposerDrawerTab`, #22444, #24434) : Récents · Galerie · Meeshy · Stickers
 * · Sondage · Position · Contact · Emoji · My Kernel, dans l'ordre de la planche (décision 21) et des vecteurs de K56.
 * Chaque tuile de l'ancien « Plus » est devenue un onglet (loi 2) : [door] est la tuile qu'il remplace, celle que sa page
 * ouvre ; `null` pour un onglet qui porte son contenu. Ni caméra (la puce des filtres de la Galerie, G5) ni vocal (le micro
 * du champ). [defersMount] : une feuille, une carte, le carnet ou le coffre ne se construisent qu'à la première visite.
 */
public enum class ComposerDrawerTab(public val door: AttachmentTileKind?, public val defersMount: Boolean) {
    Recents(door = null, defersMount = false),
    Gallery(door = AttachmentTileKind.Photo, defersMount = false),
    Meeshy(door = AttachmentTileKind.File, defersMount = false),
    Stickers(door = AttachmentTileKind.Sticker, defersMount = true),
    Poll(door = AttachmentTileKind.Poll, defersMount = true),
    Location(door = AttachmentTileKind.Location, defersMount = true),
    Contact(door = AttachmentTileKind.Contact, defersMount = true),
    Emoji(door = null, defersMount = true),
    Kernel(door = null, defersMount = true),
}

/**
 * **Les onglets servis** (iOS `ComposerDrawerTabs`) : chacun seulement si l'offre ouvre sa porte (loi 3). Récents et Emoji
 * sont RETENUS ([withheld], #23181) : la Galerie ouvre le panneau et l'emoji garde sa porte dans la bande ; un onglet
 * retenu ne se sert que le temps qu'on le DEMANDE (`asking`, #24356).
 */
public object ComposerDrawerTabs {
    public val withheld: Set<ComposerDrawerTab> = setOf(ComposerDrawerTab.Recents, ComposerDrawerTab.Emoji)

    public fun tabs(offer: ComposerAttachmentOffer, asking: ComposerDrawerTab? = null): List<ComposerDrawerTab> =
        ComposerDrawerTab.entries.filter { (it !in withheld || it == asking) && isServed(it, offer) }

    /** L'onglet retenu que demande une sélection ; `null` pour un onglet ordinaire. */
    public fun asked(selection: ComposerDrawerTab?): ComposerDrawerTab? = selection?.takeIf { it in withheld }

    /** L'onglet montré : celui qu'on a choisi s'il est encore servi, sinon le premier. */
    public fun selected(remembered: ComposerDrawerTab?, tabs: List<ComposerDrawerTab>): ComposerDrawerTab? =
        remembered?.takeIf { it in tabs } ?: tabs.firstOrNull()

    /** L'onglet que rend « Sortir » de [tab] : celui d'où l'on venait s'il est encore servi, sinon le premier autre. */
    public fun leftFor(tab: ComposerDrawerTab, before: ComposerDrawerTab?, tabs: List<ComposerDrawerTab>): ComposerDrawerTab =
        before?.takeIf { it in tabs && it != tab } ?: tabs.firstOrNull { it != tab } ?: tab

    /** Ce que la page de la Galerie ouvre quand elle ne porte pas la bande : la photothèque, à défaut la caméra (G5). */
    public fun galleryDoor(offer: ComposerAttachmentOffer): AttachmentTileKind? = when {
        offer.photoLibrary || offer.recentMediaStrip -> AttachmentTileKind.Photo
        offer.camera -> AttachmentTileKind.Camera
        else -> null
    }

    /**
     * Tout en haut, la Galerie passe le relais à la photothèque du système (décision porteur, #26142, iOS
     * `ComposerGrownTab`) ; les autres onglets grandissent, et la Galerie aussi quand l'hôte n'a pas de photothèque.
     */
    public fun opensLibraryAtTop(tab: ComposerDrawerTab?, offer: ComposerAttachmentOffer): Boolean =
        tab == ComposerDrawerTab.Gallery && galleryDoor(offer) == AttachmentTileKind.Photo

    private fun isServed(tab: ComposerDrawerTab, offer: ComposerAttachmentOffer): Boolean = when (tab) {
        ComposerDrawerTab.Recents -> offer.recentMediaStrip
        ComposerDrawerTab.Gallery -> offer.photoLibrary || offer.recentMediaStrip || offer.camera
        ComposerDrawerTab.Meeshy -> offer.file
        ComposerDrawerTab.Stickers -> offer.sticker
        ComposerDrawerTab.Poll -> offer.poll
        ComposerDrawerTab.Location -> offer.location
        ComposerDrawerTab.Contact -> offer.contact
        ComposerDrawerTab.Emoji -> offer.emoji
        ComposerDrawerTab.Kernel -> offer.kernel
    }
}

/** La pastille du (+) (iOS `ComposerPlusBadge`, #22110) : le nombre de pièces en attente. */
public object ComposerPlusBadge {
    public fun count(pending: Int): Int = pending.coerceAtLeast(0)
}
