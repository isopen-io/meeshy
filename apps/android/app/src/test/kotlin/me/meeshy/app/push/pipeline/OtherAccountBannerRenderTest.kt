package me.meeshy.app.push.pipeline

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.app.R
import me.meeshy.app.push.BannerAddressee
import me.meeshy.app.push.ConversationBannerExtra
import me.meeshy.app.push.IncomingPush
import me.meeshy.sdk.model.FocusFilterSnapshot
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.notification.InMemoryNotificationPreferencesStore
import me.meeshy.sdk.model.UserNotificationPreferences
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #21303 : la bannière d'un AUTRE compte enregistré nomme son destinataire, ne porte aucune action (elle agirait sous la
 * session active) et ne se confond jamais avec celle du compte actif pour la même conversation.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [26])
class OtherAccountBannerRenderTest {

    private lateinit var context: Context
    private lateinit var manager: NotificationManager

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.cancelAll()
    }

    private class ForegroundEnvironment(private val foreground: Boolean, private val socket: Boolean) : PushEnvironment {
        override fun isAppInForeground(): Boolean = foreground
        override fun isSocketConnected(): Boolean = socket
        override fun interruptionFilter(): Int = FocusFilterSnapshot.INTERRUPTION_FILTER_ALL
        override suspend fun localUnreadConversations(): Int? = null
        override fun nowMillis(): Long = 1_000L
    }

    /** Un enrichisseur qui pose une action, comme « Répondre » : la bannière d'un autre compte ne doit pas la garder. */
    private class ActionEnricher(private val context: Context) : NotificationEnricher {
        override val phase: EnrichmentPhase = EnrichmentPhase.ACTIONS
        override suspend fun enrich(builder: NotificationCompat.Builder, request: EnrichmentRequest) {
            val pending = android.app.PendingIntent.getBroadcast(
                context, 0, android.content.Intent("test"), android.app.PendingIntent.FLAG_IMMUTABLE,
            )
            builder.addAction(0, "Répondre", pending)
        }
    }

    private fun pipeline(active: ActiveConversationStore = ActiveConversationStore(), foreground: Boolean = false, socket: Boolean = false) =
        PushNotificationPipeline(
            context = context,
            preferencesStore = InMemoryNotificationPreferencesStore(UserNotificationPreferences()),
            activeConversationStore = active,
            environment = ForegroundEnvironment(foreground, socket),
            enrichers = setOf(GroupAndBadgeEnricher(), ActionEnricher(context)),
            summaryNotifier = PushSummaryNotifier(context),
        )

    private fun message(id: String, recipient: String) = IncomingPush.of(
        mapOf(
            "type" to "new_message",
            "notificationId" to id,
            "conversationId" to "c1",
            "title" to "Alice",
            "body" to "Salut",
            "recipientUserId" to recipient,
        ),
    )

    private val ada = BannerAddressee(accountId = "user-a", name = "Ada")

    private fun banners(): List<Notification> =
        manager.activeNotifications.map { it.notification }.filter { (it.flags and Notification.FLAG_GROUP_SUMMARY) == 0 }

    @Test
    fun `la banniere d'un autre compte nomme son destinataire`() = runTest {
        val posted = pipeline().renderNow(message("n1", "user-a"), ada)

        assertThat(posted).isTrue()
        val subText = banners().single().extras.getCharSequence(NotificationCompat.EXTRA_SUB_TEXT).toString()
        assertThat(subText).isEqualTo(context.getString(R.string.push_banner_addressee, "Ada"))
    }

    @Test
    fun `la banniere d'un autre compte ne porte aucune action`() = runTest {
        pipeline().renderNow(message("n1", "user-a"), ada)

        assertThat(banners().single().actions.orEmpty()).isEmpty()
    }

    @Test
    fun `la banniere du compte actif garde ses actions`() = runTest {
        pipeline().renderNow(message("n1", "me"))

        assertThat(banners().single().actions.orEmpty()).hasLength(1)
    }

    @Test
    fun `la meme conversation pour deux comptes donne deux bannieres distinctes`() = runTest {
        val pipeline = pipeline()

        pipeline.renderNow(message("n1", "me"))
        pipeline.renderNow(message("n2", "user-a"), ada)

        assertThat(banners()).hasSize(2)
    }

    @Test
    fun `la banniere d'un autre compte n'est pas retiree avec la conversation lue du compte actif`() = runTest {
        pipeline().renderNow(message("n1", "user-a"), ada)

        assertThat(banners().single().extras.getString(ConversationBannerExtra.KEY)).isNull()
    }

    @Test
    fun `la conversation ouverte et le socket du compte actif ne taisent pas la banniere d'un autre compte`() = runTest {
        val active = ActiveConversationStore().apply { setActive("c1") }

        val posted = pipeline(active = active, foreground = true, socket = true).renderNow(message("n1", "user-a"), ada)

        assertThat(posted).isTrue()
    }
}
