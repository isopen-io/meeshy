package me.meeshy.core.kernel.kept

import kotlin.math.abs
import kotlin.math.truncate
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.sdk.model.sticker.ref.StickerRef

/** Ce que dit un manifeste déchiffré : trois issues, jamais une perte muette. */
public sealed interface KernelKeptReading {
    public data class Message(val plainSize: Long, val message: KernelKeptMessage) : KernelKeptReading

    /** Une publication ou une communauté : un lien, jamais une copie. */
    public data class Link(val link: KernelKeptLink) : KernelKeptReading

    /** Écrit par une version plus récente : « mets Meeshy à jour ». */
    public data object Newer : KernelKeptReading

    /** Déchiffré, mais mal formé. */
    public data object Unreadable : KernelKeptReading
}

/**
 * Le contrat d'un élément gardé (#26055), miroir de `packages/shared/types/kernel-kept.ts` : ses bornes, ses paliers et
 * sa lecture. `v` et `kind` se lisent AVANT le corps ; un nul vaut absent ; un champ inconnu s'ignore.
 */
public object KernelKept {
    /** Le dossier des éléments gardés. Il n'est PAS une [me.meeshy.core.kernel.service.KernelCategory] : il n'a pas de code propre. */
    public const val FOLDER: String = "KEPT"
    public const val VERSION: Int = 1
    public const val MAX_MANIFEST_JSON_BYTES: Int = 1_048_576
    internal const val NAME = "kept"
    internal const val MIME_TYPE = "application/vnd.meeshy.kept"
    internal const val KIND_MESSAGE = "message"
    internal const val KIND_POST = "post"
    internal const val KIND_COMMUNITY = "community"
    private val KINDS = setOf(KIND_MESSAGE, KIND_POST, KIND_COMMUNITY)

    private const val TEXT_ONLY_CONTENT_BYTES = 4_096L
    private const val SMALLEST_PIECES_BYTES = 65_536L
    private const val SMALLEST_MANIFEST_BYTES = 8_192L

    /** 4 Kio sans pièce, sinon le plus petit 2^n × (4, 5, 6 ou 7) / 4 dès 64 Kio ; `null` au-delà du plafond. */
    public fun paddedContentSize(contentBytes: Long): Long? {
        if (contentBytes <= 0) return TEXT_ONLY_CONTENT_BYTES
        if (contentBytes > KernelCrypto.MAX_PLAIN_SIZE) return null
        val top = powerOfTwoFrom(SMALLEST_PIECES_BYTES, contentBytes)
        val steps = if (top == SMALLEST_PIECES_BYTES) listOf(top) else (5L..8L).map { top / 8 * it }
        return steps.first { it >= contentBytes }.takeIf { it <= KernelCrypto.MAX_PLAIN_SIZE }
    }

    /** La taille bourrée d'un JSON qui compte déjà `"pad":""` ; `null` au-delà de la borne. */
    public fun paddedManifestSize(jsonBytes: Long): Long? =
        if (jsonBytes > MAX_MANIFEST_JSON_BYTES) null else powerOfTwoFrom(SMALLEST_MANIFEST_BYTES, jsonBytes)

    private fun powerOfTwoFrom(smallest: Long, bytes: Long): Long {
        var size = smallest
        while (size < bytes) size *= 2
        return size
    }

    /** Lit le JSON d'un manifeste. [partCount] : celui que la passerelle sert ; incohérent avec `plainSize`, l'élément est illisible. */
    public fun read(json: String, partCount: Int): KernelKeptReading = try {
        val root = objectOf(Json.parseToJsonElement(json))
        val kept = root.child("kept")
        val version = kept.long("v")
        val kind = kept.string("kind")
        require(version >= 1)
        if (version > VERSION || kind !in KINDS) KernelKeptReading.Newer else element(root, kept, kind, partCount)
    } catch (_: SerializationException) {
        KernelKeptReading.Unreadable
    } catch (_: IllegalArgumentException) {
        KernelKeptReading.Unreadable
    }

    private fun element(root: JsonObject, kept: JsonObject, kind: String, partCount: Int): KernelKeptReading {
        root.string("name")
        root.string("mimeType")
        root.double("addedAt")
        val plainSize = root.long("plainSize")
        require(plainSize in 1..KernelCrypto.MAX_PLAIN_SIZE)
        require(partCount == KernelCrypto.partCount(plainSize))
        if (kind != KIND_MESSAGE) return KernelKeptReading.Link(KernelKeptBodyReader.link(kept.child("body"), kind))
        val body = KernelKeptBodyReader.body(kept.child("body"))
        require(piecesHold(body.pieces, plainSize))
        return KernelKeptReading.Message(plainSize, body)
    }

    /** Bout à bout depuis 0, dans [plainSize] ; chaque piste traduite désigne son vocal d'origine. */
    private fun piecesHold(pieces: List<KernelKeptPiece>, plainSize: Long): Boolean {
        var start = 0L
        return pieces.all { piece ->
            val holds = piece.offset == start && piece.size >= 1 && piece.size <= plainSize - start
            if (holds) start += piece.size
            holds && (piece.role != KernelKeptPiece.TRANSLATED_AUDIO || piece.of?.let(pieces::getOrNull)?.role == KernelKeptPiece.ORIGINAL)
        }
    }
}

/** Le corps, champ par champ : une valeur du mauvais type lève [IllegalArgumentException], sans jamais la citer. */
private object KernelKeptBodyReader {
    private val INSTANT = Regex("[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\\.[0-9]{3}Z")

    fun body(json: JsonObject) = KernelKeptMessage(
        keptAt = instant(json.string("keptAt")),
        sentAt = instant(json.string("sentAt")),
        editedAt = json.stringOrNull("editedAt")?.let(::instant),
        messageType = json.string("messageType"),
        text = json.childOrNull("text")?.let { KernelKeptText(it.string("content"), it.string("language"), translations(it.list("translations"))) },
        author = author(json.child("author")),
        pieces = json.list("pieces").map { piece(objectOf(it)) },
        sticker = json.childOrNull("sticker")?.let { KernelKeptSticker(StickerRef.read(it["ref"]), it.stringOrNull("emoji"), it.stringOrNull("alt")) },
        place = json.childOrNull("place")?.let(::place),
        poll = json.childOrNull("poll")?.let(::poll),
        quote = json.childOrNull("quote")?.let(::quote),
        forward = json.childOrNull("forward")?.let { KernelKeptForward(it.stringOrNull("author")) },
        ref = origin(json.child("ref")),
    )

    fun link(json: JsonObject, kind: String): KernelKeptLink {
        val ref = json.child("ref")
        fun identifier(key: String) = ref.string(key).also { require(it.isNotEmpty()) }
        val target = if (kind == KernelKept.KIND_POST) KernelKeptLink.Post(identifier("postId"), identifier("type")) else KernelKeptLink.Community(identifier("communityId"))
        return KernelKeptLink(target, instant(json.string("keptAt")))
    }

    private fun author(json: JsonObject) = KernelKeptAuthor(
        displayName = json.string("displayName"), userId = json.stringOrNull("userId"), username = json.stringOrNull("username"),
        isGuest = json.booleanOrNull("isGuest"), avatar = json.stringOrNull("avatar")?.let(::image),
    )

    private fun piece(json: JsonObject) = KernelKeptPiece(
        role = json.string("role"), offset = json.long("offset"), size = json.long("size"),
        of = json.longOrNull("of")?.let { if (it in Int.MIN_VALUE..Int.MAX_VALUE) it.toInt() else -1 },
        mimeType = json.string("mimeType"), name = json.stringOrNull("name"), language = json.stringOrNull("language"),
        width = json.countOrNull("width"), height = json.countOrNull("height"), durationMs = json.countOrNull("durationMs"),
        preview = json.stringOrNull("preview")?.let(::image), title = json.stringOrNull("title"),
        alt = json.childOrNull("alt")?.let(::caption), caption = json.childOrNull("caption")?.let(::caption),
        transcript = json.childOrNull("transcript")?.let(::caption),
    )

    private fun caption(json: JsonObject) =
        KernelKeptCaption(json.string("text"), json.stringOrNull("language"), json.listOrNull("translations")?.let(::translations))

    private fun translations(list: JsonArray) = list.map { objectOf(it).let { row -> KernelKeptTranslation(row.string("language"), row.string("text")) } }

    private fun place(json: JsonObject) = KernelKeptPlace(
        json.double("latitude"), json.double("longitude"), json.stringOrNull("name"), json.stringOrNull("address"), json.stringOrNull("category"),
    )

    private fun poll(json: JsonObject) = KernelKeptPoll(
        question = json.string("question"),
        options = json.list("options").map { objectOf(it).let { row -> KernelKeptPoll.Option(row.string("text"), row.countOrNull("votes"), row.boolean("mine")) } },
        closedAt = json.stringOrNull("closedAt")?.let(::instant),
    )

    private fun quote(json: JsonObject) = KernelKeptQuote(
        kind = json.string("kind"), author = json.stringOrNull("author"), sentAt = json.stringOrNull("sentAt")?.let(::instant),
        text = json.stringOrNull("text"), withheld = json.booleanOrNull("withheld"), emoji = json.stringOrNull("emoji"),
    )

    private fun origin(json: JsonObject) = KernelKeptOrigin(
        conversationId = json.string("conversationId"), messageId = json.string("messageId"), wasE2EE = json.boolean("wasE2EE"),
        conversationTitle = json.stringOrNull("conversationTitle"), conversationType = json.stringOrNull("conversationType"),
    )

    private fun instant(value: String): String = value.also { require(INSTANT.matches(it)) }

    private fun image(value: String): KernelKeptImage = KernelKeptImage(value.also { require(isStandardBase64(it)) })

    /** À la main : une expression régulière récursive épuiserait la pile sur une longue image. */
    private fun isStandardBase64(value: String): Boolean {
        val padding = value.length - value.trimEnd('=').length
        val digits = value.length - padding
        return value.length % 4 == 0 && padding <= 2 &&
            (0 until digits).all { value[it].let { c -> c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c == '+' || c == '/' } }
    }
}

private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0
private val JSON_NUMBER = Regex("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")

private fun objectOf(value: JsonElement?): JsonObject = requireNotNull(value as? JsonObject)

private fun JsonObject.present(key: String): JsonElement? = this[key]?.takeUnless { it is JsonNull }

private fun JsonObject.child(key: String): JsonObject = objectOf(present(key))
private fun JsonObject.childOrNull(key: String): JsonObject? = present(key)?.let(::objectOf)
private fun JsonObject.list(key: String): JsonArray = requireNotNull(present(key) as? JsonArray)
private fun JsonObject.listOrNull(key: String): JsonArray? = present(key)?.let { requireNotNull(it as? JsonArray) }

private fun JsonObject.stringOrNull(key: String): String? =
    present(key)?.let { value -> requireNotNull((value as? JsonPrimitive)?.takeIf { it.isString }).content }

private fun JsonObject.string(key: String): String = requireNotNull(stringOrNull(key))

private fun JsonObject.booleanOrNull(key: String): Boolean? = present(key)?.let { value ->
    val primitive = requireNotNull((value as? JsonPrimitive)?.takeUnless { it.isString })
    requireNotNull(primitive.content.toBooleanStrictOrNull())
}

private fun JsonObject.boolean(key: String): Boolean = requireNotNull(booleanOrNull(key))

private fun JsonObject.doubleOrNull(key: String): Double? = present(key)?.let { value ->
    val primitive = requireNotNull((value as? JsonPrimitive)?.takeUnless { it.isString })
    require(JSON_NUMBER.matches(primitive.content))
    primitive.content.toDouble().also { require(it.isFinite()) }
}

private fun JsonObject.double(key: String): Double = requireNotNull(doubleOrNull(key))

/** Un entier qu'un double porte sans perte, comme `z.int()`. */
private fun JsonObject.longOrNull(key: String): Long? = doubleOrNull(key)?.let { number ->
    require(number == truncate(number) && abs(number) <= MAX_SAFE_INTEGER)
    number.toLong()
}

private fun JsonObject.long(key: String): Long = requireNotNull(longOrNull(key))

private fun JsonObject.countOrNull(key: String): Long? = longOrNull(key)?.also { require(it >= 0) }
