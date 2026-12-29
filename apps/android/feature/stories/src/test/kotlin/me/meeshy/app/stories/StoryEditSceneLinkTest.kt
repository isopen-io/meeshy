package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.StoryTextEffect
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.model.composer.ComposerObjectKind
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneMentionVariant
import org.junit.Test

/**
 * #26804, #26805 — une story rouverte garde ses liens posés, leurs emplacements et l'effet de ses mentions ; un brouillon aussi.
 */
class StoryEditSceneLinkTest {

    private val post: ApiPost = StoryEditFixtures.json.decodeFromString(
        ApiPost.serializer(),
        """
        { "id": "p1", "type": "STORY", "visibility": "FRIENDS", "content": "", "originalLanguage": "fr",
          "author": { "id": "${StoryEditFixtures.ME}", "username": "me" },
          "storyEffects": {
            "stickerObjects": [
              { "id": "l", "emoji": "🔗", "templateId": "link.pill", "x": 0.3, "y": 0.4, "scale": 1.3, "rotation": 4, "zIndex": 2, "baseSize": 140,
                "slots": { "linkUrl": "https://exemple.fr/menu", "linkHost": "exemple.fr", "linkTitle": "Le menu" } },
              { "id": "h", "emoji": "🕐", "templateId": "time.digital", "x": 0.7, "y": 0.4, "scale": 1, "rotation": 0, "zIndex": 3, "slots": { "time": "14:07" } }
            ],
            "textObjects": [
              { "id": "m", "text": "@lea", "x": 0.5, "y": 0.8, "scale": 1, "rotation": 0, "zIndex": 4, "fontSize": 64,
                "referenceUserId": "u1", "textStyle": "neon", "textColor": "FFFFFF", "textEffect": "neonPink" }
            ] } }
        """.trimIndent(),
    )
    private val opening = StoryEditFixtures.opening(post)
    private val opened = StoryEditFixtures.opened(opening)

    private fun saved(state: StoryComposerUiState) = (StoryEditMerge.plan(opening, state, "fr") as StoryEditPlan.Ready).optimistic.storyEffects!!

    @Test
    fun `a posed link opens with its form and its slots, another template stays on the scene untouched`() {
        val link = opening.slide.stickers.single()

        assertThat(link.templateId).isEqualTo(SceneLinkStyle.PILL)
        assertThat(link.slots).isEqualTo(mapOf("linkUrl" to "https://exemple.fr/menu", "linkHost" to "exemple.fr", "linkTitle" to "Le menu"))
        assertThat(link.isPosedLink).isTrue()
        assertThat(saved(opened)).isEqualTo(opening.effects)
    }

    @Test
    fun `a form changed while editing is saved, its address with it`() {
        val restyled = StoryComposerStyleReducer.next(opened, SceneObjectRef(ComposerObjectKind.STICKER, "l"))

        val stickers = saved(restyled).stickerObjects!!

        val link = stickers.first { it.id == "l" }
        assertThat(link.templateId).isEqualTo(SceneLinkStyle.BUTTON)
        assertThat(link.slots).containsEntry(SceneLink.URL_SLOT, "https://exemple.fr/menu")
        assertThat(link.baseSize).isEqualTo(opening.effects.stickerObjects!!.first { it.id == "l" }.baseSize)
        assertThat(stickers.first { it.id == "h" }).isEqualTo(opening.effects.stickerObjects!!.first { it.id == "h" })
    }

    @Test
    fun `a neon mention keeps its effect, and the next look saves its own`() {
        val mention = opening.slide.elements.single()
        assertThat(mention.effect).isEqualTo(StoryTextEffect.NEON_PINK)

        val dressed = opened.copy(deck = opened.deck.updateTextElement("m") { it.wearing(SceneMentionVariant.ordered.first { v -> v.id == "note" }.look) })

        val text = saved(dressed).textObjects.single()
        assertThat(text.textStyle).isEqualTo(StoryTextStyle.NOTE.wire)
        assertThat(text.textEffect).isNull()
        assertThat(text.referenceUserId).isEqualTo("u1")
    }

    @Test
    fun `a neon text published without a glow opens without one`() {
        val plain = opening.effects.textObjects.single().copy(textEffect = null)

        assertThat(plain.toElement().shownEffect).isEqualTo(StoryTextEffect.NONE)
        assertThat(plain.toElement().toTextObject(sourceLanguage = "fr").textEffect).isNull()
    }

    @Test
    fun `a draft keeps the link, its slots and the effect of the mention`() {
        val deck = opened.deck

        val rebuilt = deck.toDraftSnapshot(StoryVisibility.PUBLIC, null, "2026-12-29T12:00:00Z").toDeck()!!.selectedSlide

        assertThat(rebuilt.stickers.single().slots).isEqualTo(opening.slide.stickers.single().slots)
        assertThat(rebuilt.stickers.single().templateId).isEqualTo(SceneLinkStyle.PILL)
        assertThat(rebuilt.elements.single().effect).isEqualTo(StoryTextEffect.NEON_PINK)
    }
}
