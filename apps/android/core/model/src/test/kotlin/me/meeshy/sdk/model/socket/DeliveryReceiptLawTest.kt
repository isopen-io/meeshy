package me.meeshy.sdk.model.socket

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.ApiMessage
import org.junit.Test

class DeliveryReceiptLawTest {

    private val delivering = setOf(ServerCapabilities.AUTO_DELIVERY)

    private fun message(type: String = "text", sender: String? = "other", source: String? = null) =
        ApiMessage(id = "m1", conversationId = "c1", senderId = sender, messageType = type, messageSource = source)

    @Test
    fun `une passerelle qui remet elle-meme ne recoit pas d'accuse`() {
        assertThat(DeliveryReceiptLaw.isOwed(message(), "me", delivering)).isFalse()
    }

    @Test
    fun `une passerelle anterieure recoit l'accuse comme avant`() {
        assertThat(DeliveryReceiptLaw.isOwed(message(), "me", emptySet())).isTrue()
        assertThat(DeliveryReceiptLaw.isOwed(message(), "me", setOf("jeton-inconnu"))).isTrue()
    }

    @Test
    fun `un avis systeme doit toujours son accuse`() {
        assertThat(DeliveryReceiptLaw.isOwed(message(type = "system"), "me", delivering)).isTrue()
        assertThat(DeliveryReceiptLaw.isOwed(message(source = "system"), "me", delivering)).isTrue()
    }

    @Test
    fun `rien n'est du pour son propre message, ni sans compte`() {
        assertThat(DeliveryReceiptLaw.isOwed(message(sender = "me"), "me", emptySet())).isFalse()
        assertThat(DeliveryReceiptLaw.isOwed(message(type = "system", sender = "me"), "me", delivering)).isFalse()
        assertThat(DeliveryReceiptLaw.isOwed(message(), null, emptySet())).isFalse()
    }

    @Test
    fun `le jeton est celui du contrat TypeScript`() {
        val contract = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "packages/shared/types/socketio-events/auth.ts") }
            .first { it.isFile }
            .readText()

        assertThat(contract).contains("autoDelivery: '${ServerCapabilities.AUTO_DELIVERY}'")
    }
}
