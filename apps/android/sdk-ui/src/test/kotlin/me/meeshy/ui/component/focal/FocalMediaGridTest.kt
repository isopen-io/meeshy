package me.meeshy.ui.component.focal

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.focal.FocalMediaGridLayout
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile
import me.meeshy.ui.component.bubble.BubbleImage
import me.meeshy.ui.component.bubble.BubbleVideo
import org.junit.Test

class FocalMediaGridTest {

    private fun content(images: Int = 0, videos: Int = 0) = BubbleContent(
        messageId = "m1",
        text = "",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = null,
        images = List(images) { BubbleImage(attachmentId = "i$it", url = "https://x/$it.jpg") },
        videos = List(videos) { BubbleVideo(attachmentId = "v$it", url = "https://x/$it.mp4") },
        files = List(videos) { BubbleFile(attachmentId = "v$it", name = "v$it.mp4", url = "https://x/$it.mp4", isVideo = true) },
    )

    private val landscape = 4.0 / 3.0

    private fun unknown(count: Int): List<Double?> = List(count) { null }

    @Test
    fun `une image seule sans dimensions remplit 300 par 240`() {
        val sizes = focalCellSizes(unknown(1), 300f, soloVideoRatio = null)
        assertThat(sizes.map { it.width to it.height }).containsExactly(300f to 240f)
    }

    @Test
    fun `une image seule suit son ratio plafonne a 1,6 fois la largeur`() {
        val landscapeSlot = focalCellSizes(listOf(landscape), 300f, soloVideoRatio = null, soloImageSize = 4000 to 3000).single()
        assertThat(landscapeSlot.width to landscapeSlot.height).isEqualTo(300f to 225f)
        val tall = focalCellSizes(listOf(0.25), 300f, soloVideoRatio = null, soloImageSize = 1000 to 4000).single()
        assertThat(tall.width to tall.height).isEqualTo(120f to 480f)
    }

    @Test
    fun `les dimensions d'une image ne touchent pas une grille de deux`() {
        val sizes = focalCellSizes(listOf(landscape, landscape), 300f, null, soloImageSize = 4000 to 3000)
        assertThat(sizes.map { it.height }).containsExactly(111.75f, 111.75f)
    }

    @Test
    fun `une photo seule du fil donne ses dimensions a la loi`() {
        val photo = BubbleImage(attachmentId = "i", url = "u", width = 3000, height = 4000)
        assertThat(focalSoloImageSize(listOf(FocalVisual.Photo(photo, 0)))).isEqualTo(3000 to 4000)
        assertThat(focalSoloImageSize(listOf(FocalVisual.Photo(photo, 0), FocalVisual.Photo(photo, 1)))).isNull()
        assertThat(focalSoloImageSize(listOf(FocalVisual.Photo(photo.copy(width = null), 0)))).isEqualTo(null to 4000)
    }

    @Test
    fun `une vidéo seule suit son format`() {
        val sizes = focalCellSizes(unknown(1), 300f, soloVideoRatio = 16f / 9f)
        assertThat(sizes.single().width).isEqualTo(300f)
        assertThat(sizes.single().height).isEqualTo(169f)
    }

    @Test
    fun `deux médias se partagent la largeur moins l'espacement`() {
        val sizes = focalCellSizes(unknown(2), 300f, null)
        assertThat(sizes.map { it.width }).containsExactly(149f, 149f)
    }

    @Test
    fun `deux paysages tiennent a la hauteur de leur rapport, deux portraits montent plus haut`() {
        val landscapes = focalCellSizes(listOf(landscape, landscape), 300f, null)
        val portraits = focalCellSizes(listOf(0.75, 0.75), 300f, null)
        assertThat(landscapes.map { it.height }).containsExactly(111.75f, 111.75f)
        assertThat(portraits[0].height).isGreaterThan(landscapes[0].height)
        assertThat(portraits[0].height).isGreaterThan(180f)
    }

    @Test
    fun `trois médias se coupent en 60 40 et la hauteur du héros suit son rapport`() {
        val sizes = focalCellSizes(listOf(0.75, landscape, landscape), 300f, null)
        assertThat(sizes[0].width).isWithin(0.01f).of(178.8f)
        assertThat(sizes[1].width).isWithin(0.01f).of(119.2f)
        assertThat(sizes[0].height).isWithin(0.01f).of(238.4f)
        assertThat(sizes[1].height).isWithin(0.01f).of(118.2f)
        assertThat(sizes[1].height * 2 + FocalMediaGridLayout.GRID_SPACING).isWithin(0.01f).of(sizes[0].height)
    }

    @Test
    fun `quatre médias et plus forment deux rangées et la quatrième case compte le reste`() {
        val sizes = focalCellSizes(unknown(7), 300f, null)
        assertThat(sizes).hasSize(4)
        assertThat(sizes.map { it.height }.distinct()).containsExactly(111.75f)
        assertThat(sizes.map { it.overflowCount }).containsExactly(0, 0, 0, 3).inOrder()
    }

    @Test
    fun `aucune case de grille n'est carrée ni à hauteur fixe quand les rapports sont inconnus`() {
        (2..4).forEach { count ->
            val sizes = focalCellSizes(unknown(count), 300f, null)
            assertThat(sizes.none { it.width == it.height }).isTrue()
            assertThat(sizes.map { it.height }).containsNoneOf(180f, 240f)
        }
    }

    @Test
    fun `une colonne étroite réduit la grille sans jamais la dépasser`() {
        val sizes = focalCellSizes(unknown(2), 200f, null)
        assertThat(sizes.sumOf { it.width.toDouble() } + 2).isAtMost(200.0)
    }

    @Test
    fun `une colonne sans largeur garde une case de taille nulle par piece dessinee, jamais une liste trop courte`() {
        listOf(0f, -5f, Float.NaN).forEach { width ->
            assertThat(focalCellSizes(unknown(2), width, null)).hasSize(2)
            assertThat(focalCellSizes(unknown(3), width, null)).hasSize(3)
            assertThat(focalCellSizes(unknown(9), width, null)).hasSize(4)
        }
        assertThat(focalCellSizes(unknown(2), 0f, null).map { it.width to it.height }).containsExactly(0f to 0f, 0f to 0f)
    }

    @Test
    fun `chaque case dit le rapport de son média, ou rien`() {
        val sized = BubbleImage(attachmentId = "a", url = "u", width = 3000, height = 4000)
        val unsized = BubbleImage(attachmentId = "b", url = "u")
        val clip = BubbleVideo(attachmentId = "v", url = "u", width = 1920, height = 1080)
        val silentClip = BubbleVideo(attachmentId = "w", url = "u")
        val ratios = focalCellRatios(
            listOf(
                FocalVisual.Photo(sized, 0),
                FocalVisual.Photo(unsized, 1),
                FocalVisual.Clip(clip, null),
                FocalVisual.Clip(silentClip, null),
            ),
        )
        assertThat(ratios[0]).isWithin(1e-9).of(0.75)
        assertThat(ratios[1]).isNull()
        assertThat(ratios[2]).isWithin(1e-9).of(16.0 / 9.0)
        assertThat(ratios[3]).isNull()
    }

    @Test
    fun `les photos précèdent les vidéos dans la même grille`() {
        val visuals = focalVisuals(content(images = 2, videos = 1))
        assertThat(visuals.map { it.attachmentId }).containsExactly("i0", "i1", "v0").inOrder()
        assertThat((visuals[1] as FocalVisual.Photo).imageIndex).isEqualTo(1)
        assertThat((visuals[2] as FocalVisual.Clip).file).isNotNull()
    }

    @Test
    fun `la protection d'une case vient de sa propre pièce`() {
        val visual = FocalVisual.Photo(BubbleImage("i", "u", isViewOnce = true, viewOnceCount = 2), 0)
        assertThat(visual.media.isViewOnce).isTrue()
        assertThat(visual.media.viewOnceCount).isEqualTo(2)
        assertThat(visual.media.isBlurred).isFalse()
    }
}
