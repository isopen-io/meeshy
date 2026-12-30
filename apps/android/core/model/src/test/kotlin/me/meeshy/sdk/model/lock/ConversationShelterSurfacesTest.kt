package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MyShareLink
import me.meeshy.sdk.model.MyShareLinksState
import me.meeshy.sdk.model.ShareLinkConversationSummary
import me.meeshy.sdk.model.ShareLinkDetailState
import me.meeshy.sdk.model.StarredMessage
import me.meeshy.sdk.model.StarredMessages
import me.meeshy.sdk.model.nameableUnder
import org.junit.Test

/** Ce que les écrans autres que la liste peuvent encore dire d'un chat mis à l'abri (#26785). */
class ConversationShelterSurfacesTest {

    private val shelter = ConversationShelter(protectedIds = setOf("coded"), kernelIds = setOf("kept"))
    private val origin = "https://meeshy.me"

    private fun link(conversationId: String?, title: String? = "Famille") = MyShareLink(
        id = "l-$conversationId",
        linkId = "l-$conversationId",
        name = "Été",
        conversation = conversationId?.let { ShareLinkConversationSummary(id = it, title = title, avatar = "https://a/b.jpg") },
        conversationTitle = title,
    )

    private fun opened(conversationId: String) =
        ShareLinkDetailState().resolved(listOf(link(conversationId)), "l-$conversationId", origin, 0L)

    private fun star(id: String, conversationId: String) =
        StarredMessage(messageId = id, conversationId = conversationId, starredAtMillis = 0L)

    @Test
    fun `a link never names a chat kept in the Kernel`() {
        val shown = link("kept").nameableUnder(shelter)

        assertThat(shown.conversation).isNull()
        assertThat(shown.conversationTitle).isNull()
        assertThat(shown.name).isEqualTo("Été")
    }

    @Test
    fun `a link still names a chat that is only protected, or free`() {
        assertThat(link("coded").nameableUnder(shelter)).isEqualTo(link("coded"))
        assertThat(link("free").nameableUnder(shelter)).isEqualTo(link("free"))
    }

    @Test
    fun `a link that does not say its chat stays silent as soon as the Kernel keeps one`() {
        assertThat(link(null).nameableUnder(shelter).conversationTitle).isNull()
        assertThat(link(" ").nameableUnder(shelter).conversationTitle).isNull()
        assertThat(link(null).nameableUnder(ConversationShelter(protectedIds = setOf("coded")))).isEqualTo(link(null))
    }

    @Test
    fun `the list of links keeps every row and only drops the name`() {
        val shown = MyShareLinksState(links = listOf(link("kept"), link("free"))).nameableUnder(shelter)

        assertThat(shown.links.map { it.linkId }).containsExactly("l-kept", "l-free").inOrder()
        assertThat(shown.links.map { it.conversationTitle }).containsExactly(null, "Famille").inOrder()
    }

    @Test
    fun `the page of a link drops the title and the picture of a kept chat`() {
        val open = opened("kept")

        val shown = open.nameableUnder(shelter, origin, 0L).presentation

        assertThat(open.presentation?.groupName).isEqualTo("Famille")
        assertThat(shown?.groupName).isEqualTo("Été")
        assertThat(shown?.conversationTitle).isNull()
        assertThat(shown?.groupAvatarUrl).isNull()
    }

    @Test
    fun `the page of a link of a free chat is left as it is`() {
        val open = opened("free")

        assertThat(open.nameableUnder(shelter, origin, 0L)).isSameInstanceAs(open)
        assertThat(ShareLinkDetailState().nameableUnder(shelter, origin, 0L)).isEqualTo(ShareLinkDetailState())
    }

    @Test
    fun `the stars of a chat behind a code are kept, not shown`() {
        val all = StarredMessages(listOf(star("m1", "coded"), star("m2", "free"), star("m3", "kept")))

        assertThat(all.shown(shelter).ids).containsExactly("m2")
        assertThat(all.shown(ConversationShelter())).isSameInstanceAs(all)
        assertThat(all.ids).containsExactly("m1", "m2", "m3")
    }

    @Test
    fun `removing every star only touches those on screen`() {
        val all = StarredMessages(listOf(star("m1", "coded"), star("m2", "free"), star("m3", "kept")))

        assertThat(all.clearShown(shelter).ids).containsExactly("m1", "m3")
        assertThat(all.clearShown(ConversationShelter()).items).isEmpty()
        assertThat(all.clearShown(shelter).clearShown(shelter).ids).containsExactly("m1", "m3")
    }
}
