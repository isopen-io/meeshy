package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.hex
import me.meeshy.core.kernel.hexBytes
import me.meeshy.core.kernel.sharedFixture
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.sdk.model.ApiAltTranslation
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.MessageSegment
import me.meeshy.sdk.model.MessageTextParser
import me.meeshy.sdk.model.ReferenceAccess
import me.meeshy.sdk.model.TrackedLink
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.text.LinkDisplayLaw
import me.meeshy.sdk.model.text.TextBlock
import me.meeshy.sdk.model.text.TextBlocks
import me.meeshy.sdk.model.trackedLinkMap
import org.junit.Test

/** Un signet (#26059) : un lien et une date, jamais une copie. */
class KernelKeptLinkTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private data class Vectors(val read: List<Read>, val tracked: Tracked) {
        @Serializable
        data class Read(val label: String, val json: String, val partCount: Int, val expected: String, val kind: String? = null, val body: JsonObject? = null)

        /** Ce que devient un lien suivi dans la copie d'un message (#26613). */
        @Serializable
        data class Tracked(
            val links: List<TrackedLink>, val restored: List<Restored>, val unknown: List<Written>, val untracked: List<Written>, val pieces: List<Piece>,
        )

        @Serializable
        data class Piece(val field: String, val text: String, val expected: String, val translated: String? = null, val expectedTranslated: String? = null)

        @Serializable
        data class Restored(val label: String, val text: String, val expected: String)

        @Serializable
        data class Written(val label: String, val text: String)
    }

    @Serializable
    private data class Cards(val now: String, val served: List<Served>, val refused: List<Refused>) {
        @Serializable
        data class Served(val label: String, val expiresAt: String?, val isMine: Boolean, val referenceAccess: String?, val expected: String)

        @Serializable
        data class Refused(val label: String, val status: Int?, val code: String?, val reason: String? = null, val expected: String)
    }

    /** Ce qu'un client a scellé : `packages/shared/fixtures/kernel-kept-sealed/<client>-links.json`. */
    @Serializable
    private data class Sealed(val masterKeyHex: String, val wrappedFolderKey: String, val links: List<Item>) {
        @Serializable
        data class Item(
            val clientItemId: String, val wrappedDek: String, val encryptedManifest: String, val partCount: Int, val part: String,
            val kind: String, val id: String, val type: String? = null, val keptAt: String,
        )
    }

    private val post = KernelKeptLink(KernelKeptLink.Post("64f0c0ffee0000000000b001", "STORY"), "2026-12-23T10:00:00.000Z")
    private val community = KernelKeptLink(KernelKeptLink.Community("64f0c0ffee0000000000c001"), "2026-12-23T10:00:00.001Z")

    private fun draft(link: KernelKeptLink) = (KernelKeptDraft.compose(link, "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft

    private val vectors by lazy { json.decodeFromString(Vectors.serializer(), sharedFixture("kernel-kept-links.vectors.json")) }

    @Test
    fun `chaque ecriture d'un lien suivi redevient l'adresse d'origine, rien d'autre ne change`() {
        val links = KernelKeptLinks(vectors.tracked.links.trackedLinkMap())
        assertThat(vectors.tracked.restored.size).isAtLeast(25)
        vectors.tracked.restored.forEach { assertWithMessage(it.label).that(links.restored(it.text)).isEqualTo(it.expected) }
    }

    @Test
    fun `un lien suivi inconnu reste ecrit et ne s'ouvre pas, une autre adresse s'ouvre`() {
        val links = KernelKeptLinks(vectors.tracked.links.trackedLinkMap())
        assertThat(listOf(vectors.tracked.unknown.size, vectors.tracked.untracked.size)).containsExactly(5, 5)
        vectors.tracked.unknown.forEach {
            assertWithMessage(it.label).that(links.restored(it.text)).isEqualTo(it.text)
            assertWithMessage(it.label).that(KernelKeptLinks.tracks(it.text)).isTrue()
        }
        vectors.tracked.untracked.forEach { assertWithMessage(it.label).that(KernelKeptLinks.tracks(it.text)).isFalse() }
    }

    /** Où mènent les liens que l'écran ferait de ce texte, redirections de Meeshy seulement. */
    private fun opensTracked(text: String): List<String> {
        val written = TextBlocks.parse(text).flatMap { block ->
            when (block) {
                is TextBlock.Code -> emptyList()
                is TextBlock.ListBlock -> block.items
                is TextBlock.Paragraph -> listOf(block.text)
                is TextBlock.Heading -> listOf(block.text)
                is TextBlock.Quote -> listOf(block.text)
            }
        }
        return written.flatMap { MessageTextParser.parse(it, validUsernames = emptySet()) }.mapNotNull { segment ->
            when (segment) {
                is MessageSegment.MeeshyTokenLink -> segment.url
                is MessageSegment.UrlLink -> segment.url
                is MessageSegment.Link -> LinkDisplayLaw.resolve(segment.written, trackedLinks = null).url
                else -> null
            }
        }.filter { Regex("""https?://(?:[^/?#@]*@)?(?:[\w-]+\.)*meeshy\.me\.?(?::\d+)?/l/.+""", RegexOption.IGNORE_CASE).matches(it) }
    }

    @Test
    fun `aucune copie des vecteurs n'ouvre un lien suivi une fois affichee`() {
        val links = KernelKeptLinks(vectors.tracked.links.trackedLinkMap())
        val opened = vectors.tracked.restored.filter { opensTracked(it.text).isNotEmpty() }
        assertThat(opened.size).isAtLeast(20)
        opened.forEach { assertWithMessage(it.label).that(KernelKeptLinks.tracks(it.text)).isTrue() }
        vectors.tracked.restored.forEach { vector ->
            val copy = links.restored(vector.text)
            if (!KernelKeptLinks.tracks(copy)) assertWithMessage(vector.label).that(opensTracked(copy)).isEmpty()
            if (vector.text != vector.expected) assertWithMessage(vector.label).that(KernelKeptLinks.tracks(copy)).isFalse()
        }
        vectors.tracked.untracked.forEach { assertWithMessage(it.label).that(opensTracked(it.text)).isEmpty() }
    }

    /** Android ne lit ni le titre ni la légende d'une pièce : il garde sa description et sa transcription. */
    @Test
    fun `un lien suivi redevient l'adresse d'origine dans les mots d'une piece aussi`() {
        val fields = vectors.tracked.pieces.associateBy { it.field }
        val (alt, said) = listOf("alt", "transcript").map(fields::getValue)
        val piece = ApiMessageAttachment(
            id = "a1", mimeType = "audio/mp4", fileUrl = "/a", alt = alt.text, altLanguage = "fr",
            altTranslations = mapOf("en" to ApiAltTranslation(alt.translated)),
            transcription = ApiAttachmentTranscription(text = said.text, language = "fr"),
            translations = mapOf("en" to ApiAttachmentTranslation(transcription = said.translated)),
        )
        val message = ApiMessage(id = "m1", conversationId = "c1", createdAt = "2026-12-22T09:30:00Z", attachments = listOf(piece), trackingLinks = vectors.tracked.links)
        val source = KernelKeptSource(
            message = message, authorName = "Awa", readPoll = { PollReading.Offline }, resolve = { it }, isOnDevice = { false }, recheck = { null },
        )

        val kept = KernelKeptComposer.compose(source, 1_800_000_000_000L).message.pieces.single()

        fun caption(vector: Vectors.Piece) = KernelKeptCaption(vector.expected, "fr", listOf(KernelKeptTranslation("en", checkNotNull(vector.expectedTranslated))))
        assertThat(kept.alt).isEqualTo(caption(alt))
        assertThat(kept.transcript).isEqualTo(caption(said))
    }

    /** L'emphase coupe ici ce qu'une lecture d'un seul tenant prendrait pour du code : le jeton, inconnu, ne s'ouvre pas pour autant. */
    @Test
    fun `ce que l'ecran ouvrirait se dit suivi, quelle que soit l'ecriture`() {
        listOf("**a `m+Zz9** b`", "**https://exemple.net/a**m+Zz9", "> **www.exemple.net**m+Zz9", "- m+Zz9", "[Le menu](https://meeshy.me/l/Zz9)").forEach {
            assertWithMessage(it).that(opensTracked(it)).isNotEmpty()
            assertWithMessage(it).that(KernelKeptLinks.tracks(it)).isTrue()
        }
        listOf("m+paul@exemple.fr", "`m+Zz9`", "```\nm+Zz9\n```", "#tag @awa https://exemple.net/?q=m+Zz9").forEach {
            assertWithMessage(it).that(opensTracked(it)).isEmpty()
            assertWithMessage(it).that(KernelKeptLinks.tracks(it)).isFalse()
        }
    }

    @Test
    fun `chaque lecture partagee rend la meme issue, et le lien seul`() {
        val read = vectors.read
        assertThat(read.size).isAtLeast(15)
        read.forEach { vector ->
            val reading = KernelKept.read(vector.json, vector.partCount)
            val state = when (reading) {
                is KernelKeptReading.Link -> "ok"
                is KernelKeptReading.Message -> "message"
                KernelKeptReading.Newer -> "newer"
                KernelKeptReading.Unreadable -> "unreadable"
            }
            assertWithMessage(vector.label).that(state).isEqualTo(vector.expected)
            if (reading is KernelKeptReading.Link) {
                assertWithMessage(vector.label).that(reading.link.kind).isEqualTo(vector.kind)
                assertWithMessage(vector.label).that(reading.link.toJson()).isEqualTo(vector.body)
            }
        }
    }

    @Test
    fun `un signet pese, scelle, autant que le plus petit message`() {
        val message = (KernelKeptDraft.compose(keptMessage(), emptyList(), "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft.body!!
        listOf(post, community).forEach { link ->
            val body = draft(link).body!!
            assertThat(body.manifestJson.encodeToByteArray().size).isEqualTo(message.manifestJson.encodeToByteArray().size)
            assertThat(body.content.size).isEqualTo(message.content.size)
            assertThat(body.content.read(0, body.content.size.toInt())).isEqualTo(ByteArray(body.content.size.toInt()))
            assertThat(KernelKept.read(body.manifestJson, 1)).isEqualTo(KernelKeptReading.Link(link))
        }
    }

    @Test
    fun `un lien qui ne se relirait pas se refuse`() {
        listOf(
            KernelKeptLink(KernelKeptLink.Post("", "POST"), post.keptAt), KernelKeptLink(KernelKeptLink.Post("a", ""), post.keptAt),
            KernelKeptLink(KernelKeptLink.Community(""), post.keptAt), KernelKeptLink(KernelKeptLink.Community("a"), "2026-12-23"),
        ).forEach { assertThat(KernelKeptDraft.compose(it, "me", 0L)).isEqualTo(KernelKeptComposition.Invalid) }
        assertThat(KernelKeptDraft.compose(post, " ", 0L)).isEqualTo(KernelKeptComposition.Invalid)
    }

    private fun KernelKeptCard.shared() = name.split('_').joinToString("") { it.lowercase().replaceFirstChar(Char::uppercase) }.replaceFirstChar(Char::lowercase)

    @Test
    fun `la carte dit la meme chose partout, et une panne n'est jamais une suppression`() {
        val cards = json.decodeFromString(Cards.serializer(), sharedFixture("kernel-kept-cards.vectors.json"))
        val now = Instant.parse(cards.now).toEpochMilli()
        assertThat(cards.served.size).isAtLeast(9)
        assertThat(cards.refused.size).isAtLeast(15)
        cards.served.forEach {
            val card = KernelKeptCard.served(it.expiresAt, it.isMine, it.referenceAccess?.let(ReferenceAccess::fromWire), now)
            assertWithMessage(it.label).that(card.shared()).isEqualTo(it.expected)
        }
        cards.refused.forEach { assertWithMessage(it.label).that(KernelKeptCard.refused(it.status, it.code, it.reason).shared()).isEqualTo(it.expected) }
        assertThat(KernelKeptCard.served("demain", isMine = false, referenceAccess = null, nowEpochMs = now)).isEqualTo(KernelKeptCard.UNREACHABLE)
        assertThat(KernelKeptCard.entries.filter { it.offersRetry }).containsExactly(KernelKeptCard.UNAVAILABLE, KernelKeptCard.UNREACHABLE)
    }

    @Test
    fun `aucun toString ne dit le lien`() {
        val link = KernelKeptLink(KernelKeptLink.Post("SECRET", "SECRET"), post.keptAt)
        listOf(link, link.target, KernelKeptLink.Community("SECRET"), KernelKeptReading.Link(link), KernelKeptSummary.Link(link), KernelKeptOpening.Link(link))
            .forEach { assertThat(it.toString()).doesNotContain("SECRET") }
    }

    private fun seal(): Sealed {
        val masterKey = KernelCrypto.randomKey()
        val folderKey = KernelCrypto.randomKey()
        val links = listOf(post, community).map { link ->
            val draft = draft(link)
            val dek = checkNotNull(draft.itemKey.copy())
            val target = link.target
            Sealed.Item(
                clientItemId = draft.clientItemId,
                wrappedDek = KernelCrypto.wrapItemKey(dek, folderKey, draft.clientItemId),
                encryptedManifest = KernelCrypto.sealManifestJson(draft.body!!.manifestJson, dek),
                partCount = 1,
                part = KernelBase64Url.encode(KernelCrypto.sealPart(draft.body!!.content, 0, dek)),
                kind = link.kind,
                id = when (target) { is KernelKeptLink.Post -> target.id; is KernelKeptLink.Community -> target.id },
                type = (target as? KernelKeptLink.Post)?.type,
                keptAt = link.keptAt,
            )
        }
        return Sealed(masterKey.hex(), KernelCrypto.wrapCategoryKey(folderKey, masterKey, KernelKept.FOLDER), links)
    }

    @Test
    fun `un signet scelle par chaque client s'ouvre ici`() {
        System.getenv("KERNEL_KEPT_SEALED_OUT")?.let { File(it, "kotlin-links.json").writeText(Json { prettyPrint = true }.encodeToString(Sealed.serializer(), seal())) }
        listOf("swift", "kotlin").forEach { client ->
            val sealed = json.decodeFromString(Sealed.serializer(), sharedFixture("kernel-kept-sealed/$client-links.json"))
            val folderKey = KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey, sealed.masterKeyHex.hexBytes(), KernelKept.FOLDER)
            assertThat(sealed.links.map { it.kind }).containsExactly("post", "community").inOrder()
            sealed.links.forEach { item ->
                val dek = KernelCrypto.unwrapItemKey(item.wrappedDek, folderKey, item.clientItemId)
                val manifest = KernelCrypto.openManifestJson(item.encryptedManifest, dek)
                assertWithMessage(client).that(manifest.encodeToByteArray().size).isEqualTo(8_192)
                val target = item.type?.let { KernelKeptLink.Post(item.id, it) } ?: KernelKeptLink.Community(item.id)
                assertWithMessage(client).that(KernelKept.read(manifest, item.partCount)).isEqualTo(KernelKeptReading.Link(KernelKeptLink(target, item.keptAt)))
                assertThat(KernelCrypto.openPart(KernelBase64Url.decode(item.part)!!, 0, 4_096, dek)).isEqualTo(ByteArray(4_096))
            }
        }
    }
}
