package me.meeshy.sdk.model.sticker

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import org.junit.Test

class StickerFlatShelfTest {
    private fun pack(slug: String, vararg items: StickerPackItemSummary) =
        StickerPackSummary(slug = slug, name = slug.replaceFirstChar(Char::uppercase), installed = true, items = items.toList())

    private val pomme = StickerPackItemSummary(key = "pomme", title = "Pomme dorée", emoji = "🍎", kind = "static")
    private val everything = StickerFlatShelf.assembled(true, true, null, true)

    private fun chips(favorites: Boolean = false, recents: Boolean = false, kinds: Set<StickerKind> = emptySet(), smileys: Boolean = false) =
        StickerFlatChip.offered(favorites, recents, kinds, smileys)

    @Test
    fun `tout sticker a un type, Mee et Meo ensemble compris`() {
        assertThat(MeeStickerCatalog.all.map { it.stickerKind }.toSet()).containsExactly(StickerKind.NORMAL)
        assertThat(MeeInstantCatalog.all.map { it.stickerKind }.toSet()).containsExactly(StickerKind.INSTANT)
        assertThat(pomme.stickerKind).isEqualTo(StickerKind.NORMAL)
        assertThat(pomme.copy(kind = "instant").stickerKind).isEqualTo(StickerKind.INSTANT)
        assertThat(pomme.copy(kind = "plus-tard").stickerKind).isEqualTo(StickerKind.NORMAL)
    }

    @Test
    fun `une puce sans contenu n'existe pas, et l'ordre est celui d'iOS`() {
        assertThat(chips()).isEmpty()
        assertThat(chips(favorites = true, recents = true, kinds = StickerKind.entries.toSet(), smileys = true)).containsExactly(
            StickerFlatChip.FAVORITES, StickerFlatChip.RECENTS, StickerFlatChip.NORMAL, StickerFlatChip.INSTANT, StickerFlatChip.DUO, StickerFlatChip.SMILEYS,
        ).inOrder()
        assertThat(chips(kinds = everything.kinds)).containsExactly(StickerFlatChip.NORMAL, StickerFlatChip.INSTANT).inOrder()
    }

    @Test
    fun `la puce GIF suit les stickers et précède les smileys, et n'ouvre jamais la vue`() {
        val offered = StickerFlatChip.offered(false, false, StickerKind.entries.toSet(), smileys = true, gif = true)
        assertThat(offered.takeLast(3)).containsExactly(StickerFlatChip.DUO, StickerFlatChip.GIF, StickerFlatChip.SMILEYS).inOrder()
        assertThat(StickerFlatChip.opening(offered)).isEqualTo(StickerFlatChip.NORMAL)
    }

    @Test
    fun `Lien, Mention et Publication n'existent que pour une scène, avant les smileys`() {
        val scene = StickerFlatChip.offered(false, false, setOf(StickerKind.NORMAL), smileys = true, scene = true)
        assertThat(scene).containsExactly(
            StickerFlatChip.NORMAL, StickerFlatChip.LINK, StickerFlatChip.MENTION, StickerFlatChip.PUBLICATION, StickerFlatChip.SMILEYS,
        ).inOrder()
        val message = StickerFlatChip.offered(false, false, setOf(StickerKind.NORMAL), smileys = true)
        assertThat(message).containsExactly(StickerFlatChip.NORMAL, StickerFlatChip.SMILEYS).inOrder()
    }

    @Test
    fun `la vue s'ouvre sur les récents, sinon sur les normaux, sinon sur ce qui est servi`() {
        assertThat(StickerFlatChip.opening(chips(true, true, setOf(StickerKind.NORMAL)))).isEqualTo(StickerFlatChip.RECENTS)
        assertThat(StickerFlatChip.opening(chips(true, false, setOf(StickerKind.NORMAL)))).isEqualTo(StickerFlatChip.NORMAL)
        assertThat(StickerFlatChip.opening(chips(smileys = true))).isEqualTo(StickerFlatChip.SMILEYS)
        assertThat(StickerFlatChip.opening(emptyList())).isNull()
    }

    @Test
    fun `une puce qui quitte l'offre s'oublie, une puce pas encore servie reste retenue`() {
        val with = chips(favorites = true, recents = true)
        val without = chips(recents = true)
        assertThat(StickerFlatChip.kept(StickerFlatChip.FAVORITES, with, without)).isNull()
        assertThat(StickerFlatChip.kept(StickerFlatChip.INSTANT, without, with)).isEqualTo(StickerFlatChip.INSTANT)
        assertThat(StickerFlatChip.resolved(StickerFlatChip.INSTANT, with)).isEqualTo(StickerFlatChip.RECENTS)
        assertThat(StickerFlatChip.resolved(StickerFlatChip.FAVORITES, with)).isEqualTo(StickerFlatChip.FAVORITES)
    }

    @Test
    fun `rien ne se perd, chaque film et chaque Instant est rangé sous une puce, une fois`() {
        val reached = StickerFlatChip.entries.filter { it.kind != null }.flatMap(everything::shown).map { it.key }
        assertThat(reached).containsNoDuplicates()
        assertThat(reached).hasSize(MeeStickerCatalog.all.size + MeeInstantCatalog.all.size)
        assertThat(everything.sections(null).flatMap { it.items }.map { it.sticker.id }).containsExactlyElementsIn(MeeStickerCatalog.all.map { it.id })
    }

    @Test
    fun `une catégorie restreint aux stickers de son intention`() {
        val love = everything.sections(MeeIntent.AMOUR)
        assertThat(love.map { it.intent }).containsExactly(MeeIntent.AMOUR)
        assertThat(love.single().items.map { it.sticker.intent }.toSet()).containsExactly(MeeIntent.AMOUR)
        assertThat(everything.intents).isInOrder(compareBy<MeeIntent> { MeeStickerCatalog.intentOrder.indexOf(it) })
    }

    @Test
    fun `un pack intégré retiré emporte sa distribution, un pack de tiers montre ce qui se pose`() {
        val shelf = StickerFlatShelf.assembled(true, false, listOf(pack("meo"), pack("fruits", pomme, pomme.copy(key = "x", kind = "instant")), pack("vide")), true)
        assertThat(shelf.items.filterIsInstance<StickerShelfItem.Mee>().map { it.sticker.character }.toSet()).containsExactly(MeeCharacter.MEO)
        assertThat(shelf.packs.map { it.slug }).containsExactly("fruits")
        assertThat(shelf.packItems("fruits").map { it.item.key }).containsExactly("pomme")
        assertThat(shelf.kinds).containsExactly(StickerKind.NORMAL)
    }

    @Test
    fun `un hôte qui ne pose ni Mee ni Instant ni pack n'a rien à ranger`() {
        assertThat(StickerFlatShelf.assembled(false, false, listOf(pack("fruits", pomme)), false).items).isEmpty()
    }

    @Test
    fun `la recherche répond au nom sans accent, au pack et au sens`() {
        val item = StickerShelfItem.Pack(pack("fruits", pomme), pomme)
        assertThat(item.answers(ComposerPanelQuery("DOREE"), emptySet())).isTrue()
        assertThat(item.answers(ComposerPanelQuery("fruits"), emptySet())).isTrue()
        assertThat(item.answers(ComposerPanelQuery("zzz"), setOf("🍎"))).isTrue()
        assertThat(item.answers(ComposerPanelQuery("zzz"), emptySet())).isFalse()
    }

    @Test
    fun `un Instant reçoit le lieu et la météo saisis, un champ vide laisse la valeur du dessin`() {
        assertThat(MeeInstantCatalog.typedSlots("Salut", "14:07", place = " Paris ", weather = " "))
            .containsExactly(MeeSlot.MESSAGE, "Salut", MeeSlot.TIME, "14:07", MeeSlot.PLACE, "Paris")
    }
}
