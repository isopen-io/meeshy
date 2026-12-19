package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La géométrie de l'orbite d'écoute, iso `AvatarListeningOrbitLayout` iOS (#19854) et la maquette de la vue Amis v2. */
class AvatarListeningOrbitLayoutTest {

    @Test
    fun `un avatar de liste de 44 a son orbite de rayon 33 dans un carre de 82, comme la maquette`() {
        assertThat(AvatarListeningOrbitLayout.fontSize(44f)).isEqualTo(8f)
        assertThat(AvatarListeningOrbitLayout.radius(44f)).isEqualTo(33f)
        assertThat(AvatarListeningOrbitLayout.side(44f)).isEqualTo(82f)
        assertThat(AvatarListeningOrbitLayout.overflow(44f)).isEqualTo(19f)
    }

    @Test
    fun `le rayon passe au-dela de l'anneau de story - avatar sur deux, plus 3, plus 2,5, plus 1,5, plus la demi-police`() {
        val avatar = 56f
        val font = AvatarListeningOrbitLayout.fontSize(avatar)
        assertThat(font).isEqualTo(10f)
        assertThat(AvatarListeningOrbitLayout.radius(avatar)).isEqualTo(avatar / 2 + 3f + 2.5f + 1.5f + font / 2)
    }

    @Test
    fun `l'orbite deborde du cercle jusqu'au haut de ses lettres - 15 pour un avatar de 44, 17 pour 56`() {
        assertThat(AvatarListeningOrbitLayout.reach(44f)).isEqualTo(15f)
        assertThat(AvatarListeningOrbitLayout.reach(56f)).isEqualTo(17f)
    }

    @Test
    fun `la marge reservee complete ce que le bord donne deja, avec un jeu, et n'est jamais negative`() {
        // 44 : 15 de portée + 4 de jeu = 19 ; l'écart de 12 avant le nom en donne déjà 12, il en manque 7.
        assertThat(AvatarListeningOrbitLayout.room(44f, given = 12f, clearance = 4f)).isEqualTo(7f)
        // 56 : 17 + 4 = 21, moins 12.
        assertThat(AvatarListeningOrbitLayout.room(56f, given = 12f, clearance = 4f)).isEqualTo(9f)
        // Un bord qui donne déjà assez ne réclame rien.
        assertThat(AvatarListeningOrbitLayout.room(44f, given = 40f, clearance = 4f)).isEqualTo(0f)
    }

    @Test
    fun `la police ne descend jamais sous 8 et ne depasse pas 14`() {
        assertThat(AvatarListeningOrbitLayout.fontSize(20f)).isEqualTo(8f)
        assertThat(AvatarListeningOrbitLayout.fontSize(52f)).isEqualTo(9f)
        assertThat(AvatarListeningOrbitLayout.fontSize(88f)).isEqualTo(12f)
        assertThat(AvatarListeningOrbitLayout.fontSize(100f)).isEqualTo(13f)
        assertThat(AvatarListeningOrbitLayout.fontSize(400f)).isEqualTo(14f)
    }

    @Test
    fun `l'orbite ne se dessine qu'a partir de 40, et passe au-dela de ce que la decoration peint`() {
        assertThat(AvatarListeningOrbitLayout.isDrawn(39.9f)).isFalse()
        assertThat(AvatarListeningOrbitLayout.isDrawn(40f)).isTrue()
        assertThat(AvatarListeningOrbitLayout.radius(44f, outerRadius = 30.8f)).isWithin(0.001f).of(30.8f + 1.5f + 4f)
        assertThat(AvatarListeningOrbitLayout.radius(44f, outerRadius = 20f)).isEqualTo(33f)
    }

    @Test
    fun `un tour dure 14 secondes et laisse 12 pour cent du cercle vide`() {
        assertThat(AvatarListeningOrbitLayout.TURN_DURATION_MILLIS).isEqualTo(14_000)
        assertThat(AvatarListeningOrbitLayout.CLOSING_GAP).isEqualTo(0.12f)
    }

    @Test
    fun `un texte qui tient reste entier`() {
        val chars = listOf("a", "b", "c")
        assertThat(AvatarListeningOrbitLayout.fitted(chars, listOf(10f, 10f, 10f), circumference = 100f, ellipsisWidth = 5f))
            .isEqualTo(chars)
    }

    @Test
    fun `un texte trop long garde ce qui tient avec les points de suspension, la fin laissee vide`() {
        val chars = List(20) { "x" }
        val fitted = AvatarListeningOrbitLayout.fitted(chars, List(20) { 10f }, circumference = 100f, ellipsisWidth = 5f)
        // La place : 100 × 0,88 = 88 ; 8 lettres (80) + « … » (5) = 85 tiennent, une 9e non.
        assertThat(fitted).isEqualTo(List(8) { "x" } + "…")
    }

    @Test
    fun `le texte commence en haut et chaque lettre se centre sur sa largeur`() {
        val angles = AvatarListeningOrbitLayout.angles(listOf(10f, 20f), radius = 10f)
        assertThat(angles[0]).isEqualTo(0.5f)
        assertThat(angles[1]).isEqualTo(2f)
    }

    @Test
    fun `un emoji n'est jamais coupe en deux sur le tour`() {
        assertThat(AvatarListeningOrbitLayout.graphemes("🎵 Flowers")).isEqualTo(listOf("🎵", " ", "F", "l", "o", "w", "e", "r", "s"))
        assertThat(AvatarListeningOrbitLayout.graphemes("🇵🇹🇳🇬")).isEqualTo(listOf("🇵🇹", "🇳🇬"))
        assertThat(AvatarListeningOrbitLayout.graphemes("👩‍🎤!")).isEqualTo(listOf("👩‍🎤", "!"))
        assertThat(AvatarListeningOrbitLayout.graphemes("❤️")).isEqualTo(listOf("❤️"))
    }
}
