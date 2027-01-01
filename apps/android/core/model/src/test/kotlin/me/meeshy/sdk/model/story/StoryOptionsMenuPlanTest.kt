package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.story.StoryOptionsMenuEntry.*
import org.junit.Test

class StoryOptionsMenuPlanTest {

    private fun plan(
        hasStory: Boolean = true,
        isOwn: Boolean = false,
        transcript: Boolean = false,
        compose: Boolean = true,
        remove: Boolean = false,
        visibility: Boolean = false,
    ) = StoryOptionsMenuPlan.resolve(hasStory, isOwn, transcript, compose, remove, canChangeVisibility = visibility)

    @Test
    fun `la story d un autre se signale`() {
        assertThat(plan(transcript = true).sections)
            .containsExactly(listOf(Fullscreen, Transcript), listOf(Share, Compose, ExportVideo, Imager), listOf(Report), listOf(Close))
            .inOrder()
    }

    @Test
    fun `sa propre story se supprime`() {
        assertThat(plan(isOwn = true).sections[2]).containsExactly(Delete)
    }

    @Test
    fun `la moderation lit les vues, change la visibilite et retire la story d un autre`() {
        assertThat(plan(remove = true, visibility = true).sections[2]).containsExactly(Report, Viewers, ChangeVisibility, Remove).inOrder()
    }

    @Test
    fun `sans niveau plus etroit, Visibilite disparait et le reste demeure`() {
        assertThat(plan(remove = true).sections[2]).containsExactly(Report, Viewers, Remove).inOrder()
        assertThat(plan(visibility = true).sections[2]).containsExactly(Report)
    }

    @Test
    fun `la moderation ne retire jamais sa propre story`() {
        assertThat(plan(isOwn = true, remove = true, visibility = true).sections[2]).containsExactly(Delete)
    }

    @Test
    fun `Fermer est la derniere entree pour tout lecteur`() {
        for (bits in 0 until 16) {
            val p = plan(isOwn = bits and 1 != 0, transcript = bits and 2 != 0, compose = bits and 4 != 0, remove = bits and 8 != 0)
            assertThat(p.entries.last()).isEqualTo(Close)
            assertThat(p.sections.last()).containsExactly(Close)
            assertThat(p.entries.toSet()).hasSize(p.entries.size)
            assertThat(p.sections.none { it.isEmpty() }).isTrue()
        }
    }

    @Test
    fun `sans composer la story n offre pas Composer`() {
        assertThat(plan(compose = false).entries).doesNotContain(Compose)
    }

    @Test
    fun `sans story le menu ne garde que la lecture et Fermer`() {
        assertThat(plan(hasStory = false).sections).containsExactly(listOf(Fullscreen), listOf(Close)).inOrder()
    }

    @Test
    fun `une entree non branchee est masquee et sa section vide disparait`() {
        val p = plan(isOwn = true).onlyWired(setOf(Share, Delete))
        assertThat(p.sections).containsExactly(listOf(Share), listOf(Delete), listOf(Close)).inOrder()
    }

    @Test
    fun `rien de branche ne laisse Fermer seul`() {
        assertThat(plan().onlyWired(emptySet()).sections).containsExactly(listOf(Close))
    }

    @Test
    fun `garder dans le Kernel suit l enregistrement de ma story et disparait sans son action`() {
        val plan = StoryOptionsMenuPlan.resolve(hasStory = true, isOwnStory = true, hasAudioTranscript = false, canCompose = false, canKeepInKernel = true)
        assertThat(plan.sections[1]).containsExactly(Share, ExportVideo, KeepInKernel, Imager).inOrder()
        assertThat(plan.onlyWired(setOf(Share)).entries).doesNotContain(KeepInKernel)
        assertThat(plan(isOwn = true).entries).doesNotContain(KeepInKernel)
    }

    @Test
    fun `autoriser la garde du rendu ne s offre que sur ma story, avant la suppression`() {
        fun acting(own: Boolean, offered: Boolean) = StoryOptionsMenuPlan
            .resolve(hasStory = true, isOwnStory = own, hasAudioTranscript = false, canCompose = false, canAllowKeeping = offered).sections[2]
        assertThat(acting(own = true, offered = true)).containsExactly(StoryOptionsMenuEntry.AllowKeeping, Delete).inOrder()
        assertThat(acting(own = true, offered = false)).containsExactly(Delete)
        assertThat(acting(own = false, offered = true)).containsExactly(Report)
    }
}
