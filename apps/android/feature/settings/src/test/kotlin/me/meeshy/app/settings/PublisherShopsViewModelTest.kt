package me.meeshy.app.settings

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.Json
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.appearance.AppearancePackDomain
import me.meeshy.sdk.model.pack.PackDomain
import me.meeshy.sdk.model.packs.PackInstallationUpdatedEvent
import me.meeshy.sdk.model.packs.PackPurchaseRefusal
import me.meeshy.sdk.model.packs.PackShelfPhase
import me.meeshy.sdk.model.packs.PublisherShop
import me.meeshy.sdk.model.packs.PublisherShopsResponse
import me.meeshy.sdk.packs.PackShopRepository
import me.meeshy.sdk.packs.PublisherInstallOutcome
import me.meeshy.sdk.packs.PublisherShopsRepository
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PublisherShopsViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() { Dispatchers.resetMain() }

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private val shops = json.decodeFromString(
        PublisherShopsResponse.serializer(),
        """{"publisher":{"slug":"meeshy","name":"Meeshy","verified":true,"official":true},"shops":[
          {"shop":"stickers","packs":[{"domain":"sticker","slug":"amour","installed":false,"examples":[{"key":"c","image":"/api/v1/pack-assets/0123456789abcdef.webp"}]},
                                     {"domain":"sticker","slug":"socle","installed":true,"removable":false,"examples":[]}]},
          {"shop":"decorations","packs":[{"domain":"avatar-ring","slug":"contours","installed":true,"examples":[{"key":"or","image":null}]}]}
        ]}""",
    )

    private val installations = MutableSharedFlow<PackInstallationUpdatedEvent>()

    private fun repository(served: PublisherShopsResponse? = shops): PublisherShopsRepository = mockk(relaxed = true) {
        every { shops("meeshy", any()) } returns flowOf(served?.let { CacheResult.Fresh(it, 0L) } ?: CacheResult.Empty)
        coEvery { page("meeshy") } returns null
    }

    private fun showcase(): PackShopRepository = mockk(relaxed = true) { every { installations } returns this@PublisherShopsViewModelTest.installations }

    private fun session(): SessionRepository = mockk(relaxed = true) {
        every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "ana"))
    }

    private val resolved = mutableListOf<String>()
    private val resolver = ShopItemResolver { domain, slug, _ ->
        resolved += "${domain.wire}.$slug"
        ShopPackContents.Ready(listOf(ShopItem(domain, slug, "or", "Or", art = null)), embedded = true, bytes = 0)
    }

    private fun viewModel(repository: PublisherShopsRepository, shop: String? = null) = PublisherShopsViewModel(
        repository, resolver, showcase(), session(),
        SavedStateHandle(mapOfNotNull("slug" to "meeshy", shop?.let { "shop" to it })),
    )

    private fun mapOfNotNull(vararg pairs: Pair<String, String>?) = pairs.filterNotNull().toMap()

    @Test fun `the creator page offers only the shops that have creations`() = runTest(dispatcher) {
        val vm = viewModel(repository())
        advanceUntilIdle()

        assertThat(vm.state.value.offered).containsExactly(PublisherShop.STICKERS, PublisherShop.DECORATIONS).inOrder()
        assertThat(vm.state.value.publisher.official).isTrue()
        assertThat(vm.state.value.phase).isEqualTo(PackShelfPhase.CONTENT)
    }

    @Test fun `cold, the page paints ghost rows, never an empty shop`() = runTest(dispatcher) {
        val vm = viewModel(repository(served = null))
        advanceUntilIdle()

        assertThat(vm.state.value.phase).isEqualTo(PackShelfPhase.SKELETON)
        assertThat(vm.state.value.offered).isEmpty()
    }

    @Test fun `an opened shop lists its packs`() = runTest(dispatcher) {
        val vm = viewModel(repository(), shop = "stickers")
        advanceUntilIdle()

        assertThat(vm.state.value.packs?.map { it.slug }).containsExactly("amour", "socle").inOrder()
    }

    @Test fun `download is shown at once, then the server answer stays`() = runTest(dispatcher) {
        val answer = CompletableDeferred<PublisherInstallOutcome>()
        val repository = repository()
        coEvery { repository.setInstalled("meeshy", PackDomain.STICKER, "amour", true) } coAnswers { answer.await() }
        val vm = viewModel(repository, shop = "stickers")
        advanceUntilIdle()

        vm.toggle(vm.state.value.packs!!.first())
        advanceUntilIdle()
        assertThat(vm.state.value.packs!!.first().installed).isTrue()
        assertThat(vm.state.value.pending).containsExactly("sticker.amour")

        answer.complete(PublisherInstallOutcome.Done(installed = true))
        advanceUntilIdle()
        assertThat(vm.state.value.packs!!.first().installed).isTrue()
        assertThat(vm.state.value.pending).isEmpty()
    }

    @Test fun `a refused download goes back and says so`() = runTest(dispatcher) {
        val repository = repository()
        coEvery { repository.setInstalled("meeshy", PackDomain.STICKER, "amour", true) } returns
            PublisherInstallOutcome.Refused(PackPurchaseRefusal.of(503, null))
        val vm = viewModel(repository, shop = "stickers")
        advanceUntilIdle()

        vm.toggle(vm.state.value.packs!!.first())
        advanceUntilIdle()

        assertThat(vm.state.value.packs!!.first().installed).isFalse()
        assertThat(vm.state.value.failed).isTrue()
    }

    @Test fun `a pack that stays is never deleted`() = runTest(dispatcher) {
        val repository = repository()
        val vm = viewModel(repository, shop = "stickers")
        advanceUntilIdle()

        vm.toggle(vm.state.value.packs!!.last())
        advanceUntilIdle()

        coVerify(exactly = 0) { repository.setInstalled(any(), any(), "socle", any()) }
    }

    @Test fun `a decoration example without image is drawn by its key, its pack read once`() = runTest(dispatcher) {
        val vm = viewModel(repository())
        advanceUntilIdle()

        val pack = vm.state.value.shops!!.packs(PublisherShop.DECORATIONS).single()
        assertThat(vm.state.value.drawnItem(pack, "or")?.domain).isEqualTo(AppearancePackDomain.AVATAR_RING)
        assertThat(resolved).containsExactly("avatar-ring.contours")
    }
}
