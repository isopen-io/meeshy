package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.relation.BringAvailability
import me.meeshy.sdk.model.relation.BringSent
import me.meeshy.sdk.model.relation.RelationPersonSettings
import me.meeshy.sdk.model.relation.RelationPersonSwitch
import me.meeshy.sdk.model.relation.RelationReceptionSetting
import me.meeshy.sdk.model.relation.RelationSettingsChangedEvent
import me.meeshy.sdk.model.relation.RelationSettingsScope
import me.meeshy.sdk.model.relation.RelationShareGrant
import me.meeshy.sdk.model.relation.RelationSubscription
import me.meeshy.sdk.relation.BringGateway
import me.meeshy.sdk.relation.BringSendOutcome
import org.junit.After
import org.junit.Before
import org.junit.Test

/** « Bloquer ses Bring », « Couper son talkie » et « Ce que j'écoute » sur la fiche d'un lien (#16617, #16675, #16836) — iso `CircleReceptionBlockViewModelTests.swift`. */
@OptIn(ExperimentalCoroutinesApi::class)
class CircleReceptionBlockViewModelTest {

    @Before fun setUp() { Dispatchers.setMain(UnconfinedTestDispatcher()) }

    @After fun tearDown() { Dispatchers.resetMain() }

    private class FakeGateway(var served: RelationPersonSettings? = RelationPersonSettings("u2", bringBlocked = false)) : BringGateway {
        var answer: CompletableDeferred<RelationPersonSettings?>? = null
        val writes = mutableListOf<Boolean>()
        val settings = mutableListOf<RelationReceptionSetting>()
        val grants = mutableListOf<RelationShareGrant>()
        val subscriptions = mutableListOf<RelationSubscription>()
        override val outgoing: StateFlow<Map<String, BringSent>> = MutableStateFlow(emptyMap())
        override suspend fun availability(userId: String): BringAvailability? = null
        override suspend fun send(userId: String): BringSendOutcome = BringSendOutcome.Failed
        override fun cancel(toUserId: String) = Unit
        override suspend fun personSettings(userId: String) = served
        override suspend fun setReceptionBlocked(
            userId: String,
            setting: RelationReceptionSetting,
            blocked: Boolean,
        ): RelationPersonSettings? {
            writes += blocked
            settings += setting
            val pending = answer ?: return when (setting) {
                RelationReceptionSetting.BRING -> RelationPersonSettings(userId, bringBlocked = blocked)
                RelationReceptionSetting.TALKIE -> RelationPersonSettings(userId, talkieBlocked = blocked)
                RelationReceptionSetting.TOGETHER -> RelationPersonSettings(userId, togetherBlocked = blocked)
            }
            return pending.await()
        }

        override suspend fun setShareGranted(
            userId: String,
            grant: RelationShareGrant,
            granted: Boolean,
        ): RelationPersonSettings? {
            writes += granted
            grants += grant
            val pending = answer ?: return RelationPersonSettings(userId, listeningCategoryShared = granted)
            return pending.await()
        }

        override suspend fun setSubscribed(
            userId: String,
            subscription: RelationSubscription,
            subscribed: Boolean,
        ): RelationPersonSettings? {
            writes += subscribed
            subscriptions += subscription
            val pending = answer ?: return RelationPersonSettings(userId, newsNotify = subscribed)
            return pending.await()
        }
    }

    private val listening = RelationPersonSwitch.Share(RelationShareGrant.LISTENING_CATEGORY)

    private fun loaded(gateway: FakeGateway, setting: RelationReceptionSetting = RelationReceptionSetting.BRING) =
        loaded(gateway, RelationPersonSwitch.Reception(setting))

    private val changes = MutableSharedFlow<RelationSettingsChangedEvent>(extraBufferCapacity = 8)

    private fun loaded(gateway: FakeGateway, personSwitch: RelationPersonSwitch) =
        CircleReceptionBlockViewModel(gateway, changes).also { it.load("u2", personSwitch) }

    @Test
    fun `un reglage change sur un autre de mes appareils se relit sur la fiche ouverte`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", talkieBlocked = false))
        val viewModel = loaded(gateway, RelationReceptionSetting.TALKIE)
        gateway.served = RelationPersonSettings("u2", talkieBlocked = true)

        changes.tryEmit(RelationSettingsChangedEvent("u2", RelationSettingsScope.PERSON))

        assertThat(viewModel.state.value.isOn).isTrue()
    }

    @Test
    fun `un changement d'une autre personne ou d'une autre famille ne relit rien`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", talkieBlocked = false))
        val viewModel = loaded(gateway, RelationReceptionSetting.TALKIE)
        gateway.served = RelationPersonSettings("u2", talkieBlocked = true)

        changes.tryEmit(RelationSettingsChangedEvent("u3", RelationSettingsScope.PERSON))
        changes.tryEmit(RelationSettingsChangedEvent("u2", RelationSettingsScope.BATTERY))

        assertThat(viewModel.state.value.isOn).isFalse()
    }

    @Test
    fun `le reglage servi est lu a l'ouverture`() {
        val viewModel = loaded(FakeGateway(served = RelationPersonSettings("u2", bringBlocked = true)))
        assertThat(viewModel.state.value.isOn).isTrue()
    }

    @Test
    fun `bloquer bascule tout de suite, avant la reponse du serveur`() {
        val gateway = FakeGateway().apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway)

        viewModel.setOn(true)
        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(viewModel.state.value.isSaving).isTrue()

        gateway.answer!!.complete(RelationPersonSettings("u2", bringBlocked = true))
        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(viewModel.state.value.isSaving).isFalse()
        assertThat(gateway.writes).containsExactly(true)
    }

    @Test
    fun `un refus rend l'etat d'avant et le dit`() {
        val gateway = FakeGateway().apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway)

        viewModel.setOn(true)
        gateway.answer!!.complete(null)

        assertThat(viewModel.state.value.isOn).isFalse()
        assertThat(viewModel.state.value.failed).isTrue()
        viewModel.consumeFailure()
        assertThat(viewModel.state.value.failed).isFalse()
    }

    @Test
    fun `aucune ecriture pendant une ecriture en cours, ni pour l'etat deja servi`() {
        val gateway = FakeGateway().apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway)

        viewModel.setOn(false)
        viewModel.setOn(true)
        viewModel.setOn(false)

        assertThat(gateway.writes).containsExactly(true)
    }

    @Test
    fun `couper le talkie lit et ecrit son propre reglage, jamais celui du Bring`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", bringBlocked = true, talkieBlocked = false))
        val viewModel = loaded(gateway, RelationReceptionSetting.TALKIE)
        assertThat(viewModel.state.value.isOn).isFalse()

        viewModel.setOn(true)

        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(gateway.settings).containsExactly(RelationReceptionSetting.TALKIE)
    }

    @Test
    fun `couper les invitations ensemble lit et ecrit son propre reglage, ni Bring ni talkie`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", bringBlocked = true, talkieBlocked = true))
        val viewModel = loaded(gateway, RelationReceptionSetting.TOGETHER)
        assertThat(viewModel.state.value.isOn).isFalse()

        viewModel.setOn(true)

        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(gateway.settings).containsExactly(RelationReceptionSetting.TOGETHER)
    }

    @Test
    fun `ce que j'ecoute est decoche par defaut, meme quand un blocage est pose`() {
        val viewModel = loaded(FakeGateway(served = RelationPersonSettings("u2", bringBlocked = true, talkieBlocked = true)), listening)
        assertThat(viewModel.state.value.isOn).isFalse()
    }

    @Test
    fun `accorder ce que j'ecoute coche tout de suite et n'ecrit que l'accord`() {
        val gateway = FakeGateway().apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway, listening)

        viewModel.setOn(true)
        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(viewModel.state.value.isSaving).isTrue()

        gateway.answer!!.complete(RelationPersonSettings("u2", listeningCategoryShared = true))
        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(gateway.grants).containsExactly(RelationShareGrant.LISTENING_CATEGORY)
        assertThat(gateway.settings).isEmpty()
    }

    @Test
    fun `un accord refuse revient decoche et le dit`() {
        val gateway = FakeGateway().apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway, listening)

        viewModel.setOn(true)
        gateway.answer!!.complete(null)

        assertThat(viewModel.state.value.isOn).isFalse()
        assertThat(viewModel.state.value.failed).isTrue()
    }

    private val news = RelationPersonSwitch.Subscription(RelationSubscription.NEWS)

    @Test
    fun `ses nouveautes ne sont offertes qu'une fois servies (#23464)`() {
        val gateway = FakeGateway(served = null)
        val viewModel = CircleReceptionBlockViewModel(gateway, changes)
        viewModel.load("u2", news)
        assertThat(viewModel.state.value.isServed).isFalse()

        val older = loaded(FakeGateway(served = RelationPersonSettings("u2", bringBlocked = true)), news)
        assertThat(older.state.value.isServed).isFalse()

        val served = loaded(FakeGateway(served = RelationPersonSettings("u2", newsNotify = true)), news)
        assertThat(served.state.value.isServed).isTrue()
        assertThat(served.state.value.isOn).isTrue()
    }

    @Test
    fun `un blocage reste offert avant meme sa lecture`() {
        val viewModel = CircleReceptionBlockViewModel(FakeGateway(served = null), changes)
        viewModel.load("u2", RelationPersonSwitch.Reception(RelationReceptionSetting.BRING))
        assertThat(viewModel.state.value.isServed).isTrue()
    }

    @Test
    fun `couper ses nouveautes bascule tout de suite et n'ecrit que l'abonnement`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", newsNotify = true)).apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway, news)

        viewModel.setOn(false)
        assertThat(viewModel.state.value.isOn).isFalse()
        assertThat(viewModel.state.value.isSaving).isTrue()

        gateway.answer!!.complete(RelationPersonSettings("u2", newsNotify = false))
        assertThat(viewModel.state.value.isOn).isFalse()
        assertThat(gateway.subscriptions).containsExactly(RelationSubscription.NEWS)
        assertThat(gateway.settings).isEmpty()
        assertThat(gateway.grants).isEmpty()
    }

    @Test
    fun `un refus sur ses nouveautes rend l'etat d'avant et le dit`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", newsNotify = true)).apply { answer = CompletableDeferred() }
        val viewModel = loaded(gateway, news)

        viewModel.setOn(false)
        gateway.answer!!.complete(null)

        assertThat(viewModel.state.value.isOn).isTrue()
        assertThat(viewModel.state.value.failed).isTrue()
    }

    @Test
    fun `ses nouveautes changees sur un autre de mes appareils se relisent`() {
        val gateway = FakeGateway(served = RelationPersonSettings("u2", newsNotify = true))
        val viewModel = loaded(gateway, news)
        gateway.served = RelationPersonSettings("u2", newsNotify = false)

        changes.tryEmit(RelationSettingsChangedEvent("u2", RelationSettingsScope.PERSON))

        assertThat(viewModel.state.value.isOn).isFalse()
        assertThat(viewModel.state.value.isServed).isTrue()
    }
}
