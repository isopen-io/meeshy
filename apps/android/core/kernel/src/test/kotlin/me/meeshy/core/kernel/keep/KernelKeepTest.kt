package me.meeshy.core.kernel.keep

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.screen.KernelServed
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.sdk.model.KeepProvenance
import org.junit.Test

/** « Ajouter au Kernel » (#24445, G6 et décision 17) : la catégorie se déduit, rien n'est demandé, rien n'est avalé. */
class KernelKeepTest {

    private val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0x00)
    private val pdf = "%PDF-1.7".encodeToByteArray()
    private val words = mapOf(
        KernelCategory.IMAGE to "Image", KernelCategory.VIDEO to "Vidéo",
        KernelCategory.AUDIO to "Son", KernelCategory.DOCUMENT to "Document",
    )

    private fun request(
        url: String = "https://gate.meeshy.me/api/v1/attachments/file/abc",
        name: String? = null,
        mimeType: String? = null,
        source: KernelKeepSource = KernelKeepSource.CONVERSATION,
    ) = KernelKeepRequest(url = url, source = source, name = name, mimeType = mimeType)

    private fun incoming(bytes: ByteArray, request: KernelKeepRequest) =
        KernelKeepIncoming.of(bytes, request, stamp = "2026-12-18 10.00.00", untitled = { words.getValue(it) })

    /** Un média lu par blocs, qui compte ce qu'on lui relit : la garde n'en lit que la tête pour dire son type. */
    private class CountingSource(private val bytes: ByteArray) : KernelPlainSource {
        var readBytes = 0
        override val size: Long = bytes.size.toLong()

        override fun read(offset: Long, length: Int): ByteArray {
            readBytes += length
            return bytes.copyOfRange(offset.toInt(), offset.toInt() + length)
        }
    }

    @Test
    fun `a media read by blocks is kept as it is, only its head re-read to tell its type`() {
        val body = pdf + ByteArray(4_096)
        val source = CountingSource(body)

        val kept = KernelKeepIncoming.of(source, request(), stamp = "2026-12-18 10.00.00", untitled = { words.getValue(it) })

        assertThat(kept.mimeType).isEqualTo("application/pdf")
        assertThat(kept.source).isSameInstanceAs(source)
        assertThat(source.readBytes).isEqualTo(KernelMimeSniffer.HEAD)
    }

    @Test
    fun `une piece se reconnait a sa piece jointe, sinon a son adresse sans requete, sinon a rien`() {
        val signed = request(url = "https://cdn.meeshy.me/a.jpg?sig=1#t=2")
        assertThat(signed.piece).isEqualTo("https://cdn.meeshy.me/a.jpg")
        assertThat(KernelKeepRequest(signed.url, signed.source, piece = "a1").piece).isEqualTo("a1")
        assertThat(request(url = "").piece).isNull()
        assertThat(incoming(jpeg, signed).piece).isEqualTo(signed.piece)
    }

    @Test
    fun `deux medias sans identite ne se confondent jamais`() {
        val (one, other) = List(2) { incoming(jpeg, request(url = "")) }

        assertThat(one.isSamePieceAs(other)).isFalse()
        assertThat(one.isSamePieceAs(one)).isTrue()
        assertThat(incoming(jpeg, request()).isSamePieceAs(incoming(jpeg, request()))).isTrue()
    }

    @Test
    fun `the category is deduced from the declared type, never asked`() {
        assertThat(incoming(jpeg, request(mimeType = "image/jpeg")).category).isEqualTo(KernelCategory.IMAGE)
        assertThat(incoming(jpeg, request(mimeType = "video/mp4")).category).isEqualTo(KernelCategory.VIDEO)
        assertThat(incoming(jpeg, request(mimeType = "audio/ogg")).category).isEqualTo(KernelCategory.AUDIO)
        assertThat(incoming(jpeg, request(mimeType = "application/pdf")).category).isEqualTo(KernelCategory.DOCUMENT)
    }

    @Test
    fun `without a declared type, the name then the address then the bytes tell it`() {
        assertThat(incoming(pdf, request(name = "contrat.pdf")).mimeType).isEqualTo("application/pdf")
        assertThat(incoming(jpeg, request(url = "https://x/y/photo.png?sig=1")).mimeType).isEqualTo("image/png")
        assertThat(incoming(jpeg, request()).mimeType).isEqualTo("image/jpeg")
        assertThat(incoming(pdf, request(mimeType = "application/octet-stream")).mimeType).isEqualTo("application/pdf")
    }

    @Test
    fun `bytes nobody can name stay opaque, filed as a document`() {
        val kept = incoming(byteArrayOf(1, 2, 3), request())

        assertThat(kept.mimeType).isEqualTo("application/octet-stream")
        assertThat(kept.category).isEqualTo(KernelCategory.DOCUMENT)
    }

    @Test
    fun `a media whose bytes say nothing takes the type of its announced kind, never an opaque one`() {
        val silent = byteArrayOf(1, 2, 3)

        assertThat(incoming(silent, request(mimeType = "image/*")).mimeType).isEqualTo("image/jpeg")
        assertThat(incoming(silent, request(mimeType = "video/*")).category).isEqualTo(KernelCategory.VIDEO)
        assertThat(incoming(silent, request(mimeType = "audio/*")).mimeType).isEqualTo("audio/mp4")
        assertThat(incoming(silent, request(mimeType = "*/*")).mimeType).isEqualTo("application/octet-stream")
    }

    @Test
    fun `only an address on the network is fetched, never a file of the device`() {
        assertThat(KernelKeepAddress.isFetchable("https://gate.meeshy.me/a.jpg")).isTrue()
        assertThat(KernelKeepAddress.isFetchable("HTTP://localhost:3000/a.jpg")).isTrue()
        listOf("file:///data/data/me.meeshy.app/secret", "content://media/1", "https://", "/relative/a.jpg", "")
            .forEach { assertThat(KernelKeepAddress.isFetchable(it)).isFalse() }
    }

    @Test
    fun `an opened piece is read from the private provider of the app only`() {
        assertThat(KernelKeepAddress.isOpenedPiece("content://me.meeshy.app.e2ee-pieces/ab12")).isTrue()
        listOf("content://media/external/1", "content://com.other/.e2ee-pieces", "https://x.e2ee-pieces/ab12", "file:///x.e2ee-pieces", "")
            .forEach { assertThat(KernelKeepAddress.isOpenedPiece(it)).isFalse() }
    }

    @Test
    fun `an unnamed media takes the word of its kind and the instant, a named one keeps its name`() {
        assertThat(incoming(jpeg, request(mimeType = "image/jpeg")).name).isEqualTo("Image 2026-12-18 10.00.00.jpg")
        assertThat(incoming(pdf, request(name = "  contrat.pdf ")).name).isEqualTo("contrat.pdf")
    }

    /** #26578 : le nom scellé dit ce que c'est, pas ce qu'une app a écrit ; un nom choisi reste. */
    @Test
    fun `a name an app made up is not sealed, a name a person chose is`() {
        fun sealed(name: String, mimeType: String) = incoming(jpeg, request(name = name, mimeType = mimeType)).name

        assertThat(sealed("compressed_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.mp4", "video/mp4")).isEqualTo("Vidéo 2026-12-18 10.00.00.mp4")
        assertThat(sealed("6b2d833944d0c1e157d13f2c.heic", "image/heic")).isEqualTo("Image 2026-12-18 10.00.00.heic")
        assertThat(sealed("3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0", "image/jpeg")).isEqualTo("Image 2026-12-18 10.00.00.jpg")
        assertThat(sealed("paste_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0_plage.jpg", "image/jpeg")).isEqualTo("plage.jpg")
        assertThat(sealed("Vacances.mp4", "video/mp4")).isEqualTo("Vacances.mp4")
    }

    @Test
    fun `a name the batch already holds is numbered before its extension`() {
        fun named(name: String?, taken: Set<String>) = KernelKeepIncoming.of(
            jpeg, request(name = name, mimeType = "image/jpeg"), stamp = "2026-12-18 10.00.00",
            untitled = { words.getValue(it) }, taken = taken,
        ).name

        val first = named(null, emptySet())
        val second = named(null, setOf(first))
        assertThat(listOf(first, second, named(null, setOf(first, second)))).containsExactly(
            "Image 2026-12-18 10.00.00.jpg", "Image 2026-12-18 10.00.00 (2).jpg", "Image 2026-12-18 10.00.00 (3).jpg",
        ).inOrder()
        assertThat(named("Note 10.00.00", setOf("Note 10.00.00"))).isEqualTo("Note 10.00.00 (2)")
    }

    @Test
    fun `the source is sealed in the manifest as the host declared it`() {
        assertThat(incoming(jpeg, request(source = KernelKeepSource.PUBLICATION)).origin).isEqualTo("publication")
        assertThat(incoming(jpeg, request()).origin).isEqualTo("conversation")
    }

    @Test
    fun `a media that comes from a message goes without it, any other goes whole`() {
        val without = KernelKeepSource.entries.filter { incoming(jpeg, request(source = it)).isPieceOnly }

        assertThat(without).containsExactly(KernelKeepSource.CONVERSATION)
    }

    @Test
    fun `the iso family is told by its brand, a generic brand by the announced kind`() {
        fun iso(brand: String) = ByteArray(4) + "ftyp".encodeToByteArray() + brand.encodeToByteArray()

        assertThat(KernelMimeSniffer.mimeType(iso("heic"))).isEqualTo("image/heic")
        assertThat(KernelMimeSniffer.mimeType(iso("qt  "))).isEqualTo("video/quicktime")
        assertThat(KernelMimeSniffer.mimeType(iso("isom"), kindHint = "audio/*")).isEqualTo("audio/mp4")
        assertThat(KernelMimeSniffer.mimeType(iso("isom"))).isEqualTo("video/mp4")
    }

    @Test
    fun `a file beyond what memory holds is refused before the Kernel, an unknown size is not`() {
        assertThat(KernelKeepIncoming.refusal(KernelKeepIncoming.MAX_IN_MEMORY + 1)).isEqualTo(KernelKeepRefusal.TOO_LARGE)
        assertThat(KernelKeepIncoming.refusal(KernelKeepIncoming.MAX_IN_MEMORY)).isNull()
        assertThat(KernelKeepIncoming.refusal(null)).isNull()
    }

    @Test
    fun `a guest, a build without the client or a gateway that does not serve the Kernel offers nothing`() {
        assertThat(KernelKeepOffer.isAvailable(KernelServed.SERVED, hasClient = true, isRegistered = true)).isTrue()
        assertThat(KernelKeepOffer.isAvailable(KernelServed.SERVED, hasClient = true, isRegistered = false)).isFalse()
        assertThat(KernelKeepOffer.isAvailable(KernelServed.SERVED, hasClient = false, isRegistered = true)).isFalse()
        assertThat(KernelKeepOffer.isAvailable(KernelServed.NOT_SERVED, hasClient = true, isRegistered = true)).isFalse()
        assertThat(KernelKeepOffer.isAvailable(KernelServed.UNKNOWN, hasClient = true, isRegistered = true)).isFalse()
    }

    @Test
    fun `an absent port offers nothing and keeps nothing`() {
        assertThat(KernelKeeping.Absent.isAvailable.value).isFalse()
        KernelKeeping.Absent.keep(listOf(request()))
    }

    @Test
    fun `neither the address nor the name of a request goes to a log`() {
        val text = request(url = "https://x/secret-holiday.jpg", name = "secret-holiday.jpg", mimeType = "image/jpeg").toString()

        assertThat(text).doesNotContain("secret")
    }

    @Test
    fun `the sheet opens the Kernel first, then the own code of the first unreadable category, then keeps`() {
        val pending = listOf(KernelCategory.IMAGE, KernelCategory.DOCUMENT)

        assertThat(KernelKeepStage.resolve(isOpen = false, settingUp = false, pending = pending) { true }).isEqualTo(KernelKeepStage.Vault)
        assertThat(KernelKeepStage.resolve(isOpen = true, settingUp = true, pending = pending) { true }).isEqualTo(KernelKeepStage.Vault)
        assertThat(KernelKeepStage.resolve(isOpen = true, settingUp = false, pending = pending) { it == KernelCategory.IMAGE })
            .isEqualTo(KernelKeepStage.CategoryCode(KernelCategory.DOCUMENT))
        assertThat(KernelKeepStage.resolve(isOpen = true, settingUp = false, pending = pending) { true }).isEqualTo(KernelKeepStage.Keep)
    }

    @Test
    fun `the keep is handed off once, only when everything is readable`() {
        assertThat(KernelKeepStage.handsOff(KernelKeepStage.Keep, alreadyHandedOff = false)).isTrue()
        assertThat(KernelKeepStage.handsOff(KernelKeepStage.Keep, alreadyHandedOff = true)).isFalse()
        assertThat(KernelKeepStage.handsOff(KernelKeepStage.Vault, alreadyHandedOff = false)).isFalse()
        assertThat(KernelKeepStage.handsOff(KernelKeepStage.CategoryCode(KernelCategory.AUDIO), alreadyHandedOff = false)).isFalse()
    }

    private fun item(name: String) = KernelIncoming(KernelPlainSource.of(byteArrayOf(1)), name, "image/jpeg", KernelCategory.IMAGE)

    @Test
    fun `the keep stops at the first failure, says how many are kept, and releases only the confirmed keys`() = runTest {
        val items = listOf(item("a"), item("b"), item("c"))
        val tried = mutableListOf<String>()

        val kept = KernelKeepRun.resume(items, from = 0) { tried += it.name; it.name != "b" }

        assertThat(kept).isEqualTo(1)
        assertThat(tried).containsExactly("a", "b").inOrder()
        assertThat(items.map { it.isReleased }).containsExactly(true, false, false).inOrder()
    }

    @Test
    fun `a retry resumes from what is left, under the same instances`() = runTest {
        val items = listOf(item("a"), item("b"))
        val firstIds = items.map { it.clientItemId }

        val kept = KernelKeepRun.resume(items, from = 1) { true }

        assertThat(kept).isEqualTo(2)
        assertThat(items.map { it.clientItemId }).isEqualTo(firstIds)
        assertThat(items.map { it.isReleased }).containsExactly(false, true).inOrder()
    }

    @Test
    fun `what will not be kept forgets its keys`() {
        val items = listOf(incoming(jpeg, request()), incoming(pdf, request(name = "a.pdf")))

        KernelKeepRun.discard(items)

        assertThat(items.all { it.isReleased }).isTrue()
    }

    @Test
    fun `a shared text is filed under its first line, a link without its protocol, never with a refused character`() {
        assertThat(KernelSharedText.name("\n  Liste de courses\nlait")).isEqualTo("Liste de courses.txt")
        assertThat(KernelSharedText.name("https://www.meeshy.me/blog/un?x=1")).isEqualTo("meeshy.me blog un x=1.txt")
        assertThat(KernelSharedText.name("a".repeat(80))).isEqualTo("a".repeat(48) + ".txt")
        assertThat(KernelSharedText.name("///")).isNull()
        assertThat(KernelSharedText.name(" \n ")).isNull()
    }

    /** #24654 : la provenance suit la requête jusqu'à la liste de la feuille, et le fichier prêté se rend toujours. */
    @Test
    fun `where a media comes from travels with it, and its lent file is still given back`() {
        var released = 0
        val asked = KernelKeepRequest("https://cdn.meeshy.me/a.jpg", KernelKeepSource.PUBLICATION, name = "a.jpg", release = { released++ })
        val told = asked.from(KeepProvenance("Awa", 1_000L))

        assertThat(incoming(jpeg, told).cameFrom).isEqualTo(KeepProvenance("Awa", 1_000L))
        told.release()
        assertThat(released).isEqualTo(1)
    }
}
