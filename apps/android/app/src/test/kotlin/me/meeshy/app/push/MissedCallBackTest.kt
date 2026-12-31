package me.meeshy.app.push

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.app.MainActivity
import me.meeshy.app.R
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.Routes
import me.meeshy.app.push.pipeline.CallBackActionEnricher
import me.meeshy.app.push.pipeline.PushEnvironment
import me.meeshy.app.push.pipeline.PushNotificationPipeline
import me.meeshy.app.push.pipeline.PushSummaryNotifier
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.notification.InMemoryNotificationPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * « Rappeler » sous un appel manqué (#12273), iso `MEESHY_CALL_MISSED` d'iOS : le bouton ouvre l'application et compose
 * dans le même média, vers la même conversation. Un intent qui ne prouve pas venir de Meeshy, rejoué depuis les récents
 * ou posé pour un autre compte, n'appelle personne.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [28, 34])
class MissedCallBackTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val proof = LaunchIntentProof(context)
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val session = mockk<SessionRepository>(relaxed = true) { every { currentUserId } returns "me" }
    private val locks = InMemoryConversationLockStore()
    private val conversationId = "6501a1b2c3d4e5f607182930"

    private fun missedCall(vararg extra: Pair<String, String>): Map<String, String> = mapOf(
        "type" to "missed_call",
        "notificationId" to "n1",
        "conversationId" to conversationId,
        "conversationType" to "direct",
        "senderId" to "u1",
        "senderDisplayName" to "Awa",
        "isVideo" to "true",
        "title" to "Awa",
        "body" to "Appel vidéo manqué",
        *extra,
    )

    private suspend fun actions(
        data: Map<String, String>,
        locks: ConversationLockStore = this.locks,
    ): List<Pair<String, Intent>> {
        manager.cancelAll()
        val pipeline = PushNotificationPipeline(
            context = context,
            preferencesStore = InMemoryNotificationPreferencesStore(),
            activeConversationStore = ActiveConversationStore(),
            environment = object : PushEnvironment {
                override fun isAppInForeground() = false
                override fun isSocketConnected() = false
                override fun interruptionFilter() = 1
                override suspend fun localUnreadConversations(): Int? = null
            },
            enrichers = setOf(CallBackActionEnricher(context, session, proof, InMemoryTokenStore(jwt = "jwt", userId = "me"), locks)),
            summaryNotifier = PushSummaryNotifier(context),
        )
        pipeline.renderNow(IncomingPush.of(data))
        return manager.activeNotifications.flatMap { it.notification.actions.orEmpty().toList() }
            .map { it.title.toString() to Intent(shadowOf(it.actionIntent).savedIntent) }
    }

    private suspend fun dialIntent(data: Map<String, String> = missedCall()): Intent = actions(data).single().second

    private fun take(intent: Intent) = MissedCallBackRequest.take(intent, proof::admitsMissedCallBack)

    @Test
    fun `la notification manquee propose Rappeler, qui vise l activite avec son media et sa conversation`() = runTest {
        val (title, intent) = actions(missedCall()).single()

        assertThat(title).isEqualTo(context.getString(R.string.push_action_call_back))
        assertThat(intent.component?.className).isEqualTo(MainActivity::class.java.name)
        assertThat(intent.action).isEqualTo(MissedCallBackIntent.ACTION)

        val request = take(intent)

        assertThat(request?.conversationId).isEqualTo(conversationId)
        assertThat(request?.name).isEqualTo("Awa")
        assertThat(request?.isVideo).isTrue()
        assertThat(request?.isGroup).isFalse()
        assertThat(request?.accountId).isEqualTo("me")
        assertThat(request?.notificationId).isEqualTo("n1")
        assertThat(request?.bannerId).isEqualTo(manager.activeNotifications.single { it.notification.actions != null }.id)
        assertThat(intent.action).isNull()
        assertThat(intent.hasExtra(MissedCallBackIntent.EXTRA_CONVERSATION_ID)).isFalse()
    }

    @Test
    fun `un appel manque de groupe rappelle le groupe sous son titre`() = runTest {
        val request = take(dialIntent(missedCall("conversationType" to "group", "conversationTitle" to "Les amis")))

        assertThat(request?.isGroup).isTrue()
        assertThat(request?.name).isEqualTo("Les amis")
        assertThat(request?.launch("Quelqu'un", "me", isProtected = false)?.route)
            .isEqualTo(CallRoute.path(conversationId, "Les amis", isVideo = true, isGroupConversation = true))
    }

    @Test
    fun `sans conversation, ou sur une conversation verrouillee, aucune action`() = runTest {
        assertThat(actions(missedCall() - "conversationId")).isEmpty()
        locks.setLock(conversationId, "1234")
        assertThat(actions(missedCall())).isEmpty()
    }

    @Test
    fun `le code pose par un autre compte ne retire pas Rappeler a celui que le push nomme`() = runTest {
        val locks = InMemoryOpenAccount("ada").let { account ->
            InMemoryConversationLockStore(account = account).apply {
                setLock(conversationId, "1234")
                account.id = "me"
            }
        }

        assertThat(actions(missedCall("recipientUserId" to "me"), locks)).hasSize(1)
        assertThat(actions(missedCall("recipientUserId" to "ada"), locks)).isEmpty()
        assertThat(actions(missedCall(), locks)).isEmpty()
    }

    @Test
    fun `un code qui ne se lit pas retire aussi Rappeler`() = runTest {
        val broken = InMemoryConversationLockStore(vault = InMemorySecureStore(allUnreadable = true))

        assertThat(actions(missedCall(), broken)).isEmpty()
    }

    @Test
    fun `sans preuve, falsifie ou rejoue des recents, rien n est compose`() = runTest {
        val unproven = dialIntent().apply { removeExtra(LaunchIntentProof.EXTRA_MISSED_CALL_BACK_PROOF) }
        val forged = dialIntent().apply { putExtra(MissedCallBackIntent.EXTRA_CONVERSATION_ID, "6501a1b2c3d4e5f607182999") }
        val replayed = dialIntent().apply { addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) }
        val otherNotification = dialIntent().apply { putExtra(MissedCallBackIntent.EXTRA_NOTIFICATION_ID, "n2") }

        assertThat(take(unproven)).isNull()
        assertThat(take(forged)).isNull()
        assertThat(take(replayed)).isNull()
        assertThat(take(otherNotification)).isNull()
    }

    @Test
    fun `rappeler compose un appel sortant ordinaire dans le meme media, et jamais pour un autre compte`() = runTest {
        val request = checkNotNull(take(dialIntent()))

        assertThat(request.launch("Quelqu'un", activeUserId = "me", isProtected = false))
            .isEqualTo(MissedCallBackLaunch(CallRoute.path(conversationId, "Awa", isVideo = true), consumedNotificationId = "n1"))
        assertThat(request.launch("Quelqu'un", activeUserId = "other", isProtected = false)).isNull()
        assertThat(request.launch("Quelqu'un", activeUserId = null, isProtected = false)).isNull()
        assertThat(request.copy(name = null).launch("Quelqu'un", "me", isProtected = false)?.route)
            .isEqualTo(CallRoute.path(conversationId, "Quelqu'un", isVideo = true))
    }

    /** Le bouton d'une bannière posée avant le code (#26800) : il mène au fil, derrière son code, sans faire sonner personne. */
    @Test
    fun `rappeler dans un chat qui a recu un code ouvre le fil au lieu d appeler`() = runTest {
        val request = checkNotNull(take(dialIntent()))

        assertThat(request.launch("Quelqu'un", "me", isProtected = true))
            .isEqualTo(MissedCallBackLaunch(Routes.chat(conversationId), consumedNotificationId = "n1"))
        assertThat(request.launch("Quelqu'un", "other", isProtected = true)).isNull()
    }

    @Test
    fun `comme iOS, rappeler consomme la notification de l appel manque`() = runTest {
        val request = checkNotNull(take(dialIntent()))

        assertThat(request.launch("Quelqu'un", "me", isProtected = false)?.consumedNotificationId).isEqualTo("n1")
        assertThat(request.copy(notificationId = null).launch("Quelqu'un", "me", isProtected = false)?.consumedNotificationId).isNull()
    }
}
