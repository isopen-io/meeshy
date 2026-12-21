package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ContentCardViewsVisibilityTest {

    @Test
    fun `l'auteur voit le nombre de vues de son contenu partage`() {
        assertThat(ContentCardViewsVisibility.shows(ownerId = "u1", viewerId = "u1")).isTrue()
    }

    @Test
    fun `un autre compte ne le voit pas`() {
        assertThat(ContentCardViewsVisibility.shows(ownerId = "u1", viewerId = "u2")).isFalse()
    }

    @Test
    fun `sans auteur ou sans lecteur connu rien ne se montre`() {
        assertThat(ContentCardViewsVisibility.shows(ownerId = null, viewerId = "u1")).isFalse()
        assertThat(ContentCardViewsVisibility.shows(ownerId = "u1", viewerId = null)).isFalse()
        assertThat(ContentCardViewsVisibility.shows(ownerId = "", viewerId = "")).isFalse()
        assertThat(ContentCardViewsVisibility.shows(ownerId = " ", viewerId = " ")).isFalse()
    }
}
