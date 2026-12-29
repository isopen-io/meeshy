package me.meeshy.app.sync

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.connection.ConnectionStatusStore
import me.meeshy.sdk.model.TypingEvent
import me.meeshy.sdk.model.sync.OutboxNavigationSource
import me.meeshy.sdk.model.sync.OutboxUiIcon
import me.meeshy.sdk.model.sync.OutboxUiItem
import me.meeshy.sdk.model.sync.OutboxUiKind
import me.meeshy.sdk.model.sync.OutboxUiStatus
import me.meeshy.sdk.model.syncpill.GameActPillAnnouncements
import me.meeshy.sdk.outbox.OfflineQueuePillProviding
import me.meeshy.sdk.syncpill.InMemorySyncPillPreferencesStore
import me.meeshy.sdk.syncpill.SyncPillGameAnnouncement
import me.meeshy.sdk.syncpill.SyncPillGameAnnouncements
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SyncPillViewModelTest {
    private class Fakes {
        val online = MutableStateFlow(true)
        val socket = MutableStateFlow(true)
        val items = MutableStateFlow<List<OutboxUiItem>>(emptyList())
        val started = MutableSharedFlow<TypingEvent>(extraBufferCapacity = 8)
        val stopped = MutableSharedFlow<TypingEvent>(extraBufferCapacity = 8)
        val sent = MutableSharedFlow<Pair<String, String>>(extraBufferCapacity = 8)
        val open = MutableStateFlow<String?>(null)
        val protectedIds = MutableStateFlow(emptySet<String>())
        val types = MutableStateFlow(mapOf("c1" to "direct", "c2" to "direct", "g1" to "group", "k1" to "community"))
        val prefs = InMemorySyncPillPreferencesStore()
        val game = SyncPillGameAnnouncements()
        val retried = mutableListOf<String>()
        var retryResult = true

        val queue = object : OfflineQueuePillProviding {
            override val pendingUiItems: Flow<List<OutboxUiItem>> = items
            override suspend fun retryItem(outboxId: String): Boolean {
                retried += outboxId
                return retryResult
            }
        }
        val typing = object : SyncPillTypingSource {
            override val started: Flow<TypingEvent> = this@Fakes.started
            override val stopped: Flow<TypingEvent> = this@Fakes.stopped
            override val sent: Flow<Pair<String, String>> = this@Fakes.sent
            override val selfId: String? = "me"
            override val openConversationId: Flow<String?> = open
            override val conversationTypes: Flow<Map<String, String>> = types
            override fun isProtected(conversationId: String): Boolean = conversationId in protectedIds.value
            override val protectedConversationIds: Flow<Set<String>> = protectedIds
        }
        val store = ConnectionStatusStore(online, socket, MutableStateFlow(0))
        val batteryItems = MutableSharedFlow<SyncPillBatteryItem>(extraBufferCapacity = 8)
        val battery = object : SyncPillBatterySource {
            override val announcements: Flow<SyncPillBatteryItem> = batteryItems
        }
        val phoneItems = MutableSharedFlow<SyncPillPhoneReachabilityItem>(extraBufferCapacity = 8)
        val phone = object : SyncPillPhoneReachabilitySource {
            override val announcements: Flow<SyncPillPhoneReachabilityItem> = phoneItems
        }
        val inactivityItems = MutableSharedFlow<SyncPillInactivityItem>(extraBufferCapacity = 8)
        val inactivity = object : SyncPillInactivitySource {
            override val announcements: Flow<SyncPillInactivityItem> = inactivityItems
        }
        val phoneCallItems = MutableSharedFlow<SyncPillPhoneCallItem>(extraBufferCapacity = 8)
        val phoneCall = object : SyncPillPhoneCallSource {
            override val announcements: Flow<SyncPillPhoneCallItem> = phoneCallItems
        }
        val localTimeItems = MutableSharedFlow<SyncPillLocalTimeItem>(extraBufferCapacity = 8)
        val localTime = object : SyncPillLocalTimeSource {
            override val announcements: Flow<SyncPillLocalTimeItem> = localTimeItems
        }
        val sleepItems = MutableSharedFlow<SyncPillSleepItem>(extraBufferCapacity = 8)
        val sleep = object : SyncPillSleepSource {
            override val announcements: Flow<SyncPillSleepItem> = sleepItems
        }
        val fallItems = MutableSharedFlow<SyncPillFallItem>(extraBufferCapacity = 8)
        val fall = object : SyncPillFallSource {
            override val announcements: Flow<SyncPillFallItem> = fallItems
        }
        val unwellItems = MutableSharedFlow<SyncPillUnwellItem>(extraBufferCapacity = 8)
        val unwell = object : SyncPillUnwellSource {
            override val announcements: Flow<SyncPillUnwellItem> = unwellItems
        }
        val callAvailabilityItems = MutableSharedFlow<SyncPillCallAvailabilityItem>(extraBufferCapacity = 8)
        val callAvailability = object : SyncPillCallAvailabilitySource {
            override val announcements: Flow<SyncPillCallAvailabilityItem> = callAvailabilityItems
        }
    }

    @Before
    fun setUp() = Dispatchers.setMain(StandardTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.viewModel(f: Fakes): SyncPillViewModel {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val vm = SyncPillViewModel(
            f.store,
            f.queue,
            f.typing,
            f.battery,
            f.phone,
            f.inactivity,
            phoneCallSource = f.phoneCall,
            fallSource = f.fall,
            localTimeSource = f.localTime,
            sleepSource = f.sleep,
            unwellSource = f.unwell,
            callAvailabilitySource = f.callAvailability,
            preferencesStore = f.prefs,
            gameSource = f.game,
        ) { testScheduler.currentTime }
        backgroundScope.launch { vm.uiState.collect { } }
        runCurrent()
        return vm
    }

    private fun message(id: String, status: OutboxUiStatus = OutboxUiStatus.PENDING, createdAt: Long = 0) =
        OutboxUiItem(id, OutboxUiKind.MESSAGE, null, OutboxUiIcon.TEXT, 0, OutboxNavigationSource.Conversation("c1", id), status, createdAt)

    @Test
    fun `une annonce de batterie defile puis quitte la pastille et ne revient pas`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val item = SyncPillBatteryItem("battery:u2:critical:1", "u2", "Alice · 5 %")
        f.batteryItems.emit(item)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly("Alice · 5 %")

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.batteryItems.emit(item)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `une annonce de telephone injoignable defile, disparait et ne revient que sur un nouvel evenement`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val unreachable = SyncPillPhoneReachabilityItem("phone:u2:unreachable:1", "u2", "Le téléphone de Ada est injoignable depuis 14:10")
        f.phoneItems.emit(unreachable)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(unreachable.label)
        assertThat(vm.uiState.value.rows.single().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.PHONE_UNREACHABLE)

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.phoneItems.emit(unreachable)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        val reachable = SyncPillPhoneReachabilityItem("phone:u2:reachable:2", "u2", "Le téléphone de Ada répond de nouveau")
        f.phoneItems.emit(reachable)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(reachable.label)
    }

    @Test
    fun `une alerte d'inactivite defile, disparait, et le retour la remplace sur un nouvel evenement`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val alert = SyncPillInactivityItem("inactivity:u2:alert:1", "u2", "Jacques n'a pas répondu à « Tout va bien ? »")
        f.inactivityItems.emit(alert)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(alert.label)
        assertThat(vm.uiState.value.rows.single().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.INACTIVITY)

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.inactivityItems.emit(alert)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        val responded = SyncPillInactivityItem("inactivity:u2:responded:2", "u2", "Jacques va bien")
        f.inactivityItems.emit(responded)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(responded.label)
    }

    @Test
    fun `une chute detectee defile en tete, disparait, et le retour la remplace pour la meme personne`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.phoneCallItems.emit(SyncPillPhoneCallItem("phone-call:u3:started:1", "u3", "Jacques est en appel"))
        val detected = SyncPillFallItem("fall:u2:detected:1", "u2", "Une chute a été détectée sur la montre d'Awa")
        f.fallItems.emit(detected)
        runCurrent()
        assertThat(vm.uiState.value.rows.first().literalLabel).isEqualTo(detected.label)
        assertThat(vm.uiState.value.rows.first().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.FALL)

        val responded = SyncPillFallItem("fall:u2:responded:2", "u2", "Awa va bien")
        f.fallItems.emit(responded)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).contains(responded.label)
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).doesNotContain(detected.label)

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `le malaise d'un Sang defile apres la chute, disparait et ne revient pas`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.phoneCallItems.emit(SyncPillPhoneCallItem("phone-call:u3:started:1", "u3", "Jacques est en appel"))
        val unwell = SyncPillUnwellItem("unwell:u2:declared:1", "u2", "Awa ne se sent pas bien")
        f.unwellItems.emit(unwell)
        runCurrent()
        assertThat(vm.uiState.value.rows.first().literalLabel).isEqualTo(unwell.label)
        assertThat(vm.uiState.value.rows.first().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.UNWELL)

        val fall = SyncPillFallItem("fall:u4:detected:1", "u4", "Une chute a été détectée sur la montre de Sam")
        f.fallItems.emit(fall)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }.take(2)).containsExactly(fall.label, unwell.label).inOrder()

        f.unwellItems.emit(unwell)
        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).doesNotContain(unwell.label)
    }

    @Test
    fun `dispo pour un appel defile apres les urgences, disparait et ne revient pas`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val available = SyncPillCallAvailabilityItem("call-availability:u2:available:1", "u2", "Awa est dispo pour un appel")
        f.callAvailabilityItems.emit(available)
        runCurrent()
        assertThat(vm.uiState.value.rows.first().literalLabel).isEqualTo(available.label)
        assertThat(vm.uiState.value.rows.first().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.CALL_AVAILABILITY)

        val unwell = SyncPillUnwellItem("unwell:u3:declared:1", "u3", "Sam ne se sent pas bien")
        f.unwellItems.emit(unwell)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }.take(2)).containsExactly(unwell.label, available.label).inOrder()

        f.callAvailabilityItems.emit(available)
        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).doesNotContain(available.label)
    }

    @Test
    fun `l'heure locale d'un Ami defile, disparait, ne revient pas et un nouveau voyage la remplace`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val tokyo = SyncPillLocalTimeItem("local-time:u2:Asia/Tokyo:changed:1", "u2", "Awa est maintenant à l'heure de Tokyo")
        f.localTimeItems.emit(tokyo)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(tokyo.label)
        assertThat(vm.uiState.value.rows.single().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.LOCAL_TIME)

        val paris = SyncPillLocalTimeItem("local-time:u2:Europe/Paris:changed:2", "u2", "Awa est maintenant à l'heure de Paris")
        f.localTimeItems.emit(paris)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(paris.label)

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.localTimeItems.emit(paris)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `le reveil d'un Proche defile, disparait, ne revient pas et un nouveau reveil le remplace`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val woke = SyncPillSleepItem("sleep:u2:woke:1", "u2", "Awa : réveil à 07:05")
        f.sleepItems.emit(woke)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(woke.label)
        assertThat(vm.uiState.value.rows.single().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.SLEEP)

        val later = SyncPillSleepItem("sleep:u2:woke:2", "u2", "Awa : réveil à 07:40")
        f.sleepItems.emit(later)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(later.label)

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.sleepItems.emit(later)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `en appel defile, disparait, et le raccroche le remplace pour la meme personne`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val started = SyncPillPhoneCallItem("phone-call:u2:started:1", "u2", "Jacques est en appel")
        f.phoneCallItems.emit(started)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(started.label)
        assertThat(vm.uiState.value.rows.single().glyph).isEqualTo(me.meeshy.sdk.model.syncpill.SyncPillGlyph.PHONE_CALL)

        val ended = SyncPillPhoneCallItem("phone-call:u2:ended:2", "u2", "Jacques a raccroché")
        f.phoneCallItems.emit(ended)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly(ended.label)

        advanceTimeBy(6_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.phoneCallItems.emit(ended)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `batterie et telephone injoignable defilent ensemble`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.batteryItems.emit(SyncPillBatteryItem("battery:u2:critical:1", "u2", "Alice · 5 %"))
        f.phoneItems.emit(SyncPillPhoneReachabilityItem("phone:u3:unreachable:1", "u3", "Le téléphone de Bob est injoignable depuis 9:00"))
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel })
            .containsExactly("Alice · 5 %", "Le téléphone de Bob est injoignable depuis 9:00").inOrder()
    }

    @Test
    fun `connecte et file vide, rien n'est montre`() = runTest {
        val vm = viewModel(Fakes())
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `sans reseau la pastille dit hors ligne puis confirme le retour 4 secondes`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.online.value = false
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.labelKey }).containsExactly("connection.offline")

        f.online.value = true
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.labelKey }).containsExactly("connection.online")

        advanceTimeBy(4_001)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `une socket tombee ne se montre qu'apres la grace de 3 secondes`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.socket.value = false
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        advanceTimeBy(3_001)
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.labelKey }).containsExactly("connection.reconnecting")
    }

    @Test
    fun `les operations de la file passent apres l'etat de connexion`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.online.value = false
        f.items.value = listOf(message("a"))
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.id }).containsExactly("status.offline", "op:a").inOrder()
    }

    @Test
    fun `un echec sort de l'affichage apres sa fenetre de 60 secondes`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.items.value = listOf(message("a", OutboxUiStatus.EXHAUSTED, createdAt = 0))
        runCurrent()
        assertThat(vm.uiState.value.rows.single().labelKey).isEqualTo("sync.pill.failed.message")

        advanceTimeBy(60_200)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `un ami qui ecrit ailleurs s'annonce, ici il se tait, et son message l'eteint`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.started.emit(TypingEvent("c1", "u1", "ana"))
        runCurrent()
        assertThat(vm.uiState.value.rows.single().literalLabel).isEqualTo("@ana")

        f.open.value = "c1"
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.open.value = null
        runCurrent()
        f.sent.emit("c1" to "u1")
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `ma propre frappe ne s'annonce pas, et une frappe sans stop s'eteint apres 15 secondes`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.started.emit(TypingEvent("c1", "me", "moi"))
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.started.emit(TypingEvent("c2", "u2", "bob"))
        runCurrent()
        assertThat(vm.uiState.value.rows).hasSize(1)
        advanceTimeBy(SyncPillViewModel.TYPING_SAFETY_TIMEOUT_MS + 1)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `26802 la frappe dans une conversation protegee par un code ne s'annonce jamais`() = runTest {
        val f = Fakes().apply { protectedIds.value = setOf("c1") }
        val vm = viewModel(f)

        f.started.emit(TypingEvent("c1", "u1", "ana"))
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.started.emit(TypingEvent("c2", "u2", "bob"))
        runCurrent()
        assertThat(vm.uiState.value.rows.single().literalLabel).isEqualTo("@bob")
    }

    @Test
    fun `26802 un code pose pendant qu'on y ecrit tait la frappe aussitot`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.started.emit(TypingEvent("c1", "u1", "ana"))
        runCurrent()
        assertThat(vm.uiState.value.rows.single().literalLabel).isEqualTo("@ana")

        f.protectedIds.value = setOf("c1")
        runCurrent()

        assertThat(vm.uiState.value.rows).isEmpty()
    }

    @Test
    fun `relancer un echec appelle retryItem et dit le resultat`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        val results = mutableListOf<SyncPillEffect>()
        backgroundScope.launch { vm.effectFlow.collect { results += it } }
        runCurrent()

        vm.onEvent(SyncPillUiEvent.Retry("o1"))
        runCurrent()
        assertThat(f.retried).containsExactly("o1")
        assertThat(results).containsExactly(SyncPillEffect.RetryResult(started = true))

        f.retryResult = false
        vm.onEvent(SyncPillUiEvent.Retry("o2"))
        runCurrent()
        assertThat(results.last()).isEqualTo(SyncPillEffect.RetryResult(started = false))
    }

    @Test
    fun `25340 la frappe d'un groupe ou d'une communaute se tait par defaut et s'annonce si on l'active`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.started.emit(TypingEvent("g1", "u1", "ana"))
        f.started.emit(TypingEvent("k1", "u2", "bob"))
        f.started.emit(TypingEvent("x9", "u3", "cyd"))
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.prefs.update { it.copy(typingInGroups = true) }
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly("@ana", "@cyd")

        f.prefs.update { it.copy(typingInGroups = false, typingInCommunities = true, typingInDirect = false) }
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly("@bob")
    }

    @Test
    fun `25340 couper la connexion et les envois tait leurs rangees, jamais un echec`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.prefs.update { it.copy(showsConnection = false, showsOutbox = false) }
        f.online.value = false
        f.items.value = listOf(message("a"), message("b", OutboxUiStatus.EXHAUSTED))
        runCurrent()

        assertThat(vm.uiState.value.rows.map { it.id }).containsExactly("op:b")
    }

    @Test
    fun `25340 l'acte du Jeu se dit dans la pastille, le temps de se lire, et se coupe par son reglage`() = runTest {
        val f = Fakes()
        val vm = viewModel(f)
        f.game.announce(SyncPillGameAnnouncement("act-1", "Acte II · 3 sur 5"))
        runCurrent()
        assertThat(vm.uiState.value.rows.map { it.literalLabel }).containsExactly("Acte II · 3 sur 5")

        advanceTimeBy(GameActPillAnnouncements.VISIBLE_MS + 1)
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()

        f.prefs.update { it.copy(showsGame = false) }
        f.game.announce(SyncPillGameAnnouncement("act-2", "Acte II · 4 sur 5"))
        runCurrent()
        assertThat(vm.uiState.value.rows).isEmpty()
    }
}
