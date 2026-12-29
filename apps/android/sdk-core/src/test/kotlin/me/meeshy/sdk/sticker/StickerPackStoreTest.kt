package me.meeshy.sdk.sticker

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.sticker.StickerPackItemSummary
import me.meeshy.sdk.model.sticker.StickerPackList
import me.meeshy.sdk.model.sticker.StickerPackSummary
import me.meeshy.sdk.net.api.StickerPackApi
import org.junit.Test

class StickerPackStoreTest {
    private class FakeApi(
        var installed: List<StickerPackSummary> = emptyList(),
        var failMutations: Boolean = false,
        var failList: Boolean = false,
        var shop: List<StickerPackSummary> = emptyList(),
        var aliases: JsonElement? = null,
        var details: Map<String, StickerPackSummary> = emptyMap(),
    ) : StickerPackApi {
        val reads = mutableListOf<String>()

        override suspend fun detail(slug: String): ApiResponse<StickerPackSummary> {
            reads += "detail/$slug"
            return details[slug]?.let { ApiResponse(success = true, data = it) } ?: ApiResponse(success = false, error = "gone")
        }

        override suspend fun aliases(): ApiResponse<JsonElement> =
            aliases?.let { ApiResponse(success = true, data = it) } ?: throw java.io.IOException("offline")

        override suspend fun catalogue(): ApiResponse<StickerPackList> {
            reads += "catalogue"
            return if (failList) throw java.io.IOException("offline") else ApiResponse(success = true, data = StickerPackList(shop))
        }

        override suspend fun installed(): ApiResponse<StickerPackList> {
            reads += "installed"
            return if (failList) throw java.io.IOException("offline") else ApiResponse(success = true, data = StickerPackList(installed))
        }

        override suspend fun install(slug: String): ApiResponse<StickerPackSummary> =
            if (failMutations) ApiResponse(success = false, error = "no") else {
                installed = installed + StickerPackSummary(slug = slug, installed = true)
                ApiResponse(success = true, data = StickerPackSummary(slug = slug, installed = true))
            }

        override suspend fun uninstall(slug: String): ApiResponse<StickerPackSummary> =
            if (failMutations) ApiResponse(success = false, error = "no") else {
                installed = installed.filter { it.slug != slug }
                ApiResponse(success = true, data = StickerPackSummary(slug = slug))
            }
    }

    private fun pack(slug: String) = StickerPackSummary(slug = slug, installed = true)

    @Test
    fun `refresh publie les packs et l'ensemble installe`() = runTest {
        val store = StickerPackStore(FakeApi(installed = listOf(pack("fruits"))))
        assertThat(store.packs.value).isNull()
        store.refresh()
        assertThat(store.packs.value!!.map { it.slug }).containsExactly("fruits")
        assertThat(store.state.value.isInstalled("fruits")).isTrue()
    }

    @Test
    fun `une panne reseau n'efface jamais la liste connue`() = runTest {
        val api = FakeApi(installed = listOf(pack("fruits")))
        val store = StickerPackStore(api)
        store.refresh()
        api.failList = true
        store.refresh()
        assertThat(store.packs.value!!.map { it.slug }).containsExactly("fruits")
    }

    @Test
    fun `installer reussit, le pack reste installe et plus rien n'est en attente`() = runTest {
        val store = StickerPackStore(FakeApi())
        assertThat(store.setInstalled("fruits", install = true)).isTrue()
        assertThat(store.state.value.isInstalled("fruits")).isTrue()
        assertThat(store.state.value.isPending("fruits")).isFalse()
    }

    @Test
    fun `un refus du serveur restaure l'etat et signale le pack`() = runTest {
        val store = StickerPackStore(FakeApi(installed = listOf(pack("fruits")), failMutations = true))
        store.refresh()
        assertThat(store.setInstalled("fruits", install = false)).isFalse()
        assertThat(store.state.value.isInstalled("fruits")).isTrue()
        assertThat(store.state.value.failedSlug).isEqualTo("fruits")
    }

    @Test
    fun `retirer un pack le retire de la liste apres confirmation`() = runTest {
        val store = StickerPackStore(FakeApi(installed = listOf(pack("fruits"), pack("sport"))))
        store.refresh()
        assertThat(store.setInstalled("fruits", install = false)).isTrue()
        assertThat(store.packs.value!!.map { it.slug }).containsExactly("sport")
    }

    @Test
    fun `retirer un pack ne relit aucune liste`() = runTest {
        val api = FakeApi(installed = listOf(pack("fruits"), pack("sport")))
        val store = StickerPackStore(api)
        store.refresh()
        api.reads.clear()

        store.setInstalled("fruits", install = false)

        assertThat(api.reads).isEmpty()
        assertThat(store.packs.value!!.map { it.slug }).containsExactly("sport")
    }

    @Test
    fun `installer un pack lit ses stickers seuls, jamais toute l'etagere`() = runTest {
        val item = StickerPackItemSummary(key = "pomme", fileUrl = "/f/pomme.webp")
        val api = FakeApi(installed = listOf(pack("sport")), details = mapOf("fruits" to StickerPackSummary(slug = "fruits", items = listOf(item))))
        val store = StickerPackStore(api)
        store.refresh()
        api.reads.clear()

        store.setInstalled("fruits", install = true)

        assertThat(api.reads).containsExactly("detail/fruits")
        assertThat(store.packs.value!!.map { it.slug }).containsExactly("sport", "fruits").inOrder()
        assertThat(store.packs.value!!.last().items).containsExactly(item)
        assertThat(store.packs.value!!.last().installed).isTrue()
    }

    @Test
    fun `une fiche qui ne vient pas fait relire l'etagere entiere`() = runTest {
        val api = FakeApi(installed = listOf(pack("sport")))
        val store = StickerPackStore(api)
        store.refresh()
        api.reads.clear()

        store.setInstalled("fruits", install = true)

        assertThat(api.reads).containsExactly("detail/fruits", "installed").inOrder()
        assertThat(store.packs.value!!.map { it.slug }).containsExactly("sport", "fruits")
    }

    @Test
    fun `la boutique publie le catalogue et une panne garde le dernier connu`() = runTest {
        val api = FakeApi(shop = listOf(StickerPackSummary(slug = "fruits", name = "Fruits", author = "Ada")))
        val store = StickerPackStore(api)
        assertThat(store.catalogue.value).isNull()
        store.loadCatalogue()
        assertThat(store.catalogue.value!!.map { it.slug }).containsExactly("fruits")
        api.failList = true
        store.loadCatalogue()
        assertThat(store.catalogue.value!!.single().author).isEqualTo("Ada")
    }

    private val table = Json.parseToJsonElement(
        """{"version":1,"publisher":"meeshy","packs":{"meeshy-fait-main":{"dir":"fait-main","successors":["humour"]}},
           "items":{"fait-main.combo-fiche-0":"humour/combo-fiche-0","mee.mee-coucou":"mee-emotions/coucou"}}""",
    )

    @Test
    fun `un ancien id se résout par la table d'alias servie (#23999)`() = runTest {
        val store = StickerPackStore(FakeApi(aliases = table))
        assertThat(store.resolve("mee.mee-coucou")).isNull()

        store.loadAliases()

        assertThat(store.resolve("mee.mee-coucou")).isEqualTo("mee-emotions" to "coucou")
        assertThat(store.resolve("meeshy-fait-main/combo-fiche-0")).isEqualTo("humour" to "combo-fiche-0")
        assertThat(store.successorsOf("meeshy-fait-main")).containsExactly("humour")
    }

    @Test
    fun `sans réseau la table gardée reste, et sans table un pack n'a que lui-même pour successeur`() = runTest {
        val api = FakeApi(aliases = table)
        val store = StickerPackStore(api)
        assertThat(store.successorsOf("meeshy-fait-main")).containsExactly("meeshy-fait-main")
        store.loadAliases()
        api.aliases = null
        store.loadAliases()
        assertThat(store.resolve("fait-main.combo-fiche-0")).isEqualTo("humour" to "combo-fiche-0")
    }
}
