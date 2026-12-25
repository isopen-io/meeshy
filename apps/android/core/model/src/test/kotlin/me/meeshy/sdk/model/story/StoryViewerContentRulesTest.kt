package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class StoryViewerContentRulesTest {

    @Test
    fun `no override leaves the reader chain untouched`() {
        assertThat(StoryViewerContentRules.viewerLanguageChain(listOf("fr", "en"), null)).containsExactly("fr", "en").inOrder()
        assertThat(StoryViewerContentRules.viewerLanguageChain(listOf("fr", "en"), "")).containsExactly("fr", "en").inOrder()
    }

    @Test
    fun `an exploration language leads the chain and leaves its former rank`() {
        assertThat(StoryViewerContentRules.viewerLanguageChain(listOf("fr", "en", "es"), "en"))
            .containsExactly("en", "fr", "es").inOrder()
    }

    @Test
    fun `an exploration language absent from the chain is simply prepended`() {
        assertThat(StoryViewerContentRules.viewerLanguageChain(listOf("fr"), "de")).containsExactly("de", "fr").inOrder()
    }

    @Test
    fun `Original empties the chain so every text falls back to its own language`() {
        assertThat(
            StoryViewerContentRules.viewerLanguageChain(listOf("fr", "en"), StoryViewerContentRules.ORIGINAL_LANGUAGE_OVERRIDE),
        ).isEmpty()
    }
}
