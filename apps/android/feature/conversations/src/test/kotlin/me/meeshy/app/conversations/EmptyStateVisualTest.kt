package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.conversationlist.ConversationShelf
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyStateBlockRecipe
import me.meeshy.ui.component.kit.MeeshyStateBlockSize
import org.junit.Test

/**
 * Empty-state *card* presentation (parity §B "error-with-retry empty state"; iOS
 * shows an iconified card — glyph + title + subtitle + Réessayer — not a bare
 * label). The single source of truth for *what a non-list arm looks like* —
 * asserted through the pure [EmptyStateVisual.of], never the Composable card.
 * Copy is enum-keyed (resolved to R.string in the screen) so the decision stays
 * pure and JVM-testable, free of Android resource ids. A server or transport
 * error text never reaches the card (parity iOS `conversations.error.subtitle`).
 */
class EmptyStateVisualTest {

    @Test
    fun `error arm becomes a retryable one-line card, never the raw server message`() {
        val visual = EmptyStateVisual.of(ConversationListContent.Error("Unable to resolve host gate.meeshy.me"))

        assertThat(visual).isEqualTo(
            EmptyStateVisual(
                glyph = EmptyStateGlyph.Error,
                title = EmptyStateCopy.ErrorMessage,
                cta = EmptyStateCopy.Retry,
            ),
        )
    }

    @Test
    fun `a blank error message gets the same one translated line`() {
        val visual = EmptyStateVisual.of(ConversationListContent.Error("   "))

        assertThat(visual?.title).isEqualTo(EmptyStateCopy.ErrorMessage)
    }

    @Test
    fun `no empty state carries a second line, one line plus an action when there is one`() {
        val states = listOf(
            ConversationListContent.Error("x"), ConversationListContent.FilteredEmpty,
            ConversationListContent.ColdEmpty, ConversationListContent.SearchNoResults,
        ).map { EmptyStateVisual.of(it) }

        assertThat(EmptyStateVisual::class.java.declaredFields.map { it.name }).doesNotContain("subtitle")
        assertThat(states.map { it?.cta }).containsExactly(EmptyStateCopy.Retry, null, EmptyStateCopy.NewConversation, null).inOrder()
    }

    @Test
    fun `filtered-empty arm becomes a no-results card with no retry`() {
        val visual = EmptyStateVisual.of(ConversationListContent.FilteredEmpty)

        assertThat(visual).isEqualTo(
            EmptyStateVisual(
                glyph = EmptyStateGlyph.NoResults,
                title = EmptyStateCopy.FilteredTitle,
                cta = null,
            ),
        )
    }

    @Test
    fun `cold-empty arm becomes a no-conversations card with a New conversation CTA`() {
        val visual = EmptyStateVisual.of(ConversationListContent.ColdEmpty)

        assertThat(visual).isEqualTo(
            EmptyStateVisual(
                glyph = EmptyStateGlyph.NoConversations,
                title = EmptyStateCopy.ColdTitle,
                cta = EmptyStateCopy.NewConversation,
            ),
        )
    }

    @Test
    fun `search-no-results arm is a compact no-results card with no CTA`() {
        val visual = EmptyStateVisual.of(ConversationListContent.SearchNoResults)

        assertThat(visual).isEqualTo(
            EmptyStateVisual(
                glyph = EmptyStateGlyph.SearchNoResults,
                title = EmptyStateCopy.SearchNoResultsTitle,
                cta = null,
                compact = true,
            ),
        )
    }

    @Test
    fun `search and filter empties carry different copy`() {
        val search = EmptyStateVisual.of(ConversationListContent.SearchNoResults)
        val filter = EmptyStateVisual.of(ConversationListContent.FilteredEmpty)

        assertThat(search?.title).isNotEqualTo(filter?.title)
    }

    @Test
    fun `an open shelf holding nothing says so in its own words, without a button`() {
        val archives = EmptyStateVisual.of(ConversationListContent.EmptyShelf(ConversationShelf.ARCHIVES))
        val protected = EmptyStateVisual.of(ConversationListContent.EmptyShelf(ConversationShelf.PROTECTED))

        assertThat(archives).isEqualTo(
            EmptyStateVisual(EmptyStateGlyph.NoArchive, EmptyStateCopy.NoArchiveTitle, cta = null, compact = true),
        )
        assertThat(protected).isEqualTo(
            EmptyStateVisual(EmptyStateGlyph.NoProtected, EmptyStateCopy.NoProtectedTitle, cta = null, compact = true),
        )
    }

    @Test
    fun `the populated arm has no card`() {
        assertThat(EmptyStateVisual.of(ConversationListContent.Populated)).isNull()
    }

    @Test
    fun `the skeleton arm has no card`() {
        assertThat(EmptyStateVisual.of(ConversationListContent.Skeleton)).isNull()
    }

    @Test
    fun `chaque etat non peuple de la liste se dessine par un bloc d'etat resolvable du kit`() {
        val arms = listOf(
            ConversationListContent.Error("boom"),
            ConversationListContent.FilteredEmpty,
            ConversationListContent.ColdEmpty,
            ConversationListContent.SearchNoResults,
            ConversationListContent.EmptyShelf(ConversationShelf.ARCHIVES),
            ConversationListContent.EmptyShelf(ConversationShelf.PROTECTED),
        )

        arms.forEach { arm ->
            val visual = requireNotNull(EmptyStateVisual.of(arm))
            val block = MeeshyStateBlockRecipe.resolve(
                kind = visual.stateBlockKind,
                size = visual.stateBlockSize,
                hasPrimary = visual.cta != null,
            )
            assertThat(block.isResolvable).isTrue()
        }
    }

    @Test
    fun `l'echec est une erreur du kit, un vide sans issue se range en rangee compacte`() {
        val error = requireNotNull(EmptyStateVisual.of(ConversationListContent.Error("x")))
        val filtered = requireNotNull(EmptyStateVisual.of(ConversationListContent.FilteredEmpty))
        val cold = requireNotNull(EmptyStateVisual.of(ConversationListContent.ColdEmpty))

        assertThat(error.stateBlockKind).isEqualTo(MeeshyStateBlockKind.Error)
        assertThat(filtered.stateBlockKind).isEqualTo(MeeshyStateBlockKind.Empty)
        assertThat(filtered.stateBlockSize).isEqualTo(MeeshyStateBlockSize.Compact)
        assertThat(cold.stateBlockSize).isEqualTo(MeeshyStateBlockSize.Regular)
    }
}
