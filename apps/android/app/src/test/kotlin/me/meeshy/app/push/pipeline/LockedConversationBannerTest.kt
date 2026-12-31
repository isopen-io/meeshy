package me.meeshy.app.push.pipeline

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import android.os.Parcelable
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.app.R
import me.meeshy.app.push.BannerAddressee
import me.meeshy.app.push.ConversationBannerExtra
import me.meeshy.app.push.IncomingPush
import me.meeshy.app.push.LaunchIntentProof
import me.meeshy.app.push.PushActionProvider
import me.meeshy.app.push.PushBannerDecorator
import me.meeshy.app.push.PushTapExtras
import me.meeshy.app.push.enrich.RichMediaEnricher
import me.meeshy.app.push.media.PushMediaFetcher
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.EncryptedConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.notification.InMemoryNotificationPreferencesStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.ui.R as UiR
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/**
 * Le verrou PIN protège le CONTENU de la bannière (miroir de la NSE iOS, `NSEAttachmentPolicy.sealingLockedConversation`) :
 * une conversation verrouillée affiche un titre neutre et un libellé localisé, jamais qui écrit, dans quel groupe (#26800),
 * le texte, la photo, l'avatar ni une action.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class LockedConversationBannerTest {

    private lateinit var context: Context
    private lateinit var manager: NotificationManager

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.cancelAll()
    }

    private val secret = "mon code de porte est 4471"
    private val avatar = "https://gate.meeshy.me/u/bob.jpg"
    private val photo = "https://gate.meeshy.me/a/photo.jpg"

    private val fetcher = mockk<PushMediaFetcher>().also {
        coEvery { it.fetch(any(), any(), any(), any(), any()) } answers { imageFile() }
    }

    private fun imageFile(): File = File.createTempFile("push", ".png").also { file ->
        file.outputStream().use { Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val session = mockk<SessionRepository>(relaxed = true) { every { currentUserId } returns "me" }

    private fun lockedStore(vararg ids: String) = InMemoryConversationLockStore().also { store ->
        ids.forEach { store.setLock(it, "1234") }
    }

    /** Ce qu'un lot peut ajouter à toute bannière : son bouton, et les mots de sa charge. */
    private val anyAction = object : PushActionProvider {
        override fun actions(push: IncomingPush) = listOf(NotificationCompat.Action.Builder(0, "Ouvrir", null).build())
    }

    private val namingDecorator = object : PushBannerDecorator {
        override fun decorate(builder: NotificationCompat.Builder, push: IncomingPush) {
            builder.setSubText(push.payload.senderDisplayName ?: "Bob")
        }
    }

    private fun pipeline(locks: ConversationLockStore, appInForeground: Boolean = false) = PushNotificationPipeline(
        context = context,
        preferencesStore = InMemoryNotificationPreferencesStore(),
        activeConversationStore = ActiveConversationStore(),
        environment = object : PushEnvironment {
            override fun isAppInForeground() = appInForeground
            override fun isSocketConnected() = false
            override fun interruptionFilter() = 1
            override suspend fun localUnreadConversations(): Int? = null
        },
        enrichers = setOf(
            MessagingStyleEnricher(context, fetcher),
            BigTextEnricher(),
            RichMediaEnricher(context, fetcher),
            MessageActionsEnricher(context, session, LaunchIntentProof(context), InMemoryTokenStore(), locks),
            BannerAccentEnricher(decorators = setOf(namingDecorator), actionProviders = setOf(anyAction)),
        ),
        summaryNotifier = PushSummaryNotifier(context),
        lockStore = locks,
    )

    private fun message(conversationId: String = "c1", id: String = "n1", vararg extra: Pair<String, String>) = IncomingPush.of(
        mapOf(
            "type" to "new_message",
            "notificationId" to id,
            "conversationId" to conversationId,
            "messageId" to "m-$id",
            "senderId" to "u1",
            "senderDisplayName" to "Bob",
            "title" to "Bob",
            "body" to secret,
            *extra,
        ),
    )

    private fun banners(): List<Notification> =
        manager.activeNotifications.map { it.notification }.filter { (it.flags and Notification.FLAG_GROUP_SUMMARY) == 0 }

    private fun child(): Notification = banners().single()

    private fun shownText(n: Notification): List<String> {
        val extras = n.extras
        val keys = listOf(
            NotificationCompat.EXTRA_TITLE, NotificationCompat.EXTRA_TEXT, NotificationCompat.EXTRA_BIG_TEXT,
            NotificationCompat.EXTRA_SUMMARY_TEXT, NotificationCompat.EXTRA_SUB_TEXT, NotificationCompat.EXTRA_TITLE_BIG,
        )
        val plain = keys.mapNotNull { extras.getCharSequence(it)?.toString() }
        val styled = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n)
            ?.messages.orEmpty().map { it.text.toString() }
        return plain + styled
    }

    private val lockedLabel get() = context.getString(R.string.push_placeholder_locked)

    @Test
    fun `une conversation verrouillee n affiche ni son texte ni son avatar ni une action`() = runTest {
        pipeline(lockedStore("c1")).renderNow(
            message("c1", "n1", "senderAvatar" to avatar, "imageURL" to avatar, "subtitle" to secret),
        )

        val banner = child()
        assertThat(shownText(banner).filter { secret in it || "4471" in it }).isEmpty()
        assertThat(shownText(banner)).contains(lockedLabel)
        assertThat(banner.actions).isNull()
        assertThat(banner.extras.containsKey(NotificationCompat.EXTRA_PICTURE)).isFalse()
        coVerify(exactly = 0) { fetcher.fetch(any(), any(), any(), any(), any()) }
    }

    private val group = arrayOf(
        "conversationTitle" to "Famille", "conversationType" to "group", "senderUsername" to "bob75", "senderAvatar" to avatar,
    )

    private fun assertUnnamed(banner: Notification) {
        val said = shownText(banner) + listOfNotNull(
            banner.extras.getCharSequence(NotificationCompat.EXTRA_CONVERSATION_TITLE)?.toString(),
            banner.tickerText?.toString(),
        )
        assertThat(said.filter { "bob" in it.lowercase() || "Famille" in it }).isEmpty()
        assertThat(banner.extras.getCharSequence(NotificationCompat.EXTRA_TITLE).toString())
            .isEqualTo(context.getString(UiR.string.conversation_protected_name))
        assertThat(NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(banner)).isNull()
        assertThat(banner.shortcutId).isNull()
        assertThat(banner.extras.getBoolean(ConversationBannerExtra.SEALED_KEY)).isTrue()
        assertThat(banner.extras.getParcelableArrayList<Parcelable>(Notification.EXTRA_PEOPLE_LIST).orEmpty()).isEmpty()
        assertThat(banner.getLargeIcon()).isNull()
        assertThat(banner.actions).isNull()
    }

    /** Message, réaction, mention, appel manqué, arrivée d'un membre : tout ce qui parle d'un chat à code (#26800). */
    @Test
    fun `une banniere d un chat a code ne dit ni qui ni dans quel groupe, quel que soit son type`() = runTest {
        listOf("new_message", "message_reply", "user_mentioned", "message_reaction", "voicemail", "missed_call", "member_joined").forEach { type ->
            manager.cancelAll()
            pipeline(lockedStore("c1")).renderNow(message("c1", "n-$type", "type" to type, *group))

            assertUnnamed(child())
        }
    }

    /** Deux comptes ont le même chat (#20764) : seul Ada, le compte « user-a », l'a verrouillé ; « user-b » est ouvert. */
    private fun lockedByAda() = InMemoryOpenAccount("user-a").let { account ->
        InMemoryConversationLockStore(account = account).apply {
            setLock("c1", "1234")
            account.id = "user-b"
        }
    }

    /** #20764 — la bannière se tait selon les codes du compte à qui elle va. Seul le nom de ce compte reste. */
    @Test
    fun `la banniere d un autre compte est scellee quand LUI a verrouille ce chat`() = runTest {
        val addressee = BannerAddressee(accountId = "user-a", name = "Ada")

        assertThat(pipeline(lockedByAda()).renderNow(message("c1", "n1", *group), addressee)).isTrue()

        assertUnnamed(child())
        assertThat(shownText(child()).filter { "4471" in it }).isEmpty()
        assertThat(shownText(child())).contains(lockedLabel)
        assertThat(shownText(child())).contains(context.getString(R.string.push_banner_addressee, "Ada"))
        assertThat(child().extras.getString(ConversationBannerExtra.ACCOUNT_KEY)).isEqualTo("user-a")
        coVerify(exactly = 0) { fetcher.fetch(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `le code d un compte ne tait pas la banniere d un autre, pour le meme chat`() = runTest {
        pipeline(lockedByAda()).renderNow(message("c1", "n1", "recipientUserId" to "user-b"))

        assertThat(shownText(child())).contains(secret)
        assertThat(child().extras.getString(ConversationBannerExtra.ACCOUNT_KEY)).isEqualTo("user-b")
    }

    @Test
    fun `un push qui ne nomme pas son compte se tait des qu un compte a verrouille ce chat`() = runTest {
        pipeline(lockedByAda()).renderNow(message("c1", "n1"))

        assertThat(shownText(child()).filter { "4471" in it }).isEmpty()
        assertThat(shownText(child())).contains(lockedLabel)
        assertThat(child().actions).isNull()
    }

    @Test
    fun `un code illisible tait le nom comme un code pose`() = runTest {
        val unreadable = EncryptedConversationLockStore(InMemorySecureStore(allUnreadable = true))

        pipeline(unreadable).renderNow(message("c1", "n1", *group))

        assertUnnamed(child())
    }

    @Test
    fun `une banniere d avant le code ne laisse pas son nom a la suivante`() = runTest {
        val locks = InMemoryConversationLockStore()
        val pipeline = pipeline(locks)
        pipeline.renderNow(message("c1", "n1", *group))
        locks.setLock("c1", "1234")

        pipeline.renderNow(message("c1", "n2", *group))

        assertUnnamed(child())
    }

    @Test
    fun `un code pose pendant que la banniere se compose ne la laisse pas paraitre`() = runTest {
        val locks = InMemoryConversationLockStore()
        coEvery { fetcher.fetch(any(), any(), any(), any(), any()) } answers {
            locks.setLock("c1", "1234")
            imageFile()
        }

        assertThat(pipeline(locks).renderNow(message("c1", "n1", *group))).isFalse()
        assertThat(manager.activeNotifications).isEmpty()
    }

    @Test
    fun `une banniere dit de quel chat elle parle, pour qu un code pose plus tard la retire`() = runTest {
        pipeline(lockedStore()).renderNow(message("c1", "n1", "type" to "message_reaction"))

        assertThat(child().extras.getString(ConversationBannerExtra.ABOUT_KEY)).isEqualTo("c1")
        assertThat(child().extras.getBoolean(ConversationBannerExtra.SEALED_KEY)).isFalse()
    }

    @Test
    fun `la photo d une conversation verrouillee ne voyage pas jusqu a la banniere`() = runTest {
        pipeline(lockedStore("c1")).renderNow(
            message(
                "c1", "n1",
                "senderAvatar" to avatar,
                "attachmentUrl" to photo, "attachmentMimeType" to "image/jpeg", "firstAttachmentUrl" to photo,
                "thumbnailUrl" to photo,
            ),
        )

        val banner = child()
        assertThat(banner.extras.containsKey(NotificationCompat.EXTRA_PICTURE)).isFalse()
        assertThat(banner.getLargeIcon()).isNull()
        coVerify(exactly = 0) { fetcher.fetch(any(), any(), any(), any(), any()) }
    }

    /** App ouverte, une conversation à code ne se signale pas, même par son libellé muet (#26802). */
    @Test
    fun `app ouverte une conversation verrouillee ne poste aucune banniere`() = runTest {
        val pipeline = pipeline(lockedStore("c1"), appInForeground = true)

        assertThat(pipeline.renderNow(message("c1", "n1"))).isFalse()
        assertThat(manager.activeNotifications).isEmpty()

        assertThat(pipeline.renderNow(message("c2", "n2"))).isTrue()
    }

    @Test
    fun `sans verrou le texte est servi et la photo est demandee`() = runTest {
        pipeline(lockedStore("autre")).renderNow(message("c1", "n1", "senderAvatar" to avatar))

        assertThat(shownText(child())).contains(secret)
        coVerify(exactly = 1) { fetcher.fetch(avatar, any(), any(), any(), any()) }
    }

    @Test
    fun `seule la conversation verrouillee est scellee`() = runTest {
        val pipeline = pipeline(lockedStore("c1"))
        pipeline.renderNow(message("c1", "n1"))
        pipeline.renderNow(message("c2", "n2"))

        val texts = banners().map(::shownText)
        assertThat(texts.count { list -> list.any { "4471" in it } }).isEqualTo(1)
        assertThat(texts.count { list -> lockedLabel in list }).isEqualTo(1)
    }

    @Test
    fun `le toucher d une banniere verrouillee ouvre toujours la conversation`() = runTest {
        pipeline(lockedStore("c1")).renderNow(message("c1", "n1"))

        val (payload, _) = PushTapExtras.read(shadowOf(child().contentIntent).savedIntent)
        assertThat(payload.conversationId).isEqualTo("c1")
        assertThat(payload.messageId).isEqualTo("m-n1")
    }

    @Test
    fun `un message verrouille ne recopie pas l historique en clair de la banniere deja posee`() = runTest {
        val locks = InMemoryConversationLockStore()
        val pipeline = pipeline(locks)
        pipeline.renderNow(message("c1", "n1"))
        locks.setLock("c1", "1234")
        pipeline.renderNow(message("c1", "n2", "body" to "second secret 8842"))

        val everything = shownText(child())
        assertThat(everything.filter { "4471" in it || "8842" in it }).isEmpty()
        assertThat(everything).contains(lockedLabel)
    }

    @Test
    fun `un push de synchronisation silencieuse d une conversation verrouillee ne poste rien`() = runTest {
        val silent = IncomingPush.of(mapOf("type" to "new_message", "notificationId" to "n1", "conversationId" to "c1"))

        val posted = pipeline(lockedStore("c1")).renderNow(silent)

        assertThat(posted).isFalse()
        assertThat(manager.activeNotifications).isEmpty()
    }

    @Test
    fun `le bloc notification d un push legacy est scelle lui aussi`() = runTest {
        val legacy = IncomingPush.of(
            data = mapOf("type" to "new_message", "notificationId" to "n1", "conversationId" to "c1", "senderId" to "u1", "senderDisplayName" to "Bob"),
            notificationTitle = "Bob",
            notificationBody = secret,
            hasNotificationBlock = true,
        )

        pipeline(lockedStore("c1")).renderNow(legacy)

        assertThat(shownText(child()).filter { "4471" in it }).isEmpty()
        assertThat(shownText(child())).contains(lockedLabel)
    }

    @Test
    fun `un verrou illisible scelle la banniere plutot que de la laisser fuir`() = runTest {
        val broken = mockk<ConversationLockStore> {
            every { forAccount(any()) } answers { self as ConversationLockStore }
            every { isLockedOrUnknown(any()) } throws IllegalStateException("keystore")
        }

        pipeline(broken).renderNow(message("c1", "n1", "senderAvatar" to avatar))

        assertThat(shownText(child()).filter { "4471" in it }).isEmpty()
        assertThat(child().actions).isNull()
        coVerify(exactly = 0) { fetcher.fetch(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `un coffre de verrous illisible scelle la banniere au lieu de la laisser passer en clair`() = runTest {
        val unreadable = EncryptedConversationLockStore(InMemorySecureStore(allUnreadable = true))

        pipeline(unreadable).renderNow(message("c1", "n1", "senderAvatar" to avatar))

        assertThat(shownText(child()).filter { "4471" in it }).isEmpty()
        assertThat(shownText(child())).contains(lockedLabel)
        assertThat(child().actions).isNull()
        coVerify(exactly = 0) { fetcher.fetch(any(), any(), any(), any(), any()) }
    }
}
