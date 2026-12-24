package me.meeshy.app.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.app.push.media.PushMediaFetcher
import me.meeshy.app.push.pipeline.ConversationBanner
import me.meeshy.app.push.pipeline.EnrichmentPhase
import me.meeshy.app.push.pipeline.EnrichmentRequest
import me.meeshy.app.push.pipeline.MessagingStyleEnricher
import me.meeshy.app.push.pipeline.NotificationEnricher
import me.meeshy.app.push.pipeline.PushEnvironment
import me.meeshy.app.push.pipeline.PushNotificationPipeline
import me.meeshy.app.push.pipeline.PushSummaryNotifier
import me.meeshy.sdk.conversation.EndedMessage
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.notification.InMemoryNotificationPreferencesStore
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Un message au bout de sa durée de vie n'est plus dans le tiroir non plus, hors ligne compris (#26334). */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [28])
class EndedMessageBannerClearerTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val ended = MutableSharedFlow<EndedMessage>(extraBufferCapacity = 8)
    private val fetcher = mockk<PushMediaFetcher>().also {
        coEvery { it.fetch(any(), any(), any(), any(), any()) } returns null
    }

    @Before
    fun setUp() {
        manager.cancelAll()
    }

    private fun pipeline(vararg media: NotificationEnricher) = PushNotificationPipeline(
        context = context,
        preferencesStore = InMemoryNotificationPreferencesStore(),
        activeConversationStore = ActiveConversationStore(),
        environment = object : PushEnvironment {
            override fun isAppInForeground() = false
            override fun isSocketConnected() = false
            override fun interruptionFilter() = 1
            override suspend fun localUnreadConversations(): Int? = null
        },
        enrichers = setOf(MessagingStyleEnricher(context, fetcher), *media),
        summaryNotifier = PushSummaryNotifier(context),
    )

    private fun message(messageId: String, text: String, vararg extra: Pair<String, String>) = IncomingPush.of(
        mapOf(
            "type" to "new_message",
            "notificationId" to "n-$messageId",
            "messageId" to messageId,
            "conversationId" to CONVERSATION,
            "senderId" to "u1",
            "senderDisplayName" to "Awa",
            "title" to "Awa",
            "body" to text,
            *extra,
        ),
    )

    private fun banners(): List<Notification> = manager.activeNotifications
        .filter { (it.notification.flags and Notification.FLAG_GROUP_SUMMARY) == 0 }
        .map { it.notification }

    private fun Notification.texts(): List<String> =
        ConversationBanner.of(this)?.bubbles.orEmpty().map { it.message.text.toString() }

    private fun TestScope.leaves(messageId: String) {
        EndedMessageBannerClearer(ended, context).start(backgroundScope)
        check(ended.tryEmit(EndedMessage(messageId, CONVERSATION)))
    }

    @Test
    fun `la conversation perd le message parti et garde les autres, sans sonner de nouveau`() = runTest(UnconfinedTestDispatcher()) {
        val pipeline = pipeline()
        pipeline.renderNow(message("m1", "Salut"))
        pipeline.renderNow(message("m2", "Le code est 4812"))

        leaves("m2")

        val banner = banners().single()
        assertThat(banner.texts()).containsExactly("Salut")
        assertThat(banner.extras.getCharSequence(NotificationCompat.EXTRA_TEXT).toString()).isEqualTo("Salut")
        assertThat(ConversationBanner.messageIds(banner)).containsExactly("m1")
        assertThat(banner.flags and Notification.FLAG_ONLY_ALERT_ONCE).isNotEqualTo(0)
    }

    @Test
    fun `la banniere s'en va avec le seul message qu'elle montrait`() = runTest(UnconfinedTestDispatcher()) {
        pipeline().renderNow(message("m1", "Le code est 4812"))

        leaves("m1")

        assertThat(banners()).isEmpty()
    }

    @Test
    fun `une photo affichee s'en va avec son message, pas avec celui d'avant`() = runTest(UnconfinedTestDispatcher()) {
        pipeline().renderNow(message("m1", "Salut"))
        pipeline(PictureStyle).renderNow(message("m2", "Photo"))
        assertThat(ConversationBanner.messageIds(banners().single())).containsExactly("m1", "m2").inOrder()

        leaves("m1")
        assertThat(banners()).hasSize(1)

        check(ended.tryEmit(EndedMessage("m2", CONVERSATION)))
        assertThat(banners()).isEmpty()
    }

    @Test
    fun `une mention du message part avec lui, un message inconnu ne touche a rien`() = runTest(UnconfinedTestDispatcher()) {
        val pipeline = pipeline()
        pipeline.renderNow(message("m1", "Salut"))
        pipeline.renderNow(message("m2", "@moi le code est 4812", "type" to "user_mentioned"))

        leaves("m2")
        check(ended.tryEmit(EndedMessage("inconnu", CONVERSATION)))

        assertThat(banners().flatMap { it.texts() }).containsExactly("Salut")
    }

    /** La grande image d'un média, posée après le style de conversation comme le fait le lot des médias. */
    private object PictureStyle : NotificationEnricher {
        override val phase: EnrichmentPhase = EnrichmentPhase.MEDIA

        override suspend fun enrich(builder: NotificationCompat.Builder, request: EnrichmentRequest) {
            val picture = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            builder.setStyle(NotificationCompat.BigPictureStyle().bigPicture(picture))
        }
    }

    private companion object {
        const val CONVERSATION = "6501a1b2c3d4e5f607182930"
    }
}
