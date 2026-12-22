import SwiftUI

/// L'encre d'alerte des portes d'accès (#25800) : `error` sur fond sombre,
/// `errorInk` sur fond clair, où `error` ne tient que 2,77:1. Un seul site pour
/// les champs, les messages d'erreur et la jauge du mot de passe.
nonisolated enum AuthInk {
    static func errorHex(isDark: Bool) -> String {
        isDark ? MeeshyColors.errorHex : MeeshyColors.errorInkHex
    }

    static func error(isDark: Bool) -> Color {
        isDark ? MeeshyColors.error : MeeshyColors.errorInk
    }
}
