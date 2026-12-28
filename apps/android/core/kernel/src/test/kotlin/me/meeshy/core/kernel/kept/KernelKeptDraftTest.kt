package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelPlainSource
import org.junit.Test

class KernelKeptDraftTest {

    private fun ready(message: KernelKeptMessage, files: List<ByteArray> = emptyList()): KernelKeptDraft =
        (KernelKeptDraft.compose(message, files.map(KernelPlainSource::of), "me", addedAtEpochMillis = 1_800_000_000_000L) as KernelKeptComposition.Ready).draft

    private fun reread(draft: KernelKeptDraft) =
        KernelKept.read(draft.body!!.manifestJson, KernelCrypto.partCount(draft.body!!.content.size)) as KernelKeptReading.Message

    @Test
    fun `un texte seul se relit tel quel, dans un manifeste et un contenu bourres`() {
        val message = keptMessage(content = "Rendez-vous à 8 h 👋🏽 « demain »")
        val draft = ready(message)

        assertThat(draft.body!!.manifestJson.encodeToByteArray().size).isEqualTo(8_192)
        assertThat(draft.body!!.content.size).isEqualTo(4_096L)
        assertThat(reread(draft).message).isEqualTo(message)
    }

    @Test
    fun `les rangs et les tailles viennent des fichiers, jamais de l'appelant`() {
        val message = keptMessage(pieces = listOf(keptPiece("a.jpg", offset = 99, size = 99), keptPiece("b.pdf")))
        val pieces = reread(ready(message, listOf(ByteArray(10) { 1 }, ByteArray(20) { 2 }))).message.pieces

        assertThat(pieces.map { it.offset to it.size }).containsExactly(0L to 10L, 10L to 20L).inOrder()
    }

    @Test
    fun `deux messages de tailles voisines ont la meme taille scellee`() {
        val short = ready(keptMessage(content = "oui"), emptyList())
        val longer = ready(keptMessage(content = "oui, je serai là vers vingt heures"), emptyList())
        assertThat(short.body!!.manifestJson.encodeToByteArray().size).isEqualTo(longer.body!!.manifestJson.encodeToByteArray().size)
    }

    @Test
    fun `quatre vignettes au plus, et toutes partent avant qu'un texte soit refuse`() {
        val preview = KernelKeptImage.of(ByteArray(300) { it.toByte() })
        val six = List(6) { keptPiece("$it.jpg").copy(preview = preview) }
        val files = List(6) { byteArrayOf(1) }
        assertThat(reread(ready(keptMessage(pieces = six), files)).message.pieces.count { it.preview != null }).isEqualTo(4)

        val heavy = List(4) { keptPiece("$it.jpg").copy(preview = KernelKeptImage.of(ByteArray(150_000))) }
        val long = "é".repeat(300_000)
        val kept = reread(ready(keptMessage(content = long, pieces = heavy), files.take(4))).message
        assertThat(kept.pieces.none { it.preview != null }).isTrue()
        assertThat(kept.text?.content).isEqualTo(long)
    }

    /** #26550 : le visage de l'auteur voyage avec la copie, et cède la place à un texte trop long, comme les vignettes. */
    @Test
    fun `le visage de l'auteur se garde, et part avant qu'un texte soit refuse`() {
        val face = KernelKeptImage.of(ByteArray(3_000) { it.toByte() })
        fun signed(content: String) = keptMessage(content = content).let { it.copy(author = it.author.copy(avatar = face)) }
        assertThat(reread(ready(signed("Bonjour"))).message.author.avatar).isEqualTo(face)

        val heavy = signed("é".repeat(300_000)).let { it.copy(author = it.author.copy(avatar = KernelKeptImage.of(ByteArray(600_000)))) }
        val kept = reread(ready(heavy)).message
        assertThat(kept.author).isEqualTo(heavy.author.copy(avatar = null))
        assertThat(kept.text).isEqualTo(heavy.text)
    }

    @Test
    fun `un message trop long se refuse, jamais tronque`() {
        assertThat(KernelKeptDraft.compose(keptMessage(content = "é".repeat(600_000)), emptyList(), "me", 0L)).isEqualTo(KernelKeptComposition.TooLarge)
    }

    @Test
    fun `des fichiers trop lourds se refusent avant tout envoi`() {
        val huge = object : KernelPlainSource {
            override val size = KernelCrypto.MAX_PLAIN_SIZE + 1
            override fun read(offset: Long, length: Int): ByteArray = throw AssertionError("jamais lu")
        }
        assertThat(KernelKeptDraft.compose(keptMessage(pieces = listOf(keptPiece("v.mp4"))), listOf(huge), "me", 0L)).isEqualTo(KernelKeptComposition.TooLarge)
    }

    @Test
    fun `ce qui ne se relirait pas ne part pas`() {
        val badDate = keptMessage().copy(sentAt = "hier")
        val orphan = keptMessage(pieces = listOf(keptPiece("fr.m4a").copy(role = KernelKeptPiece.TRANSLATED_AUDIO, of = 0)))
        assertThat(KernelKeptDraft.compose(badDate, emptyList(), "me", 0L)).isEqualTo(KernelKeptComposition.Invalid)
        assertThat(KernelKeptDraft.compose(orphan, listOf(KernelPlainSource.of(byteArrayOf(1))), "me", 0L)).isEqualTo(KernelKeptComposition.Invalid)
        assertThat(KernelKeptDraft.compose(keptMessage(pieces = listOf(keptPiece("a"))), emptyList(), "me", 0L)).isEqualTo(KernelKeptComposition.Invalid)
        assertThat(KernelKeptDraft.compose(keptMessage(pieces = listOf(keptPiece("a"))), listOf(KernelPlainSource.of(ByteArray(0))), "me", 0L)).isEqualTo(KernelKeptComposition.Invalid)
    }

    @Test
    fun `une citation retenue ne garde que son genre`() {
        val quote = KernelKeptQuote(KernelKeptQuote.STORY, "AUTEUR", "2026-12-22T09:30:00.000Z", "TEXTE", withheld = true, emoji = "🙂")
        val kept = ready(keptMessage().copy(quote = quote))
        assertThat(reread(kept).message.quote).isEqualTo(KernelKeptQuote(KernelKeptQuote.STORY, withheld = true))

        val shown = quote.copy(withheld = null)
        assertThat(reread(ready(keptMessage().copy(quote = shown))).message.quote).isEqualTo(shown)
    }

    @Test
    fun `sans compte, rien ne se prepare`() {
        assertThat(KernelKeptDraft.compose(keptMessage(), emptyList(), " ", 0L)).isEqualTo(KernelKeptComposition.Invalid)
    }

    @Test
    fun `rien du message ne sort par un journal`() {
        val message = keptMessage(content = "SECRET")
        val draft = ready(message)
        listOf(message.toString(), draft.toString(), message.author.toString(), message.text.toString(), keptPiece("SECRET.pdf").toString(), reread(draft).toString())
            .forEach { assertThat(it).doesNotContain("SECRET") }
        assertThat(message.author.toString()).doesNotContain("Awa")
    }
}
