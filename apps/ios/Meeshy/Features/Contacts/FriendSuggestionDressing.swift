import Foundation
import MeeshySDK

/// Ce qu'une personne proposée DONNE À VOIR en plus de son nom (#21354) : sa teinte, ses langues, son pays.
/// Pure : la carte de la bande et la ligne de la vue Amis lisent la même règle.
nonisolated struct FriendSuggestionDressing: Equatable {
    /// Au-delà, les langues se résument en « +n ».
    static let shownLanguageLimit = 2

    /// La teinte de la personne, en hexadécimal : sa couleur d'accent servie, sinon la couleur calculée de son nom.
    let accentColor: String
    /// Les codes de langue à écrire, en majuscules, dans l'ordre servi.
    let shownLanguages: [String]
    let hiddenLanguageCount: Int
    /// Le pays, en majuscules, seulement quand il est servi (donc différent de celui du lecteur) et lisible.
    let countryCode: String?

    private let languageCodes: [String]

    init(suggestion: FriendSuggestion) {
        accentColor = Self.readableHex(suggestion.accentColor) ?? DynamicColorGenerator.colorForName(suggestion.name)
        languageCodes = Self.distinctCodes(suggestion.languages)
        shownLanguages = languageCodes.prefix(Self.shownLanguageLimit).map { $0.uppercased() }
        hiddenLanguageCount = max(0, languageCodes.count - Self.shownLanguageLimit)
        countryCode = Self.readableCountry(suggestion.countryCode)
    }

    var hasChips: Bool { !shownLanguages.isEmpty || flag != nil }

    /// Le drapeau du pays servi, ou `nil` quand il n'y a rien à montrer.
    var flag: String? {
        guard let countryCode else { return nil }
        let emoji = CountryFlag.emoji(for: countryCode)
        return emoji.isEmpty ? nil : emoji
    }

    /// « +2 », ou `nil` quand toutes les langues tiennent.
    var overflowLabel: String? {
        hiddenLanguageCount > 0 ? "+\(hiddenLanguageCount)" : nil
    }

    /// Le nom du pays dans la langue du lecteur — ce que VoiceOver dit à la place du drapeau.
    func countryName(locale: Locale = .current) -> String? {
        guard let countryCode, flag != nil else { return nil }
        return locale.localizedString(forRegionCode: countryCode) ?? countryCode
    }

    /// TOUTES les langues déclarées, nommées dans la langue du lecteur (celles que « +n » résume comprises).
    func languageNames(locale: Locale = .current) -> [String] {
        languageCodes.map { locale.localizedString(forLanguageCode: $0) ?? $0.uppercased() }
    }

    /// Ce que VoiceOver lit pour la personne : son nom, sa raison, ses langues, son pays.
    func spokenSummary(name: String, reason: String?, locale: Locale = .current) -> String {
        let names = languageNames(locale: locale)
        let languages = names.isEmpty ? nil : ListFormatter.localizedString(byJoining: names)
        return [name, reason, languages, countryName(locale: locale)]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
    }

    private static func distinctCodes(_ languages: [String]) -> [String] {
        languages.reduce(into: [String]()) { codes, raw in
            let code = raw.trimmingCharacters(in: .whitespaces).lowercased()
            guard !code.isEmpty, !codes.contains(code) else { return }
            codes.append(code)
        }
    }

    private static func readableCountry(_ raw: String?) -> String? {
        guard let code = raw?.uppercased(), code.count == 2, code.allSatisfy({ $0.isASCII && $0.isLetter }) else { return nil }
        return code
    }

    /// « RRGGBB » ou « #RRGGBB », sinon `nil` : une teinte illisible retombe sur la couleur du nom.
    private static func readableHex(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let digits = raw.hasPrefix("#") ? String(raw.dropFirst()) : raw
        guard digits.count == 6, digits.allSatisfy(\.isHexDigit) else { return nil }
        return digits
    }
}
