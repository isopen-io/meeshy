package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.model.LanguageData

/**
 * La langue qu'une conversation retient (#26727) : on écrit à quelqu'un dans la langue qu'on lui écrivait déjà.
 *
 * Miroir de `packages/shared/utils/compose-language-memory.ts`, qui fait foi ; vecteurs
 * `fixtures/reading-modes/compose-language-memory.vectors.json`. Quatre rangs : la décision de l'auteur pour ce
 * brouillon (pastille, ou réponse à la question d'envoi), le brouillon repris, la dernière langue écrite dans la
 * conversation, la langue de l'interface. La question d'envoi ([ComposeLanguageQuestion]) compare le texte à la langue
 * rendue ici. Hors d'une conversation, `remembered` reste `null` et l'interface garde son rang.
 */
object ComposeLanguageMemory {
    const val FALLBACK = "fr"

    enum class Source(val wire: String) { CHOSEN("chosen"), DRAFT("draft"), CONVERSATION("conversation"), INTERFACE("interface") }

    data class Resolved(val language: String, val source: Source)

    /** La langue qui part, et le rang qui la donne ; un code hors catalogue cède au rang suivant. */
    fun resolve(chosen: String?, draft: String?, remembered: String?, interfaceLanguage: String?): Resolved =
        sequenceOf(Source.CHOSEN to chosen, Source.DRAFT to draft, Source.CONVERSATION to remembered)
            .firstNotNullOfOrNull { (source, code) -> known(code)?.let { Resolved(it, source) } }
            ?: Resolved(known(interfaceLanguage) ?: FALLBACK, Source.INTERFACE)

    /** Ce que la conversation retient une fois ce texte parti. Un envoi sans texte ne dit rien d'une langue. */
    fun remember(text: String, sent: String?, remembered: String?): String? {
        val before = known(remembered)
        return if (text.isBlank()) before else known(sent) ?: before
    }

    private fun known(code: String?): String? = LanguageCodeNormalizer.normalize(code)?.takeIf { it in LanguageData.supportedCodeSet }
}
