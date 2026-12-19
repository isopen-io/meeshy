package me.meeshy.app.battery

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.app.push.IncomingPush
import me.meeshy.sdk.battery.BatteryForegroundNotice
import me.meeshy.sdk.battery.BatteryForegroundNotices
import org.junit.Test

/** App ouverte, l'annonce de batterie passe par la SyncPill À LA PLACE de la bannière, jamais les deux (#14147). */
class BatteryPushHandlerTest {
    private fun push(vararg pairs: Pair<String, String>) = IncomingPush.of(mapOf(*pairs))

    private val announcement = push("type" to "device_battery", "notificationId" to "n1", "title" to "Alice", "body" to "5 %")

    @Test
    fun `app ouverte avec une pastille, l'annonce defile et la banniere ne part pas`() = runTest {
        val notices = BatteryForegroundNotices()
        val handler = BatteryPushHandler(notices, { true }, {})
        var received: BatteryForegroundNotice? = null
        val job = launch(UnconfinedTestDispatcher(testScheduler)) { received = notices.notices.first() }

        assertThat(handler.handle(announcement)).isTrue()
        runCurrent()
        assertThat(received).isEqualTo(BatteryForegroundNotice("battery:push:n1", "Alice · 5 %"))
        job.cancel()
    }

    @Test
    fun `app fermee ou sans pastille, la banniere part`() {
        assertThat(BatteryPushHandler(BatteryForegroundNotices(), { false }, {}).handle(announcement)).isFalse()
        assertThat(BatteryPushHandler(BatteryForegroundNotices(), { true }, {}).handle(announcement)).isFalse()
    }

    @Test
    fun `un autre push n'est pas le sien`() {
        assertThat(BatteryPushHandler(BatteryForegroundNotices(), { true }, {}).handle(push("type" to "new_message"))).isFalse()
    }

    private class RecordingAsks : me.meeshy.sdk.battery.BatteryAskGateway {
        val offered = mutableListOf<me.meeshy.sdk.model.battery.BatteryAsk>()
        override val pending = kotlinx.coroutines.flow.MutableStateFlow<me.meeshy.sdk.model.battery.BatteryAsk?>(null)
        override val answers = kotlinx.coroutines.flow.MutableSharedFlow<me.meeshy.sdk.model.battery.BatteryAskAnswered>()
        override suspend fun ask(userId: String, name: String?) = me.meeshy.sdk.model.battery.BatteryAskOutcome.SENT
        override suspend fun answer(askId: String, answer: me.meeshy.sdk.model.battery.BatteryAskAnswer) =
            me.meeshy.sdk.model.battery.BatteryAskAnswerOutcome.DONE
        override suspend fun answerFromNotification(askId: String, answer: me.meeshy.sdk.model.battery.BatteryAskAnswer) =
            me.meeshy.sdk.model.battery.BatteryAskAnswerOutcome.DONE
        override fun offer(ask: me.meeshy.sdk.model.battery.BatteryAsk) {
            offered += ask
        }
        override fun dismiss(askId: String) = Unit
    }

    private val ask = push(
        "type" to "device_battery_ask", "notificationId" to "n2", "askId" to "0123456789abcdef0123456789abcdef",
        "userId" to "u1", "senderUsername" to "alice", "senderDisplayName" to "Alice", "askerLevel" to "40", "askerCharging" to "true",
    )

    @Test
    fun `tu as la charge app ouverte ouvre la modale a la place de la banniere`() {
        val asks = RecordingAsks()

        assertThat(BatteryPushHandler(BatteryForegroundNotices(), { true }, {}, asks).handle(ask)).isTrue()
        assertThat(asks.offered.single().asker.name).isEqualTo("Alice")
        assertThat(asks.offered.single().askerBattery?.level).isEqualTo(40)
    }

    @Test
    fun `tu as la charge app fermee laisse partir la banniere a actions`() {
        val asks = RecordingAsks()

        assertThat(BatteryPushHandler(BatteryForegroundNotices(), { false }, {}, asks).handle(ask)).isFalse()
        assertThat(asks.offered).isEmpty()
        assertThat(BatteryAskActionPlan.askIdOf(ask)).isEqualTo("0123456789abcdef0123456789abcdef")
        assertThat(BatteryAskActionPlan.askIdOf(announcement)).isNull()
        assertThat(BatteryAskActionPlan.askIdOf(push("type" to "device_battery_ask", "askId" to "nope"))).isNull()
    }
}
