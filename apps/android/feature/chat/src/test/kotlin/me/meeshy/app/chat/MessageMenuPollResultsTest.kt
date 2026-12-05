package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PinAction
import me.meeshy.ui.component.bubble.BubbleContent
import org.junit.Test

/**
 * #21277 — l'appui long sur un sondage offre « Voir les résultats », lu sur la loi partagée (`viewResults`), à la place
 * des actions de genre (juste après Répondre), et seulement là où l'hôte sait ouvrir la feuille.
 */
class MessageMenuPollResultsTest {

    private val allHosted = MessageAction.entries.toSet()

    private fun bubble(
        messageId: String = "665f1c2ab3e4d5f6a7b8c9d0",
        text: String = "On mange où ?",
        isPoll: Boolean = true,
        isDeleted: Boolean = false,
    ) = BubbleContent(
        messageId = messageId,
        text = text,
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = isDeleted,
        createdAtIso = null,
        isPoll = isPoll,
    )

    private fun menu(bubble: BubbleContent, hosted: Set<MessageAction> = allHosted) = MessageActionMenu.actions(
        bubble.actionContext(canWrite = true, pinAction = PinAction.Pin, hostedEntries = hosted),
    )

    @Test
    fun `un sondage offre Voir les résultats juste après Répondre`() {
        val actions = menu(bubble())

        assertThat(actions.take(2)).containsExactly(MessageAction.Reply, MessageAction.PollResults).inOrder()
    }

    @Test
    fun `un message ordinaire n'offre pas de résultats`() {
        assertThat(menu(bubble(isPoll = false))).doesNotContain(MessageAction.PollResults)
    }

    @Test
    fun `un hôte qui n'ouvre pas la feuille n'offre pas l'entrée`() {
        assertThat(menu(bubble(), hosted = allHosted - MessageAction.PollResults)).doesNotContain(MessageAction.PollResults)
    }

    @Test
    fun `l'hôte du fil sert la feuille des résultats`() {
        assertThat(hostedDetailEntries(showReadReceipts = true)).contains(MessageAction.PollResults)
    }

    @Test
    fun `un sondage supprimé ou pas encore connu du serveur n'offre pas ses résultats`() {
        assertThat(menu(bubble(isDeleted = true))).doesNotContain(MessageAction.PollResults)
        assertThat(menu(bubble(messageId = "cid_3f2c1a9e-0b7d-4c55-9a51-2f6f0f3f9d11"))).doesNotContain(MessageAction.PollResults)
    }

    @Test
    fun `la question d'un sondage qui porte un lien n'offre ni de l'ouvrir ni de le copier`() {
        val actions = menu(bubble(text = "On va sur https://meeshy.me/x ?"))

        assertThat(actions).contains(MessageAction.PollResults)
        assertThat(actions).containsNoneOf(MessageAction.OpenLink, MessageAction.CopyLink)
    }

    @Test
    fun `Voir les résultats reste dans la liste principale du menu`() {
        val tiers = MessageActionResolver.split(menu(bubble()))

        assertThat(tiers.primary).contains(MessageAction.PollResults)
    }
}
