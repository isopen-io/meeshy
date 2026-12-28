package me.meeshy.core.kernel

import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.sdk.model.MimeTypeResolver

/**
 * La loi de nom du Kernel (#26578, miroir de `KernelIncomingName` et `KernelManifest.shownName` d'iOS) : un nom qu'une app a
 * fabriqué ne se montre pas et ne se scelle plus, un nom choisi ne se remplace jamais. Cas communs :
 * `packages/shared/fixtures/kernel-names.vectors.json`.
 */
public object KernelNameLaw {
    private const val UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
    private const val UUID_LENGTH = 36
    private val ANY_CASE = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)

    /** Les portes d'import d'iOS (`ImportedCopyName`) : le nom choisi suit. */
    private val COPY = Regex("^(?:(?:file|composer_file|composer_sound|comment|paste|drop)_${UUID}_)+(?=.)", ANY_CASE)
    private val WHOLE_UUID = Regex(UUID, ANY_CASE)
    private val IDENTIFIER = Regex("$UUID|[0-9a-f]{24,}", ANY_CASE)
    private val NAMED = Regex("(.+)\\.([^.\\s/]+)", RegexOption.DOT_MATCHES_ALL)

    /** L'extension que l'iPhone écrit pour ces types ; les autres viennent de [MimeTypeResolver]. */
    private val AS_ON_IPHONE = mapOf(
        "image/jpeg" to "jpeg", "image/heif" to "heif", "image/avif" to "avif",
        "audio/x-m4a" to "m4a", "audio/aac" to "aac", "audio/webm" to "webm",
    )

    private class Parts(val stem: String, val extension: String)

    private fun split(name: String): Parts =
        NAMED.matchEntire(name)?.destructured?.let { (stem, extension) -> Parts(stem, extension) } ?: Parts(name, "")

    /** Le nom qu'une personne a choisi ; `null` : une app l'a fabriqué. Un document garde le mot qui précède son identifiant. */
    public fun chosen(name: String, mimeType: String): String? {
        val own = COPY.replace(name, "")
        val stem = split(own).stem
        if (stem.isEmpty() || IDENTIFIER.matches(stem)) return null
        val endsWithUuid = WHOLE_UUID.matches(stem.takeLast(UUID_LENGTH))
        return own.takeIf { !endsWithUuid || KernelCategory.inferred(mimeType) == KernelCategory.DOCUMENT }
    }

    /** Le nom montré, et celui sous lequel une copie part. [untitled] : le mot du genre et l'instant, chez l'hôte. */
    public fun shown(name: String, mimeType: String, untitled: (KernelCategory) -> String): String =
        chosen(name, mimeType) ?: made(untitled(KernelCategory.inferred(mimeType)), name) { preferredExtension(mimeType) }

    /** [words] sous l'extension du nom technique qu'il remplace, sinon [preferred]. */
    internal fun made(words: String, technical: String, preferred: () -> String?): String =
        joined(words, split(technical).extension.ifEmpty { preferred().orEmpty() })

    /** Le même nom, numéroté avant son extension s'il est pris (#26139). Une extension porte une lettre : des secondes n'en sont pas une. */
    public fun free(name: String, taken: Set<String>): String {
        if (name !in taken) return name
        val parts = split(name).takeIf { it.extension.any(Char::isLetter) } ?: Parts(name, "")
        return generateSequence(2) { it + 1 }.map { joined("${parts.stem} ($it)", parts.extension) }.first { it !in taken }
    }

    private fun preferredExtension(mimeType: String): String? {
        val essence = mimeType.substringBefore(';').trim().lowercase()
        return AS_ON_IPHONE[essence] ?: MimeTypeResolver.preferredExtensionForMime(essence)
    }

    private fun joined(stem: String, extension: String): String = if (extension.isEmpty()) stem else "$stem.$extension"
}

/** Le nom d'une pièce d'un message gardé, s'il a été choisi par une personne. */
public val KernelKeptPiece.chosenName: String? get() = name?.let { KernelNameLaw.chosen(it, mimeType) }

/** Le nom qu'un message d'échec peut dire du média demandé : celui que la personne connaît, ou rien. */
public val KernelKeepRequest.chosenName: String?
    get() = name?.trim()?.let { KernelNameLaw.chosen(it, MimeTypeResolver.resolve(mimeType, it)) }
