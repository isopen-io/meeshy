package me.meeshy.ui.accessibility

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.intl.LocaleList
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import java.util.Locale

/**
 * **La langue dans laquelle un contenu se lit à voix haute** (#26430, loi 8) : celle de ce qui est affiché, l'origine en
 * original, la langue servie en traduction. Sans elle, TalkBack lit l'arabe ou le japonais avec la voix de l'interface.
 * Elle ne porte que sur le texte du contenu, jamais sur ce qui l'entoure. Jumeau iOS : `SpokenVersion`.
 */
public object SpokenLanguage {

    /** L'étiquette à poser ; `null` quand la langue est inconnue, ou déjà celle de l'interface. */
    public fun tag(language: String?, locale: Locale): String? {
        val code = language?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val isKnown = Locale.forLanguageTag(code).language.let { it.isNotEmpty() && it != UNDETERMINED }
        return code.takeIf { isKnown && LanguageCodeNormalizer.normalizeForDedup(it) != LanguageCodeNormalizer.normalizeForDedup(locale.language) }
    }

    private const val UNDETERMINED = "und"
}

/** L'étiquette de langue du contenu en cours ; les textes riches la posent d'eux-mêmes. */
internal val LocalSpokenLanguageTag: ProvidableCompositionLocal<String?> = compositionLocalOf { null }

/** Le texte de [content] est écrit dans [language]. À poser autour du seul texte d'un contenu. */
@Composable
public fun ProvideSpokenLanguage(language: String?, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalSpokenLanguageTag provides rememberSpokenTag(language), content = content)
}

@Composable
public fun rememberSpokenTag(language: String?): String? {
    val locale = LocalConfiguration.current.locales[0]
    return remember(language, locale) { SpokenLanguage.tag(language, locale) }
}

/** Ce texte entier, à lire dans la langue de l'étiquette [tag]. */
public fun AnnotatedString.spokenIn(tag: String?): AnnotatedString {
    if (tag == null || isEmpty()) return this
    val source = this
    return buildAnnotatedString {
        append(source)
        addStyle(SpanStyle(localeList = LocaleList(tag)), 0, source.length)
    }
}

/** Un texte simple, à lire dans [language]. */
@Composable
public fun spokenText(text: String, language: String?): AnnotatedString {
    val tag = rememberSpokenTag(language)
    return remember(text, tag) { AnnotatedString(text).spokenIn(tag) }
}

/** Une phrase de l'interface qui cite [content] : lui seul prend sa langue. */
public fun spokenPhrase(phrase: String, content: String, tag: String?): AnnotatedString {
    val start = if (content.isEmpty()) -1 else phrase.lastIndexOf(content)
    if (tag == null || start < 0) return AnnotatedString(phrase)
    return buildAnnotatedString {
        append(phrase)
        addStyle(SpanStyle(localeList = LocaleList(tag)), start, start + content.length)
    }
}
