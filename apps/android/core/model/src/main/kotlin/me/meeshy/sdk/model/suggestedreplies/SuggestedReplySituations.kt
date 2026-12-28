package me.meeshy.sdk.model.suggestedreplies

/**
 * Le classifieur du PLANCHER (#22904), miroir de `packages/shared/utils/suggested-replies/situation.ts` : il reconnaît la
 * situation du dernier message reçu, par des règles et des lexiques, sans aucun modèle.
 *
 * 1. Le genre d'abord : un appel manqué, une position partagée.
 * 2. Le texte servi, dans la langue de ce texte : les règles du catalogue s'essaient dans l'ordre, la première qui convient
 *    gagne. Une question qu'aucune règle ne prend est une question fermée.
 * 3. Une langue hors catalogue ne lit que le rire (motifs et émojis, sans lexique).
 * 4. Une photo, une vidéo ou un sticker dont le texte ne dit rien : [SuggestedReplySituation.Media].
 *
 * `null` ⇒ le plancher se tait.
 */
public object SuggestedReplySituations {

    private val LAUGHTER: List<Regex> = SuggestedReplyCatalog.LAUGHTER_PATTERNS.map { Regex(it) }

    private val MEDIA_KINDS: Set<SuggestedReplyItemKind> =
        setOf(SuggestedReplyItemKind.Image, SuggestedReplyItemKind.Video, SuggestedReplyItemKind.Sticker)

    private val SENSITIVE_PHRASES: List<String> =
        SuggestedReplyCatalog.LANGUAGES.flatMap { SuggestedReplyCatalog.SENSITIVE[it].orEmpty() }

    public fun classify(text: String?, kind: SuggestedReplyItemKind, language: String?): SuggestedReplySituation? {
        if (kind == SuggestedReplyItemKind.MissedCall) return SuggestedReplySituation.MissedCall
        if (kind == SuggestedReplyItemKind.Location) return SuggestedReplySituation.Location
        val value = SuggestedReplyText.jsTrim(text.orEmpty())
        val catalogued = SuggestedReplyText.baseLanguage(language)?.takeIf { it in SuggestedReplyCatalog.LANGUAGES }
        val fromText = if (value.isNotEmpty()) classifyText(value, catalogued) else null
        return fromText ?: SuggestedReplySituation.Media.takeIf { kind in MEDIA_KINDS }
    }

    /** Le texte touche-t-il un sujet où l'on se tait (lu dans toutes les langues) ? */
    public fun isSensitive(text: String?): Boolean {
        val value = SuggestedReplyText.jsTrim(text.orEmpty())
        return value.isNotEmpty() && SuggestedReplyText.containsPhrase(SuggestedReplyText.tokens(value), SENSITIVE_PHRASES)
    }

    private fun classifyText(text: String, language: String?): SuggestedReplySituation? {
        val tokens = SuggestedReplyText.tokens(text)
        if (language == null) return SuggestedReplySituation.Laughter.takeIf { isLaughter(text, tokens, null) }
        val question = SuggestedReplyText.isQuestion(text)
        val rule = SuggestedReplyCatalog.RULES.firstOrNull { admits(it, text, tokens, language, question) }
        if (rule != null) return SuggestedReplySituation.fromWire(rule.situation)
        return SuggestedReplySituation.YesNoQuestion.takeIf { question }
    }

    private fun admits(
        rule: SuggestedReplyRule,
        text: String,
        tokens: List<String>,
        language: String,
        question: Boolean,
    ): Boolean {
        val maxTokens = rule.maxTokens
        return when {
            rule.question && !question -> false
            maxTokens != null && tokens.size > maxTokens -> false
            rule.situation == SuggestedReplySituation.Laughter.wire -> isLaughter(text, tokens, language)
            else -> SuggestedReplyText.containsPhrase(tokens, lexicon(rule.situation, language))
        }
    }

    private fun isLaughter(text: String, tokens: List<String>, language: String?): Boolean =
        SuggestedReplyCatalog.LAUGHTER_EMOJI.any { text.contains(it) } ||
            tokens.any { token -> LAUGHTER.any { it.containsMatchIn(token) } } ||
            (language != null && SuggestedReplyText.containsPhrase(tokens, lexicon(SuggestedReplySituation.Laughter.wire, language)))

    private fun lexicon(situation: String, language: String): List<String> =
        SuggestedReplyCatalog.LEXICON[situation]?.get(language).orEmpty()
}

/** Les phrases du plancher d'une situation, dans la langue de réponse ; vide hors catalogue ou sans situation. */
public object SuggestedReplyFloor {

    public fun of(situation: SuggestedReplySituation?, language: String?): List<SuggestedReply> {
        val base = SuggestedReplyText.baseLanguage(language)
        if (situation == null || base == null || base !in SuggestedReplyCatalog.LANGUAGES) return emptyList()
        return SuggestedReplyCatalog.PHRASES[situation.wire]?.get(base).orEmpty().mapNotNull { phrase ->
            SuggestedReplyStance.fromWire(phrase.stance)?.let { SuggestedReply(it, phrase.text) }
        }
    }
}
