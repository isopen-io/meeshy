package me.meeshy.app.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * La géométrie de la surcouche d'appui long, miroir de iOS `MessageOverlayMenu` (#21925) : barre de réactions de 52,
 * écart de 12, aperçu à l'échelle 1 (plancher 60 %, défilement au-delà, `MessageOverlayPreviewFit`), écart de 6, menu
 * d'actions. Tout est en dp, comme les points d'iOS ; seul le résultat observable est vérifié.
 */
class MessageOverlayLayoutTest {

    private val eps = 0.01f

    private fun cluster(
        bubble: OverlayRect,
        screenWidth: Float = 400f,
        screenHeight: Float = 900f,
        safeTop: Float = 48f,
        safeBottom: Float = 34f,
        menuHeight: Float = 260f,
        isOutgoing: Boolean = true,
        showsEmojiBar: Boolean = true,
    ): MessageOverlayCluster = MessageOverlayLayout.compute(
        bubble = bubble,
        screenWidth = screenWidth,
        screenHeight = screenHeight,
        safeTop = safeTop,
        safeBottom = safeBottom,
        menuHeight = menuHeight,
        isOutgoing = isOutgoing,
        showsEmojiBar = showsEmojiBar,
    )

    @Test
    fun `une bulle qui tient se pose a l'echelle 1, sans plafond de hauteur`() {
        val c = cluster(OverlayRect(left = 60f, top = 300f, width = 200f, height = 400f), screenHeight = 2000f, safeTop = 0f, safeBottom = 0f)
        assertEquals(1f, c.scale, eps)
        assertEquals(400f, c.preview.height, eps)
        assertEquals(200f, c.preview.width, eps)
        assertFalse(c.scrollsInternally)
    }

    @Test
    fun `une bulle trop haute se reduit juste assez pour tenir avec son chrome`() {
        // available = (900-34-12) - (48+12) = 794 ; chrome = 52+12+6+260 = 330 ; room = 464 ; 464/600 = 0.773
        val c = cluster(OverlayRect(left = 60f, top = 300f, width = 200f, height = 600f))
        assertEquals(464f / 600f, c.scale, eps)
        assertEquals(464f, c.preview.height, eps)
        assertFalse(c.scrollsInternally)
    }

    @Test
    fun `sous le plancher de 60 pour cent l'apercu defile dans son cadre`() {
        val c = cluster(OverlayRect(left = 60f, top = 300f, width = 200f, height = 2000f))
        assertEquals(MessageOverlayLayout.PREVIEW_SCALE_FLOOR, c.scale, eps)
        assertEquals(0.6f, MessageOverlayLayout.PREVIEW_SCALE_FLOOR, eps)
        assertEquals(464f, c.preview.height, eps)
        assertEquals(120f, c.preview.width, eps)
        assertTrue(c.scrollsInternally)
    }

    @Test
    fun `l'apercu garde toujours 60 de place, meme sur un ecran minuscule`() {
        val c = cluster(OverlayRect(left = 10f, top = 20f, width = 100f, height = 400f), screenHeight = 120f, safeTop = 40f, safeBottom = 40f, menuHeight = 200f)
        assertEquals(60f, c.preview.height, eps)
        assertTrue(c.scale.isFinite())
    }

    @Test
    fun `l'ecart barre-apercu vaut 12 et l'ecart apercu-menu vaut 6`() {
        val menuHeight = 260f
        val c = cluster(OverlayRect(left = 60f, top = 400f, width = 200f, height = 120f), menuHeight = menuHeight)
        val bar = c.emojiBar!!
        assertEquals(c.preview.top - 12f - 52f / 2f, bar.y, eps)
        assertEquals(c.preview.bottom + 6f + menuHeight / 2f, c.actionMenu.y, eps)
    }

    @Test
    fun `sans reaction ouverte, pas de barre et l'apercu reste a sa place`() {
        val bubble = OverlayRect(left = 60f, top = 400f, width = 200f, height = 120f)
        val c = cluster(bubble, showsEmojiBar = false)
        assertNull(c.emojiBar)
        assertEquals(bubble.top, c.preview.top, eps)
    }

    @Test
    fun `le cluster part de la cellule, l'apercu se pose sur la bulle source`() {
        val bubble = OverlayRect(left = 60f, top = 400f, width = 200f, height = 120f)
        val c = cluster(bubble)
        assertEquals(bubble.top, c.preview.top, eps)
        assertEquals(bubble.left, c.preview.left, eps)
    }

    @Test
    fun `une bulle trop haute dans l'ecran fait remonter le cluster, jamais la liste`() {
        val menuHeight = 260f
        val c = cluster(OverlayRect(left = 60f, top = 820f, width = 200f, height = 120f), menuHeight = menuHeight)
        assertEquals(900f - 34f - 12f, c.actionMenu.y + menuHeight / 2f, eps)
    }

    @Test
    fun `une bulle collee en haut descend sous la zone sure`() {
        val c = cluster(OverlayRect(left = 60f, top = 4f, width = 200f, height = 120f), safeTop = 48f)
        assertEquals(60f + 26f, c.emojiBar!!.y, eps)
    }

    @Test
    fun `l'apercu reduit s'ancre au bord de la bulle, fin pour les miens, debut pour les autres`() {
        val bubble = OverlayRect(left = 100f, top = 300f, width = 200f, height = 2000f)
        val mine = cluster(bubble, isOutgoing = true)
        val theirs = cluster(bubble, isOutgoing = false)
        assertEquals(bubble.right, mine.preview.right, eps)
        assertEquals(bubble.left, theirs.preview.left, eps)
    }

    @Test
    fun `le menu a la largeur de l'apercu de conversation et reste dans l'ecran`() {
        assertEquals((400f - 24f) * 0.8f, MessageOverlayLayout.menuWidth(400f), eps)
        assertEquals(560f * 0.8f, MessageOverlayLayout.menuWidth(1200f), eps)
        val c = cluster(OverlayRect(left = 360f, top = 400f, width = 30f, height = 60f), isOutgoing = true)
        assertEquals(400f - 16f - MessageOverlayLayout.menuWidth(400f) / 2f, c.actionMenu.x, eps)
    }

    @Test
    fun `la bande d'emojis vaut 280 fois 1,4, bornee a la largeur entre les marges`() {
        assertEquals(392f, MessageOverlayLayout.emojiBarWidth(1000f), eps)
        assertEquals(411f - 32f, MessageOverlayLayout.emojiBarWidth(411f), eps)
        val c = cluster(OverlayRect(left = 360f, top = 400f, width = 30f, height = 60f), isOutgoing = true)
        assertEquals(400f - 16f - MessageOverlayLayout.emojiBarWidth(400f) / 2f, c.emojiBar!!.x, eps)
    }

    @Test
    fun `le menu trop long est borne pour laisser sa place a l'apercu`() {
        // available = 794 ; 794 - (52+12) - 6 - 60 = 664
        assertEquals(664f, MessageOverlayLayout.menuMaxHeight(screenHeight = 900f, safeTop = 48f, safeBottom = 34f, showsEmojiBar = true), eps)
        assertEquals(728f, MessageOverlayLayout.menuMaxHeight(screenHeight = 900f, safeTop = 48f, safeBottom = 34f, showsEmojiBar = false), eps)
    }

    @Test
    fun `le calcul est deterministe`() {
        val bubble = OverlayRect(left = 60f, top = 400f, width = 200f, height = 120f)
        assertEquals(cluster(bubble), cluster(bubble))
    }
}
