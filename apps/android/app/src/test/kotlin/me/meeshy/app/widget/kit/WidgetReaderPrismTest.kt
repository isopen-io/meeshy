package me.meeshy.app.widget.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class WidgetReaderPrismTest {

    @Test
    fun `the prism survives a round trip in its order`() {
        val prism = listOf("fr", "en", "es")

        assertThat(WidgetReaderPrismCodec.decode(WidgetReaderPrismCodec.encode(prism))).isEqualTo(prism)
    }

    @Test
    fun `an absent or blank prism decodes to nothing, so the original is served`() {
        assertThat(WidgetReaderPrismCodec.decode(null)).isEmpty()
        assertThat(WidgetReaderPrismCodec.decode("")).isEmpty()
        assertThat(WidgetReaderPrismCodec.decode(" , ")).isEmpty()
    }

    @Test
    fun `blank entries never reach the stored prism`() {
        assertThat(WidgetReaderPrismCodec.encode(listOf("fr", " ", "en"))).isEqualTo("fr,en")
    }

    @Test
    fun `a conversation follows its own setting, the others follow the account`() {
        val prism = WidgetReaderPrism(account = listOf("fr"), conversations = mapOf("kept" to emptyList(), "bounded" to listOf("fr<es+en")))
        val stored = WidgetReaderPrism(
            account = WidgetReaderPrismCodec.decode(WidgetReaderPrismCodec.encode(prism.account)),
            conversations = WidgetReaderPrismCodec.decodeConversations(WidgetReaderPrismCodec.encodeConversations(prism.conversations)),
        )

        assertThat(stored).isEqualTo(prism)
        assertThat(stored.of("kept")).isEmpty()
        assertThat(stored.of("bounded")).containsExactly("fr<es+en")
        assertThat(stored.of("any")).containsExactly("fr")
        assertThat(WidgetReaderPrismCodec.decodeConversations(null)).isEmpty()
    }
}
