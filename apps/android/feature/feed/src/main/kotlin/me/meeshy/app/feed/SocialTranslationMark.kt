package me.meeshy.app.feed

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.component.kit.MeeshyTranslationSheetActions
import me.meeshy.ui.component.kit.MeeshyTranslationSheetHost
import me.meeshy.ui.component.kit.TranslationActionMark
import me.meeshy.ui.component.kit.TranslationNewsAnnouncer
import me.meeshy.ui.component.viewer.ViewerDialog
import me.meeshy.ui.component.viewer.viewerDialogProperties

/** Les traductions sociales du compte, posées à la racine. Hors d'elle, ce qui est déjà là se montre et rien ne se demande. */
val LocalSocialTranslations: ProvidableCompositionLocal<SocialTranslations> =
    staticCompositionLocalOf { SocialTranslations(CoroutineScope(Dispatchers.Default)) }

/** Un contenu à l'écran : ce qu'il montre, et les gestes de sa marque. */
@Immutable
class SocialTranslationRow internal constructor(
    val content: TranslatableContent,
    val view: SocialTranslationView,
    private val translations: SocialTranslations,
    private val companions: List<TranslatableContent>,
) {
    val text: String get() = view.text

    /** La langue du texte montré, celle dans laquelle il se lit à voix haute (#26430). */
    val textLanguage: String? get() = view.language ?: content.originalLanguage

    /** Une marque paraît sous ce contenu. */
    val hasAction: Boolean get() = view.action != TranslationAction.None

    fun show(language: String?) = translations.show(content, language, companions)

    fun explore() = translations.openSheet(content, companions)
}

/**
 * Suit [content] tant qu'il est à l'écran. [companions] : les légendes et les voix qu'il porte, qui prennent la même langue.
 */
@Composable
fun rememberSocialTranslation(content: TranslatableContent, companions: List<TranslatableContent> = emptyList()): SocialTranslationRow {
    val translations = LocalSocialTranslations.current
    DisposableEffect(translations, content, companions) {
        val texts = listOf(content) + companions
        texts.forEach(translations::appear)
        onDispose { texts.forEach(translations::leave) }
    }
    val views = remember(translations, content, companions) { translations.views(content, companions) }
    val current = remember(translations, content, companions) { translations.view(content, companions) }
    val view by views.collectAsStateWithLifecycle(initialValue = current)
    return remember(translations, content, companions, view) { SocialTranslationRow(content, view, translations, companions) }
}

/** Le geste de traduction sous un texte ; l'appui long ouvre la feuille. [statusInk] : l'encre des états sur un média. */
@Composable
fun SocialTranslationMark(row: SocialTranslationRow, modifier: Modifier = Modifier, tint: Color? = null, statusInk: Color? = null) {
    TranslationActionMark(
        action = row.view.action,
        onToggle = row::show,
        modifier = modifier,
        tint = tint,
        statusInk = statusInk,
        onExplore = if (row.view.canExplore) row::explore else null,
    )
}

/**
 * La feuille des contenus sociaux, posée UNE fois à la racine. Elle a sa propre fenêtre : elle passe devant la feuille des
 * commentaires, le lecteur de réels et la galerie.
 */
@Composable
fun SocialTranslationSheet(translations: SocialTranslations = LocalSocialTranslations.current) {
    TranslationNewsAnnouncer(translations.news)
    val sheet by translations.sheet.collectAsStateWithLifecycle()
    val subject = sheet ?: return
    val laws = remember(translations, subject.content) { translations.sheetLaws(subject.content) }
    val law by laws.collectAsStateWithLifecycle(initialValue = null)
    val actions = remember(translations, subject, law) {
        MeeshyTranslationSheetActions(
            display = { language ->
                translations.show(subject.content, language, subject.companions)
                translations.closeSheet()
            },
            request = { language -> translations.show(subject.content, language, subject.companions) },
            changeSetting = { setting -> translations.changeSetting(setting, subject.content) },
            report = translations.incorrectReport(subject.content)?.let { report ->
                {
                    report()
                    translations.closeSheet()
                }
            },
        )
    }
    ViewerDialog(onDismissRequest = translations::closeSheet, properties = viewerDialogProperties(secure = false)) {
        Box(Modifier.fillMaxSize()) {
            MeeshyTranslationSheetHost(isOpen = true, law = law, actions = actions, onDismissRequest = translations::closeSheet)
        }
    }
}

/** Sert [translations] à tout l'arbre. */
@Composable
fun ProvideSocialTranslations(translations: SocialTranslations, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalSocialTranslations provides translations, content = content)
}
