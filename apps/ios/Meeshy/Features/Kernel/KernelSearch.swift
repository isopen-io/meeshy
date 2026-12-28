import MeeshyUI
import SwiftUI

/// **Chercher dans le Kernel ouvert** (#26246) : par le nom, parmi ce que le code a déjà déchiffré en mémoire. Rien ne
/// part au serveur, et le texte s'efface avec le Kernel.
struct KernelSearch {
    let words: ComposerContactQuery
    let nothing: (Int) -> ComposerPanelNothingFound

    static var prompt: String {
        String(localized: "kernel.search", defaultValue: "Chercher dans le Kernel", bundle: .main)
    }

    static func found(_ entries: [KernelEntry], words: ComposerContactQuery) -> [KernelEntry] {
        words.isEmpty ? entries : entries.filter { words.matches([$0.manifest.shownName]) }
    }
}
