package me.meeshy.sdk.mediahub

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.net.MeeshyApi
import org.junit.Test

class ConversationBackgroundPhotoSourceTest {
    private fun photos() = ConversationBackgroundPhotos(ConversationMediaHubIndex(null))

    @Test
    fun `une pièce inconnue se lit par la route authentifiée qui vérifie l'appartenance`() {
        val source = photos().resolve("c1", "a1", "https://gate.example/api/v1/")
        assertThat(source.authenticated).isTrue()
        assertThat(source.fullUrl).isEqualTo("https://gate.example/api/v1/attachments/a1")
    }

    @Test
    fun `une pièce choisie ici est retenue et lue sans réseau d'identité`() {
        val photos = photos()
        photos.remember("a1", BackgroundPhotoSource("https://t", "https://f"))
        val source = photos.resolve("c1", "a1", "https://gate.example/api/v1")
        assertThat(source.authenticated).isFalse()
        assertThat(source.fullUrl).isEqualTo("https://f")
    }

    private fun fromIndex(imageVariants: String): BackgroundPhotoSource {
        val piece = MeeshyApi.json.decodeFromString<ApiMessageAttachment>(
            """{"id":"p1","mimeType":"image/jpeg","fileUrl":"https://cdn/full.jpg","width":4000,"height":3000,$imageVariants"isBlurred":false}""",
        )
        val index = ConversationMediaHubIndex(null)
        runBlocking {
            index.merge(
                "c1", ConversationMediaKind.VISUAL,
                listOf(ApiMessage(id = "m1", conversationId = "c1", attachments = listOf(piece))),
                complete = true, ticket = null,
            )
        }
        return ConversationBackgroundPhotos(index).resolve("c1", "p1", "https://gate.example/api/v1")
    }

    @Test
    fun `un fond charge la forme qui remplit l'écran, et l'original quand aucune n'est servie`() {
        val sized = fromIndex(
            """"imageVariants":[{"width":1080,"height":810,"url":"https://cdn/1080.webp","size":120000},{"width":1920,"height":1440,"url":"https://cdn/1920.webp","size":310000}],""",
        )

        assertThat(sized.shown.url).isEqualTo("https://cdn/1920.webp")
        assertThat(sized.fullUrl).isEqualTo("https://cdn/full.jpg")
        listOf("", "\"imageVariants\":null,").forEach { field ->
            assertThat(fromIndex(field).shown.url).isEqualTo("https://cdn/full.jpg")
        }
    }
}
