package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.conversationlist.ConversationShelf.ARCHIVES
import me.meeshy.sdk.model.conversationlist.ConversationShelf.KERNEL
import me.meeshy.sdk.model.conversationlist.ConversationShelf.PROTECTED
import org.junit.Test

class ConversationPullRevealTest {

    private val all = listOf(ARCHIVES, PROTECTED, KERNEL)
    private val start = 1_800_000_000_000L

    private fun pulls(count: Int, offered: List<ConversationShelf> = all, from: ConversationPullReveal = ConversationPullReveal()) =
        generateSequence(ConversationPullReveal.Pull(from, false)) { it.reveal.pulled(start, offered) }.drop(1).take(count).toList()

    private fun after(count: Int, offered: List<ConversationShelf> = all) = pulls(count, offered).last().reveal

    @Test
    fun `trois tirages de suite montrent une entree de plus a chaque fois et seul le premier actualise`() {
        val pulled = pulls(3)

        assertThat(pulled.map { it.refreshes }).containsExactly(true, false, false).inOrder()
        assertThat(pulled.map { it.reveal.shown })
            .containsExactly(listOf(ARCHIVES), listOf(ARCHIVES, PROTECTED), all).inOrder()
    }

    @Test
    fun `tout est montre alors tirer encore actualise`() {
        val last = pulls(3, listOf(ARCHIVES, PROTECTED)).last()

        assertThat(last.refreshes).isTrue()
        assertThat(last.reveal.shown).containsExactly(ARCHIVES, PROTECTED).inOrder()
    }

    @Test
    fun `attendre rompt la suite`() {
        val late = after(2).pulled(start + ConversationPullReveal.PATIENCE_MILLIS + 1, all)

        assertThat(late.refreshes).isTrue()
        assertThat(late.reveal.shown).containsExactly(ARCHIVES)
    }

    @Test
    fun `une horloge qui recule rompt la suite`() {
        assertThat(after(2).pulled(start - 1, all).reveal.shown).containsExactly(ARCHIVES)
    }

    @Test
    fun `partir lire plus bas rompt la suite`() {
        val away = after(2).scrolledTo(ConversationPullReveal.DEPARTURE_DP + 1)

        assertThat(away.shown).containsExactly(ARCHIVES, PROTECTED).inOrder()
        assertThat(away.pulled(start, all).reveal.shown).containsExactly(ARCHIVES)
    }

    @Test
    fun `le rebond d'un tirage garde la suite et n'ecrit rien`() {
        val reveal = after(1)

        assertThat(listOf(-80f, 0f, 20f, 120f).all { reveal.scrolledTo(it) === reveal }).isTrue()
        assertThat(reveal.pulled(start, all).refreshes).isFalse()
    }

    @Test
    fun `defiler sans avoir tire ne change rien`() {
        val rest = ConversationPullReveal()

        assertThat(rest.scrolledTo(5_000f)).isSameInstanceAs(rest)
    }

    @Test
    fun `actualiser les chats proteges qu'on lit les garde ouverts`() {
        val pulled = after(2).pulled(start + 600_000, all, open = PROTECTED)

        assertThat(pulled.refreshes).isTrue()
        assertThat(pulled.reveal.shown).containsExactly(ARCHIVES, PROTECTED).inOrder()
    }

    @Test
    fun `un code pose passe des archives au Kernel`() {
        val offered = ConversationPullReveal.offered(asksCode = true, offersKernel = true)

        assertThat(pulls(3, offered).map { it.refreshes }).containsExactly(true, false, true).inOrder()
        assertThat(after(3, offered).shown).containsExactly(ARCHIVES, KERNEL).inOrder()
    }

    @Test
    fun `sans Kernel les tirages s'arretent aux chats proteges`() {
        assertThat(after(4, ConversationPullReveal.offered(asksCode = false, offersKernel = false)).shown)
            .containsExactly(ARCHIVES, PROTECTED).inOrder()
    }

    @Test
    fun `le code tape rend l'entree et aucun tirage ne la retire`() {
        val typed = ConversationPullReveal().protectedCodeTyped()

        assertThat(typed.shown).containsExactly(PROTECTED)
        assertThat(typed.pulled(start, listOf(ARCHIVES)).reveal.shown).containsExactly(ARCHIVES, PROTECTED).inOrder()
    }

    @Test
    fun `refermes ils redemandent leur code`() {
        val closed = after(2, listOf(ARCHIVES, KERNEL)).protectedCodeTyped().hidingProtected()

        assertThat(closed.shown).containsExactly(ARCHIVES, KERNEL).inOrder()
    }

    @Test
    fun `un code pose depuis les reglages retire l'entree tiree, pas celle que le code a montree`() {
        assertThat(after(3).forgettingProtectedPull().shown).containsExactly(ARCHIVES, KERNEL).inOrder()
        assertThat(after(3).forgettingProtectedPull().protectedCodeTyped().forgettingProtectedPull().shown)
            .containsExactlyElementsIn(all).inOrder()
    }

    @Test
    fun `un code pose depuis la liste ouverte garde l'entree par laquelle on en sort`() {
        val pulled = after(2).pulled(start, listOf(ARCHIVES, KERNEL), open = PROTECTED).reveal

        assertThat(pulled.shows(PROTECTED)).isTrue()
        assertThat(pulled.hidingProtected().shows(PROTECTED)).isFalse()
    }
}
