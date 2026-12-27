package me.meeshy.ui.component.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.ComposerAttachmentPolicy
import me.meeshy.sdk.model.composer.ComposerCapability
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance
import me.meeshy.sdk.model.guest.GuestAttachmentKind
import me.meeshy.sdk.model.poll.PollComposition
import org.junit.Test

/**
 * Les onglets du panneau d'ajout du (+) (#24434, iOS `ComposerDrawerTab` + `ComposerDrawerTabs`) : neuf onglets dans l'ordre
 * de la planche (décision 21), Récents et Emoji retenus hors du panneau (#23181), et chaque onglet servi seulement si sa
 * porte l'est (loi 3) — l'offre se DÉRIVE des tuiles de l'échelle, donc des droits, des portes de l'hôte et du réglage.
 */
class ComposerDrawerTabsTest {

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun tabsOf(
        affordances: ComposerAffordances,
        configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
        showContact: Boolean = true,
        showPoll: Boolean = true,
        showSticker: Boolean = true,
        asking: ComposerDrawerTab? = null,
    ): List<ComposerDrawerTab> {
        val canCapture = affordances.canSendImages || affordances.canSendVideos
        val tiles = ComposerAttachmentLadder.tiles(
            affordances,
            hasRecentMediaStrip = true,
            showContact = showContact,
            showLocation = true,
            showPoll = showPoll,
            showSticker = showSticker,
            configuration = configuration,
            showCamera = true,
        )
        val offer = ComposerAttachmentOffer.of(
            tiles = tiles,
            recentMediaStrip = canCapture && configuration.offers(ComposerCapability.PHOTO_LIBRARY),
            emoji = affordances.canSendText,
        )
        return ComposerDrawerTabs.tabs(offer, asking = asking)
    }

    @Test
    fun `les neuf onglets suivent l'ordre de la planche et d'iOS`() {
        assertThat(ComposerDrawerTab.entries).containsExactly(
            ComposerDrawerTab.Recents, ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy, ComposerDrawerTab.Stickers,
            ComposerDrawerTab.Poll, ComposerDrawerTab.Location, ComposerDrawerTab.Contact, ComposerDrawerTab.Emoji,
            ComposerDrawerTab.Kernel,
        ).inOrder()
    }

    @Test
    fun `une conversation ouverte sert Galerie, Meeshy, Stickers, Sondage, Position et Contact — ni Récents, ni Emoji, ni Plus`() {
        assertThat(tabsOf(everything)).containsExactly(
            ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy, ComposerDrawerTab.Stickers, ComposerDrawerTab.Poll,
            ComposerDrawerTab.Location, ComposerDrawerTab.Contact,
        ).inOrder()
    }

    @Test
    fun `un onglet retenu est servi tant qu'on le demande, à son rang`() {
        assertThat(tabsOf(everything, asking = ComposerDrawerTab.Emoji)).containsExactly(
            ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy, ComposerDrawerTab.Stickers, ComposerDrawerTab.Poll,
            ComposerDrawerTab.Location, ComposerDrawerTab.Contact, ComposerDrawerTab.Emoji,
        ).inOrder()
        assertThat(ComposerDrawerTabs.asked(ComposerDrawerTab.Emoji)).isEqualTo(ComposerDrawerTab.Emoji)
        assertThat(ComposerDrawerTabs.asked(ComposerDrawerTab.Stickers)).isNull()
    }

    @Test
    fun `une conversation chiffrée de bout en bout n'offre aucun onglet mort — ni sondage, ni pièce, ni lieu, ni contact`() {
        val tabs = tabsOf(ComposerAffordances.TEXT_ONLY, showPoll = PollComposition.offeredIn(isEndToEnd = true))

        assertThat(tabs).isEmpty()
    }

    @Test
    fun `un invité sur un lien restreint n'a ni Contact ni Position, et Meeshy seulement si une famille de fichiers est ouverte`() {
        val allowance = GuestAttachmentAllowance(listOf(GuestAttachmentKind.IMAGE))
        val affordances = ComposerAttachmentPolicy.affordances(null, allowance)

        val tabs = tabsOf(affordances, showContact = allowance.offersContactsAndPlaces)

        assertThat(tabs).containsNoneOf(ComposerDrawerTab.Contact, ComposerDrawerTab.Location)
        assertThat(tabs).containsAtLeast(ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy).inOrder()
        val closed = GuestAttachmentAllowance(emptyList())
        assertThat(tabsOf(ComposerAttachmentPolicy.affordances(null, closed), showContact = closed.offersContactsAndPlaces))
            .containsNoneOf(ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy, ComposerDrawerTab.Contact, ComposerDrawerTab.Location)
    }

    @Test
    fun `un commentaire n'offre ni Sondage ni Contact, que son réglage ferme`() {
        val tabs = tabsOf(everything, configuration = ComposerConfiguration.COMMENT)

        assertThat(tabs).containsExactly(
            ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy, ComposerDrawerTab.Stickers, ComposerDrawerTab.Location,
        ).inOrder()
    }

    @Test
    fun `sans feuille de stickers servie, pas d'onglet Stickers — sans Kernel servi, pas de My Kernel`() {
        assertThat(tabsOf(everything, showSticker = false)).doesNotContain(ComposerDrawerTab.Stickers)
        assertThat(tabsOf(everything)).doesNotContain(ComposerDrawerTab.Kernel)
    }

    @Test
    fun `la caméra garde un chemin visible — sans photothèque, la Galerie est servie par la seule caméra (G5)`() {
        val tiles = listOf(AttachmentTile(AttachmentTileKind.Camera, "F8B500"))
        val offer = ComposerAttachmentOffer.of(tiles = tiles)

        assertThat(offer.camera).isTrue()
        assertThat(ComposerDrawerTabs.tabs(offer)).containsExactly(ComposerDrawerTab.Gallery)
        assertThat(ComposerDrawerTabs.galleryDoor(offer)).isEqualTo(AttachmentTileKind.Camera)
        assertThat(ComposerDrawerTabs.galleryDoor(offer.copy(photoLibrary = true))).isEqualTo(AttachmentTileKind.Photo)
    }

    @Test
    fun `chaque porte d'onglet rappelle la tuile qu'il remplace, aucune n'est morte`() {
        assertThat(ComposerDrawerTab.Meeshy.door).isEqualTo(AttachmentTileKind.File)
        assertThat(ComposerDrawerTab.Stickers.door).isEqualTo(AttachmentTileKind.Sticker)
        assertThat(ComposerDrawerTab.Poll.door).isEqualTo(AttachmentTileKind.Poll)
        assertThat(ComposerDrawerTab.Location.door).isEqualTo(AttachmentTileKind.Location)
        assertThat(ComposerDrawerTab.Contact.door).isEqualTo(AttachmentTileKind.Contact)
        assertThat(ComposerDrawerTab.Recents.door).isNull()
        assertThat(ComposerDrawerTab.Emoji.door).isNull()
        assertThat(ComposerDrawerTab.Kernel.door).isNull()
    }

    @Test
    fun `les pages lourdes attendent leur visite, comme iOS`() {
        assertThat(ComposerDrawerTab.entries.filter { it.defersMount }).containsExactly(
            ComposerDrawerTab.Stickers, ComposerDrawerTab.Poll, ComposerDrawerTab.Location, ComposerDrawerTab.Contact,
            ComposerDrawerTab.Emoji, ComposerDrawerTab.Kernel,
        ).inOrder()
    }

    @Test
    fun `le panneau s'ouvre sur son premier onglet servi, et un onglet disparu y ramène`() {
        val tabs = listOf(ComposerDrawerTab.Gallery, ComposerDrawerTab.Meeshy)

        assertThat(ComposerDrawerTabs.selected(remembered = null, tabs = tabs)).isEqualTo(ComposerDrawerTab.Gallery)
        assertThat(ComposerDrawerTabs.selected(remembered = ComposerDrawerTab.Meeshy, tabs = tabs)).isEqualTo(ComposerDrawerTab.Meeshy)
        assertThat(ComposerDrawerTabs.selected(remembered = ComposerDrawerTab.Poll, tabs = tabs)).isEqualTo(ComposerDrawerTab.Gallery)
        assertThat(ComposerDrawerTabs.selected(remembered = null, tabs = emptyList())).isNull()
    }

    @Test
    fun `seule la Galerie, photothèque câblée, passe le relais tout en haut (#26142)`() {
        val wired = ComposerAttachmentOffer(recentMediaStrip = true)

        assertThat(ComposerDrawerTab.entries.filter { ComposerDrawerTabs.opensLibraryAtTop(it, wired) })
            .containsExactly(ComposerDrawerTab.Gallery)
        assertThat(ComposerDrawerTabs.opensLibraryAtTop(ComposerDrawerTab.Gallery, ComposerAttachmentOffer(photoLibrary = true))).isTrue()
        assertThat(ComposerDrawerTabs.opensLibraryAtTop(ComposerDrawerTab.Gallery, ComposerAttachmentOffer(camera = true))).isFalse()
        assertThat(ComposerDrawerTabs.opensLibraryAtTop(null, wired)).isFalse()
    }

    @Test
    fun `le (+) porte le nombre de pièces jointes, jamais négatif (#22110)`() {
        assertThat(ComposerPlusBadge.count(pending = 0)).isEqualTo(0)
        assertThat(ComposerPlusBadge.count(pending = 3)).isEqualTo(3)
        assertThat(ComposerPlusBadge.count(pending = -1)).isEqualTo(0)
    }

    @Test
    fun `sortir du Kernel rend l'onglet d'avant, ou le premier du panneau s'il n'y est plus`() {
        val tabs = listOf(ComposerDrawerTab.Gallery, ComposerDrawerTab.Contact, ComposerDrawerTab.Kernel)

        assertThat(ComposerDrawerTabs.leftFor(ComposerDrawerTab.Kernel, before = ComposerDrawerTab.Contact, tabs)).isEqualTo(ComposerDrawerTab.Contact)
        assertThat(ComposerDrawerTabs.leftFor(ComposerDrawerTab.Kernel, before = ComposerDrawerTab.Emoji, tabs)).isEqualTo(ComposerDrawerTab.Gallery)
        assertThat(ComposerDrawerTabs.leftFor(ComposerDrawerTab.Kernel, before = null, tabs)).isEqualTo(ComposerDrawerTab.Gallery)
    }
}
