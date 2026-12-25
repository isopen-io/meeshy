package me.meeshy.ui.component.bubble

import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import me.meeshy.sdk.integrations.ProviderMediaResolving
import me.meeshy.sdk.model.BubbleStickerSpec
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.StickerPicture
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.model.sticker.ref.ProviderMediaSource
import me.meeshy.ui.R
import me.meeshy.ui.sticker.LocalProviderMedia
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #14345 — la bulle d'un sticker reçu redessine le sticker (iOS `BubbleSticker`), jamais la photo de son repli. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BubbleStickerRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private fun content(sticker: MessageSticker) = BubbleContent(
        messageId = "m1",
        text = "",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = "Ada",
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = "2026-11-02T10:00:00Z",
        images = listOf(BubbleImage(attachmentId = "a1", url = "https://cdn/s.png", alt = "photo-de-repli")),
        sticker = BubbleStickerSpec(sticker, StickerPicture("https://cdn/s.png")),
    )

    @Test
    fun `un Instant recu se redessine avec ses mots, sans la grille d'images`() {
        val instant = MessageSticker(templateId = "mee.instant-bonjour", slots = mapOf("message" to "Coucou"), emoji = "🌅")
        compose.setContent { MeeshyTheme { MessageBubble(content = content(instant)) } }
        compose.onNodeWithContentDescription("Bonjour — Coucou").assertExists()
        compose.onNodeWithContentDescription("photo-de-repli").assertDoesNotExist()
    }

    @Test
    fun `un film de Mee recu se dit par son titre`() {
        compose.setContent { MeeshyTheme { MessageBubble(content = content(MessageSticker(templateId = "mee.mee-coucou"))) } }
        compose.onNodeWithContentDescription("photo-de-repli").assertDoesNotExist()
        compose.onNodeWithContentDescription(me.meeshy.sdk.model.sticker.MeeStickerCatalog.stickerById("mee-coucou")!!.title).assertExists()
    }

    private fun gif(title: String): BubbleContent {
        val media = ProviderMediaRef.fromSource(ProviderMediaSource("klipy", "gif", "chat-qui-danse", title, 320, 240))!!
        return content(MessageSticker(ref = media.toJson())).copy(images = emptyList(), sticker = BubbleStickerSpec(MessageSticker(ref = media.toJson()), null))
    }

    private fun show(content: BubbleContent, resolver: ProviderMediaResolving) = compose.setContent {
        MeeshyTheme { CompositionLocalProvider(LocalProviderMedia provides resolver) { MessageBubble(content = content) } }
    }

    private class Resolver(private val kept: ByteArray? = null, private val found: suspend () -> ByteArray? = { null }) : ProviderMediaResolving {
        override fun stored(media: ProviderMediaRef): ByteArray? = kept
        override suspend fun resolve(media: ProviderMediaRef): ByteArray? = found()
    }

    private val unavailable: String
        get() = ApplicationProvider.getApplicationContext<Context>().getString(R.string.sticker_ref_media_unavailable)

    @Test
    fun `un GIF de fournisseur se dit par son titre, jamais une bulle vide`() {
        compose.setContent { MeeshyTheme { MessageBubble(content = gif("Chat qui danse")) } }
        compose.onNodeWithContentDescription("Chat qui danse").assertExists()
    }

    @Test
    fun `un GIF sans titre se dit GIF`() {
        show(gif(""), Resolver())
        compose.onNodeWithContentDescription("GIF").assertExists()
    }

    @Test
    fun `un GIF en attente montre sa carte sans se dire indisponible, un GIF qui manque le dit`() {
        val answer = CompletableDeferred<ByteArray?>()
        show(gif("Chat qui danse"), Resolver(found = { answer.await() }))
        compose.onNodeWithText(unavailable, useUnmergedTree = true).assertDoesNotExist()
        answer.complete(null)
        compose.waitForIdle()
        compose.onNodeWithText(unavailable, useUnmergedTree = true).assertExists()
    }

    @Test
    fun `un GIF deja resolu se peint sans rien redemander`() {
        show(gif("Chat qui danse"), Resolver(kept = Base64.getDecoder().decode(ONE_PIXEL_GIF), found = { error("rien à redemander") }))
        compose.waitForIdle()
        compose.onNodeWithText(unavailable, useUnmergedTree = true).assertDoesNotExist()
    }

    private val asked = mutableListOf<String>()
    private val asking = object : ProviderMediaResolving {
        override fun stored(media: ProviderMediaRef): ByteArray? = null
        override suspend fun resolve(media: ProviderMediaRef): ByteArray? {
            asked += media.title
            return null
        }
    }

    @Test
    @Config(qualifiers = "en")
    fun `#22993 un GIF a vue unique ne se demande qu'une fois ouvert`() {
        show(gif("Chat qui danse").copy(isViewOnce = true, blurReveal = BubbleBlurRevealSpec(isViewOnce = true)), asking)
        compose.waitForIdle()
        assertThat(asked).isEmpty()
        compose.onNodeWithContentDescription("Reveal hidden message").performClick()
        compose.waitForIdle()
        assertThat(asked).containsExactly("Chat qui danse")
    }

    @Test
    fun `#22993 un GIF floute se demande sous son flou, comme sur iOS`() {
        show(gif("Chat qui danse").copy(blurReveal = BubbleBlurRevealSpec(isViewOnce = false)), asking)
        compose.waitForIdle()
        assertThat(asked).containsExactly("Chat qui danse")
    }

    private companion object {
        const val ONE_PIXEL_GIF = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
    }
}
