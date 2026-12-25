import Foundation
import NaturalLanguage

/// Détection de langue sur l'appareil (stateless). Atome SDK : entrée opaque (texte) → langue et confiance.
/// Elle propose, elle n'étiquette jamais un contenu : `ComposeLanguageQuestion` décide quoi en faire.
public enum LanguageDetection {
    public static func dominant(in text: String) -> (language: String, confidence: Double)? {
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(text)
        guard let dominant = recognizer.dominantLanguage,
              let language = MeeshyUser.normalizeLanguageCode(dominant.rawValue) else { return nil }
        return (language, recognizer.languageHypotheses(withMaximum: 1)[dominant] ?? 0)
    }
}
