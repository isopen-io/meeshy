package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class QuotePropagationTest {

    private fun parent(id: String = "p1", block: (ApiMessage) -> ApiMessage = { it }) =
        block(ApiMessage(id = id, conversationId = "c", content = "avant"))

    private fun reply(quote: ApiMessageReplyPreview? = ApiMessageReplyPreview(id = "p1", content = "avant")) =
        ApiMessage(id = "r1", conversationId = "c", content = "ok", replyToId = quote?.id, replyTo = quote)

    @Test
    fun `le nouveau texte d une edition suit la citation`() {
        val followed = QuotePropagation.followEdit(reply(), listOf("p1"), "apres", parentProtected = false)
        assertThat(followed.replyTo?.content).isEqualTo("apres")
    }

    @Test
    fun `une reponse a un autre message est rendue telle quelle`() {
        val other = reply()
        assertThat(QuotePropagation.followEdit(other, listOf("autre"), "apres", false)).isSameInstanceAs(other)
    }

    @Test
    fun `un parent protege ne republie pas son texte dans la citation`() {
        val protectedParent = parent { it.copy(isViewOnce = true) }
        assertThat(QuotePropagation.holdsProtectedContent(protectedParent)).isTrue()
        val quoted = reply()
        assertThat(QuotePropagation.followEdit(quoted, listOf("p1"), "secret", parentProtected = true)).isSameInstanceAs(quoted)
    }

    @Test
    fun `chiffre et flou sont proteges aussi`() {
        assertThat(QuotePropagation.holdsProtectedContent(parent { it.copy(isEncrypted = true) })).isTrue()
        assertThat(QuotePropagation.holdsProtectedContent(parent { it.copy(isBlurred = true) })).isTrue()
        assertThat(QuotePropagation.holdsProtectedContent(parent { it.copy(effectFlags = MessageEffectFlags.VIEW_ONCE.toInt()) })).isTrue()
        assertThat(QuotePropagation.holdsProtectedContent(parent())).isFalse()
    }

    @Test
    fun `une citation scellee ne reprend plus rien`() {
        val sealed = reply(ApiMessageReplyPreview(id = "p1", content = "", deletedAt = "2026-01-01T00:00:00Z"))
        assertThat(QuotePropagation.followEdit(sealed, listOf("p1"), "apres", false)).isSameInstanceAs(sealed)
    }

    @Test
    fun `une citation deja protegee n est pas reecrite`() {
        val protectedQuote = reply(ApiMessageReplyPreview(id = "p1", content = "", isViewOnce = true))
        assertThat(QuotePropagation.followEdit(protectedQuote, listOf("p1"), "apres", false)).isSameInstanceAs(protectedQuote)
    }

    @Test
    fun `la suppression scelle la citation et efface son texte`() {
        val sealed = QuotePropagation.sealDeleted(reply(), listOf("p1"), "2026-02-02T00:00:00Z")
        assertThat(sealed.replyTo?.content).isEmpty()
        assertThat(sealed.replyTo?.deletedAt).isEqualTo("2026-02-02T00:00:00Z")
    }

    @Test
    fun `sceller deux fois ne change rien`() {
        val once = QuotePropagation.sealDeleted(reply(), listOf("p1"), "2026-02-02T00:00:00Z")
        assertThat(QuotePropagation.sealDeleted(once, listOf("p1"), "2027-01-01T00:00:00Z")).isSameInstanceAs(once)
    }

    @Test
    fun `au bout de sa duree de vie un message quitte la reponse, qui garde son texte et ce qu elle nommait`() {
        val left = QuotePropagation.withoutQuote(reply(), listOf("p1"))

        assertThat(left.content).isEqualTo("ok")
        assertThat(left.replyTo).isNull()
        assertThat(left.replyToId).isEqualTo("p1")
        assertThat(QuotePropagation.withoutQuote(left, listOf("p1"))).isSameInstanceAs(left)
    }

    @Test
    fun `une citation deja supprimee part aussi, celle d un autre message reste`() {
        val deleted = QuotePropagation.sealDeleted(reply(), listOf("p1"), "2026-02-02T00:00:00Z")

        assertThat(QuotePropagation.withoutQuote(deleted, listOf("cid_x", "p1")).replyTo).isNull()
        assertThat(QuotePropagation.withoutQuote(deleted, listOf("autre"))).isSameInstanceAs(deleted)
    }

    @Test
    fun `une page du fil qui nomme le cite sans le montrer dit qu il n en reste rien`() {
        val shown = reply()
        val emptied = reply().copy(replyTo = null)
        val plain = parent()

        val page = QuotePropagation.asThreadServes(listOf(shown, emptied, plain))

        assertThat(page[0]).isSameInstanceAs(shown)
        assertThat(page[1]).isEqualTo(emptied.copy(quoteWithdrawn = true))
        assertThat(page[2]).isSameInstanceAs(plain)
    }

    @Test
    fun `une reponse que sa seule citation reliait garde l identifiant du cite`() {
        val left = QuotePropagation.withoutQuote(reply().copy(replyToId = null), listOf("p1"))

        assertThat(left.replyTo).isNull()
        assertThat(left.replyToId).isEqualTo("p1")
    }

    @Test
    fun `une citation supprimee reste supprimee, une citation servie echue est partie`() {
        val deleted = QuotePropagation.sealDeleted(reply(), listOf("p1"), "2026-02-02T00:00:00Z")
        assertThat(QuotePropagation.hasLeft(deleted.replyTo!!)).isFalse()

        val flame = ApiMessageReplyPreview(id = "p1", content = "avant", expiresAt = "2026-02-02T00:00:00Z")
        assertThat(QuotePropagation.hasLeft(flame)).isFalse()
        assertThat(QuotePropagation.hasLeft(flame.copy(content = "", deletedAt = "2026-02-02T00:00:00.000Z"))).isTrue()
    }

    @Test
    fun `l identifiant serveur ou local du parent cite la meme reponse`() {
        assertThat(QuotePropagation.quotes(reply(), listOf("cid_x", "p1"))).isTrue()
        assertThat(QuotePropagation.quotes(reply(), listOf("zzz"))).isFalse()
    }
}
