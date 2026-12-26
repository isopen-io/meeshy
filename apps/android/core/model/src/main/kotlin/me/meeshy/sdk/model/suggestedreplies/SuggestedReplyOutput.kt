package me.meeshy.sdk.model.suggestedreplies

import java.util.regex.Pattern

/**
 * La loi de sortie (#22903), miroir de `packages/shared/utils/suggested-replies/output.ts` : ce qu'un moteur propose n'est
 * montré qu'une fois nettoyé et vérifié — posture connue, au plus [SuggestedReplyCatalog.REPLY_CHARS] unités UTF-16 et
 * [SuggestedReplyCatalog.REPLY_WORDS] mots, aucun chiffre (arabes-indiens compris), lien, domaine ou mot bloqué, l'écriture
 * de la langue de réponse, et pas l'écho du message reçu. Puis au plus trois réponses distinctes, complétées par le plancher,
 * jamais toutes positives quand le plancher a de quoi équilibrer ; moins de deux ⇒ `null`.
 */
public object SuggestedReplyOutput {

    private val DIGIT = Regex("[0-9\\u0660-\\u0669\\u06f0-\\u06f9]")

    // `/…/i` sans drapeau `u` ne plie que l'ASCII : CASE_INSENSITIVE sans UNICODE_CASE, pas RegexOption.IGNORE_CASE.
    private val LINK: Pattern = Pattern.compile("https?://|www\\.|[@#]", Pattern.CASE_INSENSITIVE)

    private val DOMAIN: Pattern = Pattern.compile(
        "[a-z0-9-]+\\.(?:com|net|org|fr|io|me|co|de|es|it|pt|br|uk|info|app|ly|gl|xyz|be|ch|ca)(?![a-z])",
        Pattern.CASE_INSENSITIVE,
    )

    private val ARABIC = Regex("[\\u0600-\\u06ff\\u0750-\\u077f\\u08a0-\\u08ff]")

    private val LATIN = Regex("[A-Za-z\\u00c0-\\u024f]")

    private val CJK = Regex("[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af]")

    private val LETTER = Regex("\\p{L}")

    private val WRAPPING_QUOTES: Set<Char> = setOf('"', '\'', '\u201C', '\u201D', '\u00AB', '\u00BB', '\u2018', '\u2019')

    private val LATIN_LANGUAGES: Set<String> = setOf("fr", "en", "es", "de", "pt", "it")

    private val BLOCKED: List<String> = SuggestedReplyCatalog.LANGUAGES.flatMap { SuggestedReplyCatalog.BLOCKED[it].orEmpty() }

    private const val MAX_REPLIES = 3

    private const val ECHO_SHARE = 0.8

    public fun clean(text: String): String = SuggestedReplyText.jsTrim(
        SuggestedReplyText.collapseWhitespace(text).trim { it in WRAPPING_QUOTES || SuggestedReplyText.isJsWhitespace(it) },
    )

    public fun acceptCandidate(candidate: SuggestedReplyCandidate, replyLanguage: String, incomingText: String?): SuggestedReply? {
        val stance = SuggestedReplyStance.fromWire(candidate.stance) ?: return null
        val text = clean(candidate.text.orEmpty())
        val language = SuggestedReplyText.baseLanguage(replyLanguage) ?: replyLanguage
        val refused = text.isEmpty() || text.length > SuggestedReplyCatalog.REPLY_CHARS ||
            text.split(' ').size > SuggestedReplyCatalog.REPLY_WORDS ||
            (!LETTER.containsMatchIn(text) && !hasSymbol(text)) ||
            DIGIT.containsMatchIn(text) || LINK.matcher(text).find() || DOMAIN.matcher(text).find() ||
            !fitsScript(text, language) ||
            SuggestedReplyText.containsPhrase(SuggestedReplyText.tokens(text), BLOCKED) ||
            isEcho(text, SuggestedReplyText.tokens(incomingText.orEmpty()))
        return if (refused) null else SuggestedReply(stance, text)
    }

    public fun accept(
        candidates: List<SuggestedReplyCandidate>,
        replyLanguage: String,
        incomingText: String?,
        floor: List<SuggestedReply>,
    ): List<SuggestedReply>? {
        val kept = mutableListOf<SuggestedReply>()
        val seen = mutableSetOf<String>()
        val keep: (SuggestedReply) -> Unit = { reply ->
            val key = identity(reply.text)
            if (kept.size < MAX_REPLIES && key !in seen) {
                seen += key
                kept += reply
            }
        }
        candidates.mapNotNull { acceptCandidate(it, replyLanguage, incomingText) }.forEach(keep)
        floor.forEach(keep)
        if (kept.size < 2) return null
        if (kept.all { it.stance == SuggestedReplyStance.Positive }) {
            floor.firstOrNull { it.stance != SuggestedReplyStance.Positive && identity(it.text) !in seen }
                ?.let { kept[kept.lastIndex] = it }
        }
        return kept.toList()
    }

    private fun hasSymbol(text: String): Boolean = text.codePoints().anyMatch { it >= 0x2600 }

    private fun fitsScript(text: String, language: String): Boolean = when {
        language == "ar" -> !LATIN.containsMatchIn(text) && (ARABIC.containsMatchIn(text) || !LETTER.containsMatchIn(text))
        language in LATIN_LANGUAGES -> !ARABIC.containsMatchIn(text) && !CJK.containsMatchIn(text)
        else -> true
    }

    private fun identity(text: String): String = SuggestedReplyText.tokens(text).joinToString(" ").ifEmpty { text }

    private fun isEcho(text: String, incoming: List<String>): Boolean {
        val tokens = SuggestedReplyText.tokens(text)
        if (tokens.isEmpty() || incoming.isEmpty()) return false
        if (tokens.joinToString(" ") == incoming.joinToString(" ")) return true
        if (tokens.size < 4) return false
        val known = incoming.toSet()
        return tokens.count { it in known }.toDouble() / tokens.size >= ECHO_SHARE
    }
}
