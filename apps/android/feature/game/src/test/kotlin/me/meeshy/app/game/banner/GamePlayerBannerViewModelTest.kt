package me.meeshy.app.game.banner

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.game.GameWriteOutcome
import me.meeshy.sdk.game.InMemoryGameDevicePrefsStore
import me.meeshy.sdk.model.game.ChestClaimResponse
import me.meeshy.sdk.model.game.ChestStatus
import me.meeshy.sdk.model.game.DailyChest
import me.meeshy.sdk.model.game.GameBannerRecall
import me.meeshy.sdk.model.game.GameBlock
import me.meeshy.sdk.model.game.GameBlockParser
import me.meeshy.sdk.model.game.GamePlayerBannerOpening
import me.meeshy.sdk.model.game.pages.GameDevicePrefs
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Le bandeau du joueur, vivant (#21581) — miroir des témoins iOS de `PlayerBannerStore` : le cache d'abord, trente
 * secondes à l'ouverture, cinq secondes de retour quand l'Offrande devient prête, rien sous « Jeu masqué », et une
 * vraie absence le rouvre en relisant le jeu ; l'Offrande prête s'ouvre sur place (#21717), comme `openOffering` iOS.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GamePlayerBannerViewModelTest {

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun tearDown() = Dispatchers.resetMain()

    private var clock = 1_000_000L
    private val cached = MutableStateFlow<GameBlock?>(null)
    private val served = MutableSharedFlow<GameBlock>(extraBufferCapacity = 4)
    private var revalidations = 0

    private val game: GameBlock = checkNotNull(GameBlockParser.parse(BLOCK))

    private fun withChest(status: ChestStatus) = game.copy(chest = game.chest.copy(status = status))

    private val claims = mutableListOf<String>()
    private var nextIds = generateSequence(1) { it + 1 }.map { "intention-$it" }.iterator()
    private var claimAnswer: suspend (String) -> GameWriteOutcome<ChestClaimResponse> = {
        GameWriteOutcome.Done(ChestClaimResponse(status = "claimed", reward = DailyChest(40, fragment = false, freeze = false), score = 80_040))
    }

    private val profileBanner = MutableStateFlow<String?>(null)

    private fun atLevel(level: Int) = game.copy(level = game.level.copy(ladder = checkNotNull(game.level.ladder).copy(level = level)))

    private fun viewModel(prefs: InMemoryGameDevicePrefsStore = InMemoryGameDevicePrefsStore()) = GamePlayerBannerViewModel(
        profileBanner = profileBanner,
        cachedGame = cached,
        servedGame = served,
        revalidate = { revalidations += 1 },
        prefs = prefs,
        now = { clock },
        claimChest = { id -> claims += id; claimAnswer(id) },
        newRequestId = { nextIds.next() },
    )

    @Test
    fun `toucher l Offrande prete la ferme tout de suite, pose le gain servi et relit le jeu`() = runTest {
        cached.value = withChest(ChestStatus.Ready)
        val gate = CompletableDeferred<Unit>()
        claimAnswer = { gate.await(); GameWriteOutcome.Done(ChestClaimResponse("claimed", DailyChest(40, false, false), score = 80_040)) }
        val vm = viewModel()

        vm.openOffering()

        assertWithMessage("l Offrande quitte le bandeau avant la reponse").that(vm.state.value.banner?.attention?.chestReady).isFalse()
        assertThat(vm.state.value.offeringReward).isNull()
        gate.complete(Unit)
        assertThat(vm.state.value.offeringReward).isEqualTo(40)
        assertThat(claims).containsExactly("intention-1")
        assertThat(revalidations).isEqualTo(1)
    }

    @Test
    fun `deux touchers rapides n envoient qu une demande`() = runTest {
        cached.value = withChest(ChestStatus.Ready)
        val gate = CompletableDeferred<Unit>()
        claimAnswer = { gate.await(); GameWriteOutcome.Done(ChestClaimResponse("claimed", DailyChest(40, false, false), score = 80_040)) }
        val vm = viewModel()

        vm.openOffering()
        vm.openOffering()
        gate.complete(Unit)

        assertThat(claims).hasSize(1)
    }

    @Test
    fun `un refus rend l Offrande prete, sans gain, et une coupure rejoue le meme identifiant`() = runTest {
        cached.value = withChest(ChestStatus.Ready)
        claimAnswer = { GameWriteOutcome.Refused(code = "NETWORK", offline = true) }
        val vm = viewModel()

        vm.openOffering()
        assertThat(vm.state.value.banner?.attention?.chestReady).isTrue()
        assertThat(vm.state.value.offeringReward).isNull()

        vm.openOffering()
        assertThat(claims).containsExactly("intention-1", "intention-1").inOrder()
    }

    @Test
    fun `un identifiant deja pris par une autre demande se relache`() = runTest {
        cached.value = withChest(ChestStatus.Ready)
        claimAnswer = { GameWriteOutcome.Refused(code = "REQUEST_ID_CONFLICT", offline = false) }
        val vm = viewModel()

        vm.openOffering()
        vm.openOffering()

        assertThat(claims).containsExactly("intention-1", "intention-2").inOrder()
    }

    @Test
    fun `une Offrande qui n est pas prete, ou un jeu masque, n envoie rien`() = runTest {
        cached.value = withChest(ChestStatus.Locked)
        viewModel().openOffering()
        assertThat(claims).isEmpty()

        cached.value = withChest(ChestStatus.Ready)
        viewModel(InMemoryGameDevicePrefsStore(GameDevicePrefs(hidden = true))).openOffering()
        assertThat(claims).isEmpty()
    }

    @Test
    fun `le gain dit, la place revient au bandeau ordinaire`() = runTest {
        cached.value = withChest(ChestStatus.Ready)
        val vm = viewModel()
        vm.openOffering()

        vm.clearOfferingReward()

        assertThat(vm.state.value.offeringReward).isNull()
    }

    @Test
    fun `ouvrir l Offrande ne rappelle pas le bandeau`() = runTest {
        cached.value = withChest(ChestStatus.Ready)
        val vm = viewModel()
        clock += GamePlayerBannerOpening.LINGERS_MS
        vm.closeIfDue()

        vm.openOffering()

        assertThat(vm.state.value.lingering).isFalse()
    }

    @Test
    fun `le cache se peint sans reseau, et un cache vide ne peint rien`() = runTest {
        val vm = viewModel()
        assertThat(vm.state.value.banner).isNull()
        assertThat(vm.state.value.wantsToShow).isFalse()

        cached.value = game

        assertThat(vm.state.value.banner?.level).isEqualTo(142)
        assertThat(vm.state.value.wantsToShow).isTrue()
        assertThat(revalidations).isEqualTo(0)
    }

    @Test
    fun `l ouverture tient trente secondes, puis le bandeau s en va`() = runTest {
        cached.value = game
        val vm = viewModel()

        assertThat(vm.remainingMs()).isEqualTo(GamePlayerBannerOpening.LINGERS_MS)
        clock += GamePlayerBannerOpening.LINGERS_MS - 1
        vm.closeIfDue()
        assertWithMessage("une minuterie en avance ne ferme rien").that(vm.state.value.lingering).isTrue()

        clock += 1
        vm.closeIfDue()
        assertThat(vm.state.value.lingering).isFalse()
        assertThat(vm.state.value.wantsToShow).isFalse()
    }

    @Test
    fun `l Offrande qui devient prete rappelle le bandeau cinq secondes`() = runTest {
        cached.value = withChest(ChestStatus.Locked)
        val vm = viewModel()
        clock += GamePlayerBannerOpening.LINGERS_MS
        vm.closeIfDue()
        val generation = vm.state.value.generation

        served.emit(withChest(ChestStatus.Ready))

        assertThat(vm.state.value.lingering).isTrue()
        assertThat(vm.state.value.generation).isGreaterThan(generation)
        assertThat(vm.remainingMs()).isEqualTo(GameBannerRecall.DURATION_MS)
        assertThat(vm.state.value.banner?.attention?.chestReady).isTrue()
    }

    @Test
    fun `tirer la liste rappelle le bandeau une fois l ouverture passee`() = runTest {
        cached.value = game
        val vm = viewModel()
        clock += GamePlayerBannerOpening.LINGERS_MS
        vm.closeIfDue()

        vm.recall()

        assertThat(vm.state.value.wantsToShow).isTrue()
        assertThat(vm.remainingMs()).isEqualTo(GameBannerRecall.DURATION_MS)
    }

    @Test
    fun `jeu masque, ni bandeau ni rappel`() = runTest {
        cached.value = game
        val prefs = InMemoryGameDevicePrefsStore(GameDevicePrefs(hidden = true))
        val vm = viewModel(prefs)

        assertThat(vm.state.value.banner).isNull()
        assertThat(vm.state.value.wantsToShow).isFalse()
        clock += GamePlayerBannerOpening.LINGERS_MS
        vm.closeIfDue()
        vm.recall()
        assertThat(vm.state.value.lingering).isFalse()

        prefs.set(hidden = false, celebrations = null, friendsLeagueOptOut = null)
        assertWithMessage("le jeu redevenu visible relit le cache").that(vm.state.value.banner?.level).isEqualTo(142)
    }

    @Test
    fun `une vraie absence rouvre le bandeau et relit le jeu, un aller-retour bref non`() = runTest {
        cached.value = game
        val vm = viewModel()
        clock += GamePlayerBannerOpening.LINGERS_MS
        vm.closeIfDue()

        vm.appWentAway()
        clock += 10_000
        vm.appCameBack()
        assertThat(vm.state.value.lingering).isFalse()
        assertThat(revalidations).isEqualTo(0)

        vm.appWentAway()
        clock += GamePlayerBannerOpening.REAL_ABSENCE_MS
        vm.appCameBack()
        assertThat(vm.state.value.lingering).isTrue()
        assertThat(vm.remainingMs()).isEqualTo(GamePlayerBannerOpening.LINGERS_MS)
        assertThat(revalidations).isEqualTo(1)
    }

    @Test
    fun `un compte vide efface le bandeau`() = runTest {
        cached.value = game
        val vm = viewModel()

        cached.value = null

        assertThat(vm.state.value.banner).isNull()
    }

    @Test
    fun `un niveau franchi fait passer le reflet une fois, le meme niveau aucun`() = runTest {
        cached.value = atLevel(142)
        val vm = viewModel()
        val before = vm.state.value.sheen

        cached.value = atLevel(143)
        assertThat(vm.state.value.sheen).isEqualTo(before + 1)

        cached.value = atLevel(143).copy(guideSeen = listOf("welcome", "flame"))
        assertThat(vm.state.value.sheen).isEqualTo(before + 1)
    }

    @Test
    fun `la premiere lecture ne fait passer aucun reflet`() = runTest {
        val vm = viewModel()
        val before = vm.state.value.sheen

        cached.value = atLevel(143)

        assertThat(vm.state.value.sheen).isEqualTo(before)
    }

    @Test
    fun `sous Jeu masque, un niveau franchi ne fait passer aucun reflet`() = runTest {
        cached.value = atLevel(142)
        val prefs = InMemoryGameDevicePrefsStore()
        val vm = viewModel(prefs)
        val before = vm.state.value.sheen
        prefs.set(hidden = true)

        cached.value = atLevel(143)

        assertThat(vm.state.value.sheen).isEqualTo(before)
    }

    @Test
    fun `la banniere de profil du joueur passe sous le bandeau, et la retirer la retire`() = runTest {
        cached.value = game
        profileBanner.value = "/u/banniere.jpg"
        val vm = viewModel()

        assertThat(vm.state.value.backdrop).isEqualTo("/u/banniere.jpg")

        profileBanner.value = " "
        assertThat(vm.state.value.backdrop).isNull()
    }

    @Test
    fun `sous Jeu masque, la banniere de profil ne se pose pas`() = runTest {
        cached.value = game
        profileBanner.value = "/u/banniere.jpg"
        val prefs = InMemoryGameDevicePrefsStore()
        val vm = viewModel(prefs)

        prefs.set(hidden = true)

        assertThat(vm.state.value.backdrop).isNull()
    }

    private companion object {
        const val BLOCK = """
        {
          "level": {"level":100,"tier":"galaxie","score":80000,"floorScore":70000,"nextThreshold":null,"pointsToNext":0,
            "progress":1.0,"record":100,"prestige":1,"canPrestige":true,
            "ladder": {"level":142,"tier":"nebuleuse","floorScore":90000,"nextThreshold":91000,"pointsToNext":1000,
              "progress":0.25,"record":150,"cap":499,"isMax":false,"held":true,"levelMaxLifetime":160,
              "pastCycleRecords":[100],
              "step":{"level":150,"kind":"rank","target":6000,"current":5000,"met":false,"rank":"voix"},
              "steps":{"minted":3,"missionsDone":12,"flameRecord":9}},
            "sparks":5000,"sparksCycle":6000,"sparksLifetime":7000,"levelMaxLifetime":160,"sparksDebt":0},
          "glory": {"glory":70000,"rank":"polyglotte","division":2,"division5":3,
            "next":{"rank":"ambassadeur","division":3,"division5":5,"minGlory":130000},
            "gloryMissing":60000,"progress":0.1,"mythic":null},
          "treasury": {"held":12,"tier":"escarcelle","next":{"key":"coffret","minHeld":50,"missing":38},"access":[]},
          "mint": {"number":13,"price":1588,"edition":"silver","canMint":false,"missingPoints":300,"levelBefore":100,
            "levelAfter":100,"levelsLost":0,"gloryGained":0,"basePrice":1587,"costFactor":1.0,"costLevel":100},
          "missions": {"dayKey":"2026-10-20","prismDay":false,"unlocked":true,"items":[],"rerollAvailable":true},
          "chest": {"status":"locked",
            "odds":{"minPoints":500,"maxPoints":10000,"fragment":0.1666,"freeze":0.05,"minGlory":50,"maxGlory":1000,
              "bonusWhole":0.05,"bonusFifth":0.1666},
            "reward":null,"today":{"points":1721,"glory":172,"bonusWhole":1221,"bonusFifth":244}},
          "flame": {"days":8,"form":"flamme","bonusPercent":5,"freezes":1,"maxFreezes":2,"freezePrice":1,"relightPrice":3,
            "status":"lit","canRelight":false},
          "boosts": {"tailwind":1.25,"prismHour":{"startMinute":600,"endMinute":660,"multiplier":2.0}},
          "guideSeen": ["welcome"]
        }
        """
    }
}
