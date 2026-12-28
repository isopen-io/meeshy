package me.meeshy.sdk.model.suggestedreplies

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Le prompt d'un modèle local (#22906), miroir de `packages/shared/utils/suggested-replies/prompt.ts` : des instructions fixes
 * qui ne citent que la langue et la limite de mots, le fil entre deux délimiteurs, chaque texte tenu sur sa ligne et privé
 * de `<` et `>`, puis la lecture de la réponse TEXTE du modèle (un objet `{ replies }` ou un tableau, et rien d'autre).
 *
 * Les gabarits se remplissent LITTÉRALEMENT : un `$'` ou un `{LANGUAGE}` écrit dans un message reste ce qu'il est, il ne
 * devient ni un motif de remplacement ni une seconde langue, et ne fait pas sortir le texte de son délimiteur.
 */
public object SuggestedReplyPrompt {

    public fun languageName(language: String): String {
        val base = SuggestedReplyText.baseLanguage(language) ?: language
        return SuggestedReplyCatalog.LANGUAGE_NAMES[base] ?: "the language with code \"$base\""
    }

    public fun instructions(replyLanguage: String): String = SuggestedReplyCatalog.INSTRUCTIONS_TEMPLATE
        .replaceFirst(WORDS, SuggestedReplyCatalog.REPLY_WORDS.toString())
        .replaceFirst(LANGUAGE, languageName(replyLanguage))

    /** Mes exemples de ton (D11, #26783) précèdent la conversation dans leur propre bloc ; sans exemple, rien. */
    public fun prompt(context: SuggestedReplyContext, replyLanguage: String): String {
        val conversation = context.entries.joinToString("\n") { "${it.speaker}: ${line(it.text)}" }
        return styleBlock(context.styleExamples) + SuggestedReplyCatalog.PROMPT_TEMPLATE
            .replaceFirst(LANGUAGE, languageName(replyLanguage))
            .replaceFirst(CONVERSATION, conversation)
    }

    private fun styleBlock(examples: List<String>): String {
        if (examples.isEmpty()) return ""
        val lines = examples.joinToString("\n") { "- ${line(it)}" }
        return SuggestedReplyCatalog.STYLE_TEMPLATE.replaceFirst(STYLE, lines) + "\n"
    }

    public fun parse(raw: String): List<SuggestedReplyCandidate> {
        val start = raw.indexOfFirst { it == '[' || it == '{' }
        if (start < 0) return emptyList()
        val end = raw.lastIndexOf(if (raw[start] == '{') '}' else ']')
        if (end <= start) return emptyList()
        val parsed = try {
            Json.parseToJsonElement(raw.substring(start, end + 1))
        } catch (_: IllegalArgumentException) {
            return emptyList()
        }
        val list = when (parsed) {
            is JsonArray -> parsed
            is JsonObject -> parsed["replies"] as? JsonArray
            else -> null
        } ?: return emptyList()
        return list.mapNotNull { candidate(it) }
    }

    private const val LANGUAGE = "{LANGUAGE}"

    private const val WORDS = "{WORDS}"

    private const val CONVERSATION = "{CONVERSATION}"

    private const val STYLE = "{STYLE}"

    private fun line(text: String): String =
        SuggestedReplyText.jsTrim(SuggestedReplyText.collapseWhitespace(text).replace('<', ' ').replace('>', ' '))

    private fun candidate(element: JsonElement): SuggestedReplyCandidate? = when (element) {
        is JsonObject -> SuggestedReplyCandidate(stance = element.string("stance"), text = element.string("text"))
        is JsonArray -> SuggestedReplyCandidate(stance = null, text = null)
        else -> null
    }

    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
}
