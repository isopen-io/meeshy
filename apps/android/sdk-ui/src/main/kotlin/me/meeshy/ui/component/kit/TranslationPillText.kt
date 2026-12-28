package me.meeshy.ui.component.kit

import android.content.Context
import me.meeshy.sdk.translation.TranslationAnnouncement
import me.meeshy.ui.R

/** Après « Traduction incorrecte ». */
public fun translationReportedText(context: Context): String = context.getString(R.string.kit_translation_pill_reported)

/** « Traduction en anglais prête » ; sans langue, plusieurs traductions à la fois. */
public fun translationPillText(context: Context, tone: TranslationAnnouncement.Tone, language: String?, count: Int): String {
    val resources = context.resources
    if (language == null) {
        val many = if (tone == TranslationAnnouncement.Tone.ERROR) R.string.kit_translation_pill_many_failed else R.string.kit_translation_pill_many_ready
        return resources.getString(many, count)
    }
    val name = MeeshyTranslationSheetMetrics.spokenLanguage(language, resources.configuration.locales[0])
    return resources.getString(
        when (tone) {
            TranslationAnnouncement.Tone.SUCCESS -> R.string.kit_translation_pill_ready
            TranslationAnnouncement.Tone.WARNING -> R.string.kit_translation_pill_partial
            TranslationAnnouncement.Tone.ERROR -> R.string.kit_translation_pill_failed
        },
        name,
    )
}
