import Foundation
import MeeshySDK

extension LanguageDisplay {

    /// Le drapeau d'une langue, sinon son code en capitales ; `?` quand il n'y a aucun code à dire.
    ///
    /// Deux tables, dans cet ordre : `LanguageDisplay` porte 41 langues, `LanguageData` 78, dont le wolof, le yoruba ou
    /// l'ourdou. Un code régional, qu'aucune n'indexe, se sert sous sa base.
    public static func flag(for code: String) -> String {
        if let flag = known(code) { return flag }
        if let base = MeeshyUser.normalizeLanguageCode(code), let flag = known(base) { return flag }
        let written = code.trimmingCharacters(in: .whitespacesAndNewlines)
        return written.isEmpty ? "?" : written.uppercased()
    }

    private static func known(_ code: String) -> String? {
        from(code: code)?.flag ?? LanguageData.info(for: code.lowercased())?.flag
    }
}
