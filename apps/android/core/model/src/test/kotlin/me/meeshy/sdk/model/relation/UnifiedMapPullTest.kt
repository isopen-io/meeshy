package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * LES GLISSEMENTS DE LA CARTE UNIFIÉE ET SON CLAVIER (#22683) — miroir de `UnifiedMapPull` et `UnifiedMapKeys` (iOS,
 * #22642) : ce qu'on tire suit le doigt et revient avant les trois quarts ; ⌘1/2/3 (Ctrl sur Android) choisissent
 * l'affichage.
 */
class UnifiedMapPullTest {

    @Test
    fun `tirer vers le bas suit le doigt`() {
        assertThat(UnifiedMapPull.offset(translationX = 4.0, translationY = 30.0)).isEqualTo(30.0)
    }

    @Test
    fun `vers le haut ou de cote, rien ne bouge - le balayage appartient a la rangee`() {
        assertThat(UnifiedMapPull.offset(translationX = 0.0, translationY = -30.0)).isEqualTo(0.0)
        assertThat(UnifiedMapPull.offset(translationX = 40.0, translationY = 30.0)).isEqualTo(0.0)
    }

    @Test
    fun `la progression va de zero a un sur la course`() {
        assertThat(UnifiedMapPull.progress(0.0)).isEqualTo(0.0)
        assertThat(UnifiedMapPull.progress(40.0)).isEqualTo(0.5)
        assertThat(UnifiedMapPull.progress(200.0)).isEqualTo(1.0)
        assertThat(UnifiedMapPull.progress(-10.0)).isEqualTo(0.0)
    }

    @Test
    fun `relache avant les trois quarts, le geste revient sans effet`() {
        assertThat(UnifiedMapPull.commits(59.9)).isFalse()
        assertThat(UnifiedMapPull.commits(60.0)).isTrue()
    }

    @Test
    fun `les chiffres 1, 2 et 3 choisissent densite, epingles et liste`() {
        assertThat(UnifiedMapKeys.mode(1)).isEqualTo(MapPublicationMode.DENSITY)
        assertThat(UnifiedMapKeys.mode(2)).isEqualTo(MapPublicationMode.PINS)
        assertThat(UnifiedMapKeys.mode(3)).isEqualTo(MapPublicationMode.LIST)
        assertThat(UnifiedMapKeys.mode(4)).isNull()
        assertThat(UnifiedMapKeys.mode(0)).isNull()
    }

    @Test
    fun `fleche haut la personne precedente, fleche bas la suivante`() {
        assertThat(UnifiedMapKeys.step(UnifiedMapKeys.Arrow.UP)).isEqualTo(UnifiedMapRail.Direction.PREVIOUS)
        assertThat(UnifiedMapKeys.step(UnifiedMapKeys.Arrow.DOWN)).isEqualTo(UnifiedMapRail.Direction.NEXT)
    }
}
