package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.chat.MessageAction.*
import org.junit.Test

/** #22593 — « Plus… » range le menu complet en trois sections, comme `MessageMoreSheet` (iOS `moreSections`). */
class MessageMoreSectionsTest {

    private val offered = listOf(
        Reply, Forward, Thread, Translate, Copy, Share, Select, ExportCard, Pin, Star, DeleteForMe,
        Transcription, Reactions, Views, Sentiment, History, Report,
    )

    @Test
    fun `les actions, puis les infos et le prisme, puis la moderation`() {
        val sections = MessageMoreSections.of(offered)

        assertThat(sections.map { it.kind }).containsExactly(
            MessageMoreSection.Kind.ACTIONS,
            MessageMoreSection.Kind.INFO,
            MessageMoreSection.Kind.MODERATION,
        ).inOrder()
        assertThat(sections[0].actions)
            .containsExactly(Reply, Forward, Thread, Copy, Share, Select, ExportCard, Pin, Star, DeleteForMe).inOrder()
        assertThat(sections[1].actions).containsExactly(Translate, Transcription, Reactions, Views, Sentiment, History).inOrder()
        assertThat(sections[2].actions).containsExactly(Report)
    }

    @Test
    fun `chaque action offerte se range une fois, aucune n'est fabriquee`() {
        val sections = MessageMoreSections.of(offered)
        assertThat(sections.flatMap { it.actions }).containsExactlyElementsIn(offered)
    }

    @Test
    fun `une section vide ne se dessine pas`() {
        val sections = MessageMoreSections.of(listOf(DeleteForMe, Views))
        assertThat(sections.map { it.kind })
            .containsExactly(MessageMoreSection.Kind.ACTIONS, MessageMoreSection.Kind.INFO).inOrder()
    }

    @Test
    fun `la langue, son original et ses resultats vont avec les infos`() {
        val sections = MessageMoreSections.of(listOf(Reply, ShowOriginal, ExploreLanguages, PollResults, Map))
        assertThat(sections.single { it.kind == MessageMoreSection.Kind.INFO }.actions)
            .containsExactly(ShowOriginal, ExploreLanguages, PollResults, Map).inOrder()
    }
}
