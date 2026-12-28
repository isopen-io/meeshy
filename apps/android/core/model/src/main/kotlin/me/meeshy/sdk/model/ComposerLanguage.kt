package me.meeshy.sdk.model

import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.translation.TranslationDisplaySettings

/**
 * La langue dans laquelle un contenu créé part (#26317), partout où l'auteur n'en a pas choisi une autre ; dans une
 * conversation, la dernière langue qu'on y a écrite passe devant elle ([ComposerLanguageState], #26727).
 */
public object ComposerLanguage {

    /** Tant que l'application n'a pas dit sa langue. */
    public val DEFAULT: String = LanguageResolver.FALLBACK_LANGUAGE

    /** La langue de l'interface : ni la langue de contenu du profil, ni une détection. */
    public fun current(): String = resolve(TranslationDisplaySettings.interfaceLanguage.value)

    public fun resolve(interfaceLanguage: String?): String =
        LanguageCodeNormalizer.normalize(interfaceLanguage)?.takeIf { it in LanguageData.supportedCodeSet } ?: DEFAULT

    /** Le drapeau de [code] au catalogue, sinon son code en capitales. */
    public fun flag(code: String): String = LanguageData.info(code)?.flag ?: code.uppercase()
}
