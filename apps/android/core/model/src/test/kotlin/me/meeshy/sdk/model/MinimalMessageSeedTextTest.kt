package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.push.PushPayload
import org.junit.Test

/**
 * #26920 — le texte d'une graine est celui du MESSAGE (`content`), jamais celui de la bannière (`body`), qui n'en dit que
 * la longueur depuis #14309 : « Message texte » s'affichait dans le fil à la place de ce qui avait été écrit.
 */
class MinimalMessageSeedTextTest {

    /** La charge telle que la passerelle l'émet (`NotificationService.createNotification`) : absent = chaîne vide. */
    private fun push(vararg fields: Pair<String, String>) = PushPayload.decode(
        mapOf(
            "type" to "new_message",
            "messageId" to "m1",
            "conversationId" to "c1",
            "senderId" to "u1",
            "createdAt" to "2026-12-30T12:43:00.000Z",
            "notificationLocKey" to "",
            "attachmentUrl" to "",
            "encryptedContent" to "",
            "body" to "Petit message texte",
        ) + fields,
    )

    @Test
    fun `la graine porte le texte du message et sa langue, pas la synthese de la banniere`() {
        val seed = checkNotNull(MinimalMessageSeed.fromPush(push("content" to "On se voit à 18h ?", "originalLanguage" to "fr")))

        val row = seed.toApiMessage()

        assertThat(row.content).isEqualTo("On se voit à 18h ?")
        assertThat(row.originalLanguage).isEqualTo("fr")
        assertThat(row.senderId).isEqualTo("u1")
        assertThat(row.createdAt).isEqualTo("2026-12-30T12:43:00.000Z")
    }

    @Test
    fun `un push qui ne porte pas le texte n ecrit rien plutot que sa synthese ou une bulle vide`() {
        val textless = mapOf(
            "aperçus coupés, ou texte trop long pour le fil" to push(),
            "photo sans légende" to push("body" to "Image haute définition", "attachmentUrl" to "https://cdn/a.jpg", "content" to ""),
            "vocal, dont la parole appartient à la pièce" to push("body" to "Long message texte · Vocal", "attachmentUrl" to "https://cdn/a.m4a"),
            "texte fait d'espaces" to push("content" to "  "),
        )

        assertThat(textless.filterValues { MinimalMessageSeed.fromPush(it) != null }.keys).isEmpty()
    }

    @Test
    fun `une legende voyage comme texte, sa photo arrive avec le message entier`() {
        val seed = MinimalMessageSeed.fromPush(
            push("body" to "Message texte · Image haute définition", "attachmentUrl" to "https://cdn/a.jpg", "content" to "La plage", "originalLanguage" to "fr"),
        )

        assertThat(seed?.content).isEqualTo("La plage")
    }

    @Test
    fun `un message protege n ecrit rien, meme si une passerelle laissait passer son texte`() {
        val protections = listOf(
            "notificationLocKey" to "notification.view_once",
            "effectFlags" to "1",
            "ephemeralDuration" to "30",
        )

        assertThat(protections.mapNotNull { MinimalMessageSeed.fromPush(push("content" to "secret", it)) }).isEmpty()
    }

    @Test
    fun `une correction, que la passerelle envoie sans expediteur, ne seme pas de message`() {
        val correction = push("senderId" to "", "createdAt" to "", "content" to "corrigé", "reproduced" to "true")

        assertThat(MinimalMessageSeed.fromPush(correction)).isNull()
    }

    @Test
    fun `un push qui n est pas un message neuf identifiable n a pas de graine`() {
        assertThat(MinimalMessageSeed.fromPush(push("type" to "message_reaction", "content" to "salut"))).isNull()
        assertThat(MinimalMessageSeed.fromPush(push("messageId" to "", "content" to "salut"))).isNull()
        assertThat(MinimalMessageSeed.fromPush(push("conversationId" to "", "content" to "salut"))).isNull()
        assertThat(MinimalMessageSeed.fromPush(push("createdAt" to "", "content" to "salut"))).isNull()
    }

    private val bannerRow = ApiMessage(
        id = "m1", conversationId = "c1", senderId = "u1", content = "Message texte", createdAt = "2026-12-30T12:43:00.000Z",
    )

    @Test
    fun `une ligne semee avec le texte de sa banniere se reconnait a sa forme`() {
        assertThat(MinimalMessageSeed.holdsBannerText(bannerRow)).isTrue()
        assertThat(MinimalMessageSeed.holdsBannerText(bannerRow.copy(senderId = null, createdAt = null))).isTrue()
    }

    @Test
    fun `rien d autre ne passe pour elle, ni une graine d aujourd hui, ni un message servi, ni une ligne que le direct a touchee`() {
        val others = listOf(
            checkNotNull(MinimalMessageSeed.fromPush(push("content" to "Message texte", "originalLanguage" to "fr"))).toApiMessage(),
            bannerRow.copy(sender = ApiMessageSender(userId = "u1", displayName = "Ana")),
            bannerRow.copy(content = "", ephemeralDuration = 30),
            bannerRow.copy(editedAt = "2026-12-30T12:50:00.000Z"),
            bannerRow.copy(deletedAt = "2026-12-30T12:50:00.000Z"),
            bannerRow.copy(clientMessageId = "cid_1"),
            bannerRow.copy(attachments = listOf(ApiMessageAttachment(id = "a1"))),
            bannerRow.copy(isEncrypted = true),
        )

        assertThat(others.filter(MinimalMessageSeed::holdsBannerText)).isEmpty()
    }
}
