package me.meeshy.ui.component.composer

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.ComposerAttachmentPolicy
import me.meeshy.sdk.model.composer.ComposerConfiguration
import org.junit.Test

/**
 * L'échelle du (+), devenue l'onglet « Plus » du tiroir (#21965, iOS `ComposerAttachmentLadder`) :
 * photothèque (sans bande des récents), fichier, contact, sondage, position. Une feature, une porte :
 * la caméra vit à l'angle de la plaque, le vocal au micro du champ, l'emoji dans son onglet, le sticker
 * dans la rangée d'outils (#22113). Sur une scène, le même tiroir sert la caméra et le sticker (#23034).
 */
class ComposerAttachmentLadderTest {

    private fun affordances(
        text: Boolean = true,
        images: Boolean = true,
        files: Boolean = true,
        videos: Boolean = true,
        audios: Boolean = true,
        locations: Boolean = true,
        links: Boolean = true,
    ) = ComposerAffordances(
        canSendText = text,
        canSendImages = images,
        canSendFiles = files,
        canSendVideos = videos,
        canSendAudios = audios,
        canSendLocations = locations,
        canSendLinks = links,
    )

    private fun kinds(tiles: List<AttachmentTile>) = tiles.map { it.kind }

    @Test
    fun `l'échelle n'a que les portes qu'aucune autre place ne porte, dans l'ordre d'iOS`() {
        val tiles = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null), showPoll = true)

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Photo,
            AttachmentTileKind.File,
            AttachmentTileKind.Contact,
            AttachmentTileKind.Poll,
            AttachmentTileKind.Location,
        ).inOrder()
    }

    @Test
    fun `ni caméra ni sticker ne redoublent leur porte dans l'échelle d'une conversation (#22113)`() {
        val everything = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null), showPoll = true)

        assertThat(kinds(everything)).containsNoneOf(AttachmentTileKind.Camera, AttachmentTileKind.Sticker)
    }

    @Test
    fun `sur une scène, le tiroir sert la photothèque, la caméra, les fichiers puis le sticker (#23034)`() {
        val tiles = ComposerAttachmentLadder.sceneTiles(picksMedia = true, cameraServed = true, posesStickers = true)

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Photo,
            AttachmentTileKind.Camera,
            AttachmentTileKind.File,
            AttachmentTileKind.Sticker,
        ).inOrder()
        assertThat(tiles.associate { it.kind to it.colorHex })
            .containsExactly(
                AttachmentTileKind.Photo, "9B59B6",
                AttachmentTileKind.Camera, "F8B500",
                AttachmentTileKind.File, "45B7D1",
                AttachmentTileKind.Sticker, "6C5CE7",
            )
    }

    @Test
    fun `une scène sans caméra n'a pas sa tuile, le reste demeure`() {
        val tiles = ComposerAttachmentLadder.sceneTiles(picksMedia = true, cameraServed = false, posesStickers = true)

        assertThat(kinds(tiles)).containsExactly(AttachmentTileKind.Photo, AttachmentTileKind.File, AttachmentTileKind.Sticker).inOrder()
    }

    @Test
    fun `une diapo sans place pour un média ne garde que le sticker, et sans place pour rien le tiroir est vide`() {
        assertThat(kinds(ComposerAttachmentLadder.sceneTiles(picksMedia = false, cameraServed = true, posesStickers = true)))
            .containsExactly(AttachmentTileKind.Sticker)
        assertThat(kinds(ComposerAttachmentLadder.sceneTiles(picksMedia = true, cameraServed = true, posesStickers = false)))
            .containsExactly(AttachmentTileKind.Photo, AttachmentTileKind.Camera, AttachmentTileKind.File).inOrder()
        assertThat(ComposerAttachmentLadder.sceneTiles(picksMedia = false, cameraServed = true, posesStickers = false)).isEmpty()
    }

    @Test
    fun `une scène ne sert ni contact, ni sondage, ni position, qu'elle ne sait pas poser`() {
        val tiles = ComposerAttachmentLadder.sceneTiles(picksMedia = true, cameraServed = true, posesStickers = true)

        assertThat(kinds(tiles)).containsNoneOf(AttachmentTileKind.Contact, AttachmentTileKind.Poll, AttachmentTileKind.Location)
    }

    @Test
    fun `une bande des récents retire la tuile Photos, qu'elle ouvre déjà`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Photo)
        assertThat(kinds(tiles)).contains(AttachmentTileKind.File)
    }

    @Test
    fun `sans droit de capture, pas de tuile Photos, une seule famille suffit`() {
        assertThat(kinds(ComposerAttachmentLadder.tiles(affordances(images = false, videos = false))))
            .doesNotContain(AttachmentTileKind.Photo)
        assertThat(kinds(ComposerAttachmentLadder.tiles(affordances(images = false, videos = true))))
            .contains(AttachmentTileKind.Photo)
        assertThat(kinds(ComposerAttachmentLadder.tiles(affordances(images = true, videos = false))))
            .contains(AttachmentTileKind.Photo)
    }

    @Test
    fun `no file permission drops the file and contact tiles`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(files = false))

        assertThat(kinds(tiles)).containsNoneOf(AttachmentTileKind.File, AttachmentTileKind.Contact)
    }

    @Test
    fun `location tile needs both the permission and the host flag`() {
        assertThat(kinds(ComposerAttachmentLadder.tiles(affordances(locations = false)))).doesNotContain(AttachmentTileKind.Location)
        assertThat(kinds(ComposerAttachmentLadder.tiles(affordances(), showLocation = false))).doesNotContain(AttachmentTileKind.Location)
        assertThat(kinds(ComposerAttachmentLadder.tiles(affordances()))).contains(AttachmentTileKind.Location)
    }

    @Test
    fun `a fully-denied participant gets an empty ladder`() {
        val tiles = ComposerAttachmentLadder.tiles(
            affordances(text = false, images = false, files = false, videos = false, audios = false, locations = false, links = false),
            showPoll = true,
        )

        assertThat(tiles).isEmpty()
    }

    @Test
    fun `a partial subset preserves the canonical order`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(images = false, videos = false, text = false))

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.File,
            AttachmentTileKind.Contact,
            AttachmentTileKind.Location,
        ).inOrder()
    }

    @Test
    fun `each tile carries its iOS parity gradient colour`() {
        val byKind = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null), showPoll = true)
            .associate { it.kind to it.colorHex }

        assertThat(byKind[AttachmentTileKind.Photo]).isEqualTo("9B59B6")
        assertThat(byKind[AttachmentTileKind.File]).isEqualTo("45B7D1")
        assertThat(byKind[AttachmentTileKind.Contact]).isEqualTo("5B8DEF")
        assertThat(byKind[AttachmentTileKind.Poll]).isEqualTo("6366F1")
        assertThat(byKind[AttachmentTileKind.Location]).isEqualTo("2ECC71")
    }

    @Test
    fun `the contact tile rides the file capability since the card travels as a file`() {
        val hostOff = ComposerAttachmentLadder.tiles(affordances(), showContact = false)

        assertThat(kinds(hostOff)).doesNotContain(AttachmentTileKind.Contact)
        assertThat(kinds(hostOff)).contains(AttachmentTileKind.File)
    }

    @Test
    fun `le réglage commentaire offre le fichier et le lieu, la photothèque restant aux récents et à la caméra`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true, configuration = ComposerConfiguration.COMMENT)

        assertThat(kinds(tiles)).containsExactly(AttachmentTileKind.File, AttachmentTileKind.Location).inOrder()
    }

    @Test
    fun `un commentaire dont l'hôte ne sait pas joindre n'a pas d'échelle`() {
        val tiles = ComposerAttachmentLadder.tiles(
            affordances(),
            hasRecentMediaStrip = true,
            configuration = ComposerConfiguration.COMMENT.withoutAttachments(),
        )

        assertThat(tiles).isEmpty()
    }

    @Test
    fun `le réglage conversation ne change rien à l'échelle`() {
        val sans = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true)
        val avec = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true, configuration = ComposerConfiguration.CONVERSATION)

        assertThat(avec).isEqualTo(sans)
    }

    @Test
    fun `sans hôte qui compose un sondage, aucune tuile Sondage ne s'affiche`() {
        assertThat(kinds(ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null)))).doesNotContain(AttachmentTileKind.Poll)
    }

    @Test
    fun `un invité sans droit d'écrire n'a pas la tuile Sondage, la question partant en texte`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(text = false), showPoll = true)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Poll)
        assertThat(kinds(tiles)).contains(AttachmentTileKind.File)
    }

    @Test
    fun `une conversation de bout en bout fermée n'offre pas la tuile Sondage`() {
        assertThat(kinds(ComposerAttachmentLadder.tiles(ComposerAffordances.CLOSED, showPoll = true))).doesNotContain(AttachmentTileKind.Poll)
    }

    @Test
    fun `un tête-à-tête de bout en bout ouvert au texte n'a pas la tuile, l'hôte ne l'y offrant pas`() {
        val offered = me.meeshy.sdk.model.poll.PollComposition.offeredIn(isEndToEnd = true)

        assertThat(kinds(ComposerAttachmentLadder.tiles(ComposerAffordances.TEXT_ONLY, showPoll = offered))).doesNotContain(AttachmentTileKind.Poll)
    }

    @Test
    fun `un commentaire n'offre jamais la tuile Sondage`() {
        val tiles = ComposerAttachmentLadder.tiles(
            ComposerAttachmentPolicy.affordances(null),
            showPoll = true,
            configuration = ComposerConfiguration.COMMENT,
        )

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Poll)
    }
}
