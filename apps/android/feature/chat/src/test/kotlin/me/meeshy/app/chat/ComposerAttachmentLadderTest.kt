package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.ComposerAttachmentPolicy
import me.meeshy.sdk.model.composer.ComposerConfiguration
import org.junit.Test

/**
 * Behaviour of the pure attachment-ladder resolver. Every gate — the two capture
 * capabilities, each per-kind permission, each host-capability `show*` flag, the
 * recent-media suppression — is exercised through the public [ComposerAttachmentLadder.tiles].
 * Colour parity with iOS is locked once, and the concrete posture the chat screen
 * wires today is asserted end to end.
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
    fun `registered user with every capability offers all seven tiles in iOS order`() {
        val tiles = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null))

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Photo,
            AttachmentTileKind.Camera,
            AttachmentTileKind.File,
            AttachmentTileKind.Contact,
            AttachmentTileKind.Location,
            AttachmentTileKind.Voice,
            AttachmentTileKind.Emoji,
        ).inOrder()
    }

    @Test
    fun `a recent-media strip suppresses the dedicated photo tile but keeps camera`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Photo)
        assertThat(kinds(tiles)).contains(AttachmentTileKind.Camera)
    }

    @Test
    fun `no capture permission drops both photo and camera`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(images = false, videos = false))

        assertThat(kinds(tiles)).containsNoneOf(AttachmentTileKind.Photo, AttachmentTileKind.Camera)
    }

    @Test
    fun `video-only capture still yields photo and camera`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(images = false, videos = true))

        assertThat(kinds(tiles)).containsAtLeast(AttachmentTileKind.Photo, AttachmentTileKind.Camera)
    }

    @Test
    fun `image-only capture still yields photo and camera`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(images = true, videos = false))

        assertThat(kinds(tiles)).containsAtLeast(AttachmentTileKind.Photo, AttachmentTileKind.Camera)
    }

    @Test
    fun `host without a camera hides only the camera tile, photo stays`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(), showCamera = false)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Camera)
        assertThat(kinds(tiles)).contains(AttachmentTileKind.Photo)
    }

    @Test
    fun `no file permission drops the file tile`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(files = false))

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.File)
    }

    @Test
    fun `location tile needs both the permission and the host flag`() {
        val permissionOff = ComposerAttachmentLadder.tiles(affordances(locations = false))
        val hostOff = ComposerAttachmentLadder.tiles(affordances(), showLocation = false)
        val both = ComposerAttachmentLadder.tiles(affordances())

        assertThat(kinds(permissionOff)).doesNotContain(AttachmentTileKind.Location)
        assertThat(kinds(hostOff)).doesNotContain(AttachmentTileKind.Location)
        assertThat(kinds(both)).contains(AttachmentTileKind.Location)
    }

    @Test
    fun `voice tile needs both the audio permission and the host flag`() {
        val permissionOff = ComposerAttachmentLadder.tiles(affordances(audios = false))
        val hostOff = ComposerAttachmentLadder.tiles(affordances(), showVoice = false)

        assertThat(kinds(permissionOff)).doesNotContain(AttachmentTileKind.Voice)
        assertThat(kinds(hostOff)).doesNotContain(AttachmentTileKind.Voice)
    }

    @Test
    fun `emoji tile needs both text permission and the host flag`() {
        val readOnly = ComposerAttachmentLadder.tiles(affordances(text = false))
        val hostOff = ComposerAttachmentLadder.tiles(affordances(), showEmoji = false)

        assertThat(kinds(readOnly)).doesNotContain(AttachmentTileKind.Emoji)
        assertThat(kinds(hostOff)).doesNotContain(AttachmentTileKind.Emoji)
    }

    @Test
    fun `a read-only participant still gets the attachment tiles their permissions allow`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(text = false))

        assertThat(kinds(tiles)).contains(AttachmentTileKind.File)
        assertThat(kinds(tiles)).contains(AttachmentTileKind.Photo)
        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Emoji)
    }

    @Test
    fun `a fully-denied participant gets an empty ladder`() {
        val tiles = ComposerAttachmentLadder.tiles(
            affordances(
                text = false,
                images = false,
                files = false,
                videos = false,
                audios = false,
                locations = false,
                links = false,
            ),
        )

        assertThat(tiles).isEmpty()
    }

    @Test
    fun `a partial subset preserves the canonical order`() {
        // Only files + audios permitted → File then Voice, never reordered.
        val tiles = ComposerAttachmentLadder.tiles(
            affordances(images = false, videos = false, locations = false, text = false),
            showContact = false,
        )

        assertThat(kinds(tiles)).containsExactly(AttachmentTileKind.File, AttachmentTileKind.Voice).inOrder()
    }

    @Test
    fun `the posture the chat screen wires today yields every tile but location`() {
        // Camera and Emoji got a live handler in issue #3738 (camera chooser +
        // capture, cursor-aware emoji insertion). Location stays off: the wire
        // field it needs is on ApiMessage/MessageRepository, outside the
        // chat-only perimeter of that lot — see ChatScreen.kt's comment above
        // ladderTiles.
        val tiles = ComposerAttachmentLadder.tiles(
            ComposerAttachmentPolicy.affordances(null),
            showCamera = true,
            showLocation = false,
            showEmoji = true,
            showSticker = true,
            showPoll = true,
        )

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Photo,
            AttachmentTileKind.Camera,
            AttachmentTileKind.File,
            AttachmentTileKind.Contact,
            AttachmentTileKind.Poll,
            AttachmentTileKind.Voice,
            AttachmentTileKind.Emoji,
            AttachmentTileKind.Sticker,
        ).inOrder()
    }

    @Test
    fun `each tile carries its iOS parity gradient colour`() {
        val byKind = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null))
            .associate { it.kind to it.colorHex }

        assertThat(byKind[AttachmentTileKind.Photo]).isEqualTo("9B59B6")
        assertThat(byKind[AttachmentTileKind.Camera]).isEqualTo("F8B500")
        assertThat(byKind[AttachmentTileKind.File]).isEqualTo("45B7D1")
        assertThat(byKind[AttachmentTileKind.Contact]).isEqualTo("5B8DEF")
        assertThat(byKind[AttachmentTileKind.Location]).isEqualTo("2ECC71")
        assertThat(byKind[AttachmentTileKind.Voice]).isEqualTo("E74C3C")
        assertThat(byKind[AttachmentTileKind.Emoji]).isEqualTo("FF9F43")
    }

    @Test
    fun `un hôte qui sait ouvrir la feuille de stickers reçoit la tuile Sticker, en dernier`() {
        val tiles = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null), showSticker = true)

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Photo,
            AttachmentTileKind.Camera,
            AttachmentTileKind.File,
            AttachmentTileKind.Contact,
            AttachmentTileKind.Location,
            AttachmentTileKind.Voice,
            AttachmentTileKind.Emoji,
            AttachmentTileKind.Sticker,
        ).inOrder()
        assertThat(tiles.last().colorHex).isEqualTo("6C5CE7")
    }

    @Test
    fun `sans feuille de stickers chez l'hôte, aucune tuile Sticker ne s'affiche`() {
        val parDefaut = ComposerAttachmentLadder.tiles(affordances())
        val hostOff = ComposerAttachmentLadder.tiles(affordances(), showSticker = false)

        assertThat(kinds(parDefaut)).doesNotContain(AttachmentTileKind.Sticker)
        assertThat(kinds(hostOff)).doesNotContain(AttachmentTileKind.Sticker)
    }

    @Test
    fun `la tuile Sticker suit le droit d'envoyer une image, un sticker partant en image`() {
        val sansImages = ComposerAttachmentLadder.tiles(affordances(images = false), showSticker = true)
        val videosSeules = ComposerAttachmentLadder.tiles(affordances(images = false, videos = true), showSticker = true)

        assertThat(kinds(sansImages)).doesNotContain(AttachmentTileKind.Sticker)
        assertThat(kinds(videosSeules)).doesNotContain(AttachmentTileKind.Sticker)
    }

    @Test
    fun `une conversation de bout en bout n'offre pas la tuile Sticker`() {
        val state = ChatUiState(encryptionMode = "e2ee")

        assertThat(kinds(ComposerAttachmentLadder.tiles(state.composerAffordances, showSticker = true)))
            .doesNotContain(AttachmentTileKind.Sticker)
    }

    @Test
    fun `un réglage qui ferme la porte sticker retire la tuile`() {
        val tiles = ComposerAttachmentLadder.tiles(
            affordances(),
            showSticker = true,
            configuration = ComposerConfiguration.COMMENT.withoutAttachments(),
        )

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Sticker)
    }

    @Test
    fun `the contact tile rides the file capability since the card travels as a file`() {
        val noFiles = ComposerAttachmentLadder.tiles(affordances(files = false))
        val hostOff = ComposerAttachmentLadder.tiles(affordances(), showContact = false)

        assertThat(kinds(noFiles)).doesNotContain(AttachmentTileKind.Contact)
        assertThat(kinds(hostOff)).doesNotContain(AttachmentTileKind.Contact)
        assertThat(kinds(hostOff)).contains(AttachmentTileKind.File)
    }

    @Test
    fun `an end-to-end conversation never offers the contact tile so no card reaches the server in clear`() {
        val state = ChatUiState(encryptionMode = "e2ee")

        assertThat(kinds(ComposerAttachmentLadder.tiles(state.composerAffordances))).doesNotContain(AttachmentTileKind.Contact)
    }

    @Test
    fun `le réglage commentaire offre la caméra, le fichier, le lieu, le vocal et l'emoji, la photothèque restant à la barre`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true, configuration = ComposerConfiguration.COMMENT)

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Camera,
            AttachmentTileKind.File,
            AttachmentTileKind.Location,
            AttachmentTileKind.Voice,
            AttachmentTileKind.Emoji,
        ).inOrder()
    }

    @Test
    fun `un commentaire dont l'hôte ne sait pas joindre ne garde que l'emoji`() {
        val tiles = ComposerAttachmentLadder.tiles(
            affordances(),
            hasRecentMediaStrip = true,
            configuration = ComposerConfiguration.COMMENT.withoutAttachments(),
        )

        assertThat(kinds(tiles)).containsExactly(AttachmentTileKind.Emoji)
    }

    @Test
    fun `le réglage conversation ne change rien à l'échelle`() {
        val sans = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true)
        val avec = ComposerAttachmentLadder.tiles(affordances(), hasRecentMediaStrip = true, configuration = ComposerConfiguration.CONVERSATION)

        assertThat(avec).isEqualTo(sans)
    }

    @Test
    fun `un hôte qui sait composer un sondage reçoit la tuile Sondage, entre Contact et Lieu (#21277)`() {
        val tiles = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null), showPoll = true)

        assertThat(kinds(tiles)).containsExactly(
            AttachmentTileKind.Photo,
            AttachmentTileKind.Camera,
            AttachmentTileKind.File,
            AttachmentTileKind.Contact,
            AttachmentTileKind.Poll,
            AttachmentTileKind.Location,
            AttachmentTileKind.Voice,
            AttachmentTileKind.Emoji,
        ).inOrder()
        assertThat(tiles.first { it.kind == AttachmentTileKind.Poll }.colorHex).isEqualTo("6366F1")
    }

    @Test
    fun `sans hôte qui compose un sondage, aucune tuile Sondage ne s'affiche`() {
        val tiles = ComposerAttachmentLadder.tiles(ComposerAttachmentPolicy.affordances(null))

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Poll)
    }

    @Test
    fun `un invité sans droit d'écrire n'a pas la tuile Sondage, la question partant en texte`() {
        val tiles = ComposerAttachmentLadder.tiles(affordances(text = false), showPoll = true)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Poll)
        assertThat(kinds(tiles)).contains(AttachmentTileKind.File)
    }

    @Test
    fun `une conversation de bout en bout fermée n'offre pas la tuile Sondage`() {
        val tiles = ComposerAttachmentLadder.tiles(ComposerAffordances.CLOSED, showPoll = true)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Poll)
    }

    @Test
    fun `un tête-à-tête de bout en bout ouvert au texte n'a pas la tuile, l'hôte ne l'y offrant pas`() {
        val offered = me.meeshy.sdk.model.poll.PollComposition.offeredIn(isEndToEnd = true)
        val tiles = ComposerAttachmentLadder.tiles(ComposerAffordances.TEXT_ONLY, showPoll = offered)

        assertThat(kinds(tiles)).doesNotContain(AttachmentTileKind.Poll)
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
