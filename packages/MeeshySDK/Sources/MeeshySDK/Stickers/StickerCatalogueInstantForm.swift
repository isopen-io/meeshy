import Foundation

// MARK: - Une heure s'écrit dans la FORME de son dessin (#23607)
//
// « Dix-neuf / heures / moins le quart », « Il est 16 / h30! » : ces dessins
// n'écrivent pas l'heure en chiffres nus. Le relevé y a lu un GABARIT — où
// vont les morceaux de l'heure — et la ligne le réécrit avec l'heure saisie.
//
// Miroir de `CatalogueInstantForm` et `catalogueInstantTimeTokens()`
// (`packages/shared/types/sticker-catalogue-instants.ts`).

/// La forme d'une ligne qui écrit une heure. Jetons : `{h}` (16), `{hh}` (02),
/// `{mm}` (30), `{heure}` / `{Heure}` (dix-neuf), `{heures}` (heure, heures, ou
/// rien après midi et minuit), `{minutes}` / `{Minutes}` (et quart, pile…).
public struct StickerCatalogueInstantForm: Decodable, Equatable, Sendable {
    public let template: String
    /// L'heure que le dessin écrit : la valeur par défaut de l'emplacement.
    public let value: String

    public init(template: String, value: String) {
        self.template = template
        self.value = value
    }

    /// Ce que la forme écrit pour cette valeur ; `nil` si la valeur n'est pas une heure.
    public func text(for value: String) -> String? {
        guard let time = StickerCatalogueInstantClock.time(in: value) else { return nil }
        let tokens = Self.tokens(for: time)
        let filled = tokens.reduce(template) { written, token in
            written.replacingOccurrences(of: "{\(token.key)}", with: token.value)
        }
        return filled.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// Les morceaux d'une heure, en chiffres et en toutes lettres (français). Les
    /// quarts et la demie se disent ; « moins le quart » passe à l'heure suivante.
    public static func tokens(for time: StickerCatalogueInstantClock.Time) -> [String: String] {
        let spoken = time.minutes == 45 ? (time.hours + 1) % 24 : time.hours
        let noon = spoken == 0 || spoken == 12
        let heure = spoken == 0 ? "minuit" : spoken == 12 ? "midi" : number(spoken)
        let heures = noon ? "" : spoken == 1 ? "heure" : "heures"
        let minutes: String = switch time.minutes {
        case 0: "pile"
        case 15: "et quart"
        case 30: noon ? "et demi" : "et demie"
        case 45: "moins le quart"
        default: number(time.minutes)
        }
        return [
            "h": String(time.hours),
            "hh": String(format: "%02d", time.hours),
            "mm": String(format: "%02d", time.minutes),
            "heure": heure,
            "Heure": capitalized(heure),
            "heures": heures,
            "minutes": minutes,
            "Minutes": capitalized(minutes),
        ]
    }

    static let units = [
        "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf",
        "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf",
    ]
    static let tens = ["", "", "vingt", "trente", "quarante", "cinquante"]

    /// Un nombre de 0 à 59 en toutes lettres, au féminin (« une heure », « vingt et une »).
    static func number(_ n: Int) -> String {
        let masculine: String = if n < 20 {
            units[n]
        } else if n % 10 == 0 {
            tens[n / 10]
        } else {
            tens[n / 10] + (n % 10 == 1 ? " et un" : "-" + units[n % 10])
        }
        guard masculine == "un" || masculine.hasSuffix(" un") || masculine.hasSuffix("-un") else { return masculine }
        return masculine + "e"
    }

    static func capitalized(_ word: String) -> String {
        guard let first = word.first else { return word }
        return first.uppercased() + word.dropFirst()
    }
}
