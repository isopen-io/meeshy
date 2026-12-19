package me.meeshy.sdk.model.packs

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.pack.PackDomain
import org.junit.Test

class PublisherShopsTest {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }

    private fun decode(body: String): PublisherShopsResponse = json.decodeFromString(PublisherShopsResponse.serializer(), body)

    private fun examples(prefix: String, count: Int, ext: String? = "webp") = (1..count).joinToString(",") { i ->
        val image = ext?.let { "\"/api/v1/pack-assets/$prefix$i.$it\"" } ?: "null"
        """{"key":"$prefix$i","image":$image}"""
    }

    private val meeshy = """{"slug":"meeshy","name":"Meeshy","verified":true,"official":true}"""

    private fun served(vararg sections: String) = decode("""{"publisher":$meeshy,"shops":[${sections.joinToString(",")}]}""")

    private fun pack(
        domain: String,
        slug: String,
        installed: Boolean = false,
        removable: Boolean = true,
        examples: String = examples(slug, 3),
        extra: String = "",
    ) = """{"domain":"$domain","slug":"$slug","name":"${slug.uppercase()}","installed":$installed,"removable":$removable,"examples":[$examples]$extra}"""

    @Test
    fun `a shop is offered only when it has packs, in the canonical order`() {
        val shops = served(
            """{"shop":"achievements","packs":[${pack("glory-frame", "gloire")}]}""",
            """{"shop":"stickers","packs":[${pack("sticker", "amour")}]}""",
            """{"shop":"decorations","packs":[]}""",
        )

        assertThat(shops.offered).containsExactly(PublisherShop.STICKERS, PublisherShop.ACHIEVEMENTS).inOrder()
        assertThat(shops.packs(PublisherShop.DECORATIONS)).isEmpty()
    }

    @Test
    fun `an unknown shop and an illegible pack fall alone, never the whole answer`() {
        val shops = served(
            """{"shop":"lenses","packs":[${pack("lens", "loupe")}]}""",
            """{"shop":"stickers","packs":[{"slug":"sans-domaine"},${pack("sticker", "amour")}]}""",
        )

        assertThat(shops.offered).containsExactly(PublisherShop.STICKERS)
        assertThat(shops.packs(PublisherShop.STICKERS).map { it.slug }).containsExactly("amour")
    }

    @Test
    fun `a pack keeps at most seven examples, and a film is told apart from a still`() {
        val shops = served(
            """{"shop":"stickers","packs":[${pack("sticker", "mee", examples = examples("m", 9, "lottie"))},${pack("sticker", "amour")}]}""",
        )

        val mee = shops.packs(PublisherShop.STICKERS).first()
        assertThat(mee.examples).hasSize(PublisherShopExampleLimits.MAX)
        assertThat(mee.examples.all { it.isFilm }).isTrue()
        assertThat(shops.packs(PublisherShop.STICKERS)[1].examples.none { it.isFilm }).isTrue()
    }

    @Test
    fun `a banner example has no image and is drawn by its key, even beside a contract this client cannot read`() {
        val contract = ""","contract":{"src":"pas-une-empreinte.json","bytes":420,"sha256":"zz"}"""
        val shops = served("""{"shop":"decorations","packs":[${pack("banner", "aurores", examples = examples("b", 3, ext = null), extra = contract)}]}""")

        val banner = shops.packs(PublisherShop.DECORATIONS).single()
        assertThat(banner.examples.map { it.imagePath }).containsExactly(null, null, null)
        assertThat(banner.packDomain).isEqualTo(PackDomain.BANNER)
    }

    @Test
    fun `the gesture is Download before the pack is here and Delete after, never Delete on a pack that stays`() {
        val shops = served(
            """{"shop":"stickers","packs":[${pack("sticker", "neuf")},${pack("sticker", "pris", installed = true)},${pack("sticker", "socle", installed = true, removable = false)}]}""",
        )

        val (neuf, pris, socle) = shops.packs(PublisherShop.STICKERS)
        assertThat(neuf.action).isEqualTo(PackRowAction.Install)
        assertThat(pris.action).isEqualTo(PackRowAction.Remove)
        assertThat(socle.action).isEqualTo(PackRowAction.None)
    }

    @Test
    fun `a paid pack not yet mine offers its price, never a download the server would refuse`() {
        val shops = served("""{"shop":"decorations","packs":[${pack("avatar-ring", "or", extra = ""","price":90,"owned":false""")}]}""")

        assertThat(shops.packs(PublisherShop.DECORATIONS).single().action).isEqualTo(PackRowAction.Buy(90))
    }

    @Test
    fun `an install in flight is painted over the served answer, which a settled answer replaces`() {
        val shops = served("""{"shop":"stickers","packs":[${pack("sticker", "amour", extra = ""","installCount":2""")}]}""")

        val painted = shops.showingInstalls(mapOf("sticker.amour" to true)).packs(PublisherShop.STICKERS).single()
        assertThat(painted.installed).isTrue()
        assertThat(painted.installCount).isEqualTo(3)
        assertThat(shops.packs(PublisherShop.STICKERS).single().installed).isFalse()

        val settled = shops.installSettled("sticker", "amour", installed = true).packs(PublisherShop.STICKERS).single()
        assertThat(settled.installed).isTrue()
    }

    @Test
    fun `the creator sample shows banner, avatar, achievement and sticker families, each from its own packs`() {
        val shops = served(
            """{"shop":"stickers","packs":[${pack("sticker", "amour", examples = examples("s", 5))}]}""",
            """{"shop":"decorations","packs":[${pack("banner", "aurores", examples = examples("b", 3, null))},${pack("banner-frame", "cadres", examples = examples("f", 3, null))},${pack("avatar-ring", "anneaux", examples = examples("r", 2, null))}]}""",
            """{"shop":"achievements","packs":[${pack("glory-frame", "gloire", examples = examples("g", 4))}]}""",
        )

        val sample = shops.sample(perFamily = 4)

        assertThat(sample.map { it.kind }).containsExactly(
            PublisherSampleKind.BANNER, PublisherSampleKind.AVATAR, PublisherSampleKind.ACHIEVEMENT, PublisherSampleKind.STICKER,
        ).inOrder()
        assertThat(sample[0].picks.map { it.example.key }).containsExactly("b1", "b2", "b3", "f1").inOrder()
        assertThat(sample[1].picks.map { it.pack.slug }.distinct()).containsExactly("anneaux")
        assertThat(sample.last().picks).hasSize(4)
    }

    @Test
    fun `a family the creator does not make is absent from the sample`() {
        val shops = served("""{"shop":"stickers","packs":[${pack("sticker", "amour")}]}""")

        assertThat(shops.sample().map { it.kind }).containsExactly(PublisherSampleKind.STICKER)
    }

    @Test
    fun `an old server is read through the single showcase, filtered by the publisher`() {
        val showcase = json.decodeFromString(
            PackShopResponse.serializer(),
            """{"domains":[
              {"domain":"banner","packs":[{"slug":"aurores","publisher":$meeshy},{"slug":"tiers","publisher":{"slug":"atelier","name":"Atelier"}}]},
              {"domain":"wallpaper","packs":[{"slug":"fonds","publisher":$meeshy}]},
              {"domain":"avatar-ring","packs":[{"slug":"anneaux","installed":true,"publisher":$meeshy}]}
            ],"balance":10}""",
        )

        val shops = PublisherShopsResponse.fromShop("meeshy", showcase)!!

        assertThat(shops.publisher.official).isTrue()
        assertThat(shops.offered).containsExactly(PublisherShop.DECORATIONS)
        assertThat(shops.packs(PublisherShop.DECORATIONS).map { it.slug }).containsExactly("aurores", "anneaux").inOrder()
        assertThat(PublisherShopsResponse.fromShop("inconnu", showcase)).isNull()
    }

    @Test
    fun `an illegible publisher never drops the pack that carries it`() {
        val pack = json.decodeFromString(ShopPack.serializer(), """{"slug":"aurores","publisher":{"name":42}}""")

        assertThat(pack.slug).isEqualTo("aurores")
        assertThat(pack.publisherRef).isNull()
    }

    @Test
    fun `the showcase lists its creators, the official one first`() {
        val showcase = json.decodeFromString(
            PackShopResponse.serializer(),
            """{"domains":[{"domain":"banner","packs":[{"slug":"t","publisher":{"slug":"atelier","name":"Atelier"}},{"slug":"a","publisher":$meeshy},{"slug":"b","publisher":$meeshy},{"slug":"sans"}]}]}""",
        )

        assertThat(showcase.publishers().map { it.slug }).containsExactly("meeshy", "atelier").inOrder()
    }

    @Test
    fun `a publisher page opens only an https website`() {
        val page = { site: String? -> PackPublisherPage(PackPublisherRef("a", "A"), website = site) }

        assertThat(page("https://atelier.example").safeWebsite).isEqualTo("https://atelier.example")
        assertThat(page("http://atelier.example").safeWebsite).isNull()
        assertThat(page("javascript:alert(1)").safeWebsite).isNull()
        assertThat(page(null).safeWebsite).isNull()
    }
}
