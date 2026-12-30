import SwiftUI

/// **Le point d'entrée du processus : la langue de l'interface s'écrit AVANT
/// que l'application ne démarre** (#10804).
///
/// iOS fige la localisation du bundle dès le démarrage de `UIApplicationMain`,
/// mais `Locale.current` et les vues système (sélecteur de photos) relisent
/// `AppleLanguages` à la volée. Écrit dans `MeeshyApp.init()`, l'override
/// arrivait entre les deux : interface anglaise, dates et « Annuler » français
/// dans la même session. Écrit ici, les trois lisent la même langue.
@main
@MainActor
enum MeeshyLaunch {
    static func main() {
        // #10854 — AVANT toute session ou socket : sous XCTest, rien ne part.
        TestHarnessNetworkSeal.installIfUnderTestHarness()
        // #26891 — AVANT la première écriture de préférence : cette installation a-t-elle déjà servi ?
        // Tranché ici, et pas à la première fenêtre : un réveil en arrière-plan lit le jeton sans jamais en monter.
        ReinstalledSessionGate.noteLaunch()
        ReinstalledSessionGate().settle()
        // #11587 — le trousseau, le groupe d'app et le client REST du premier
        // écran se préparent pendant que UIKit monte la scène.
        LaunchPrefetch.start()
        UILanguageOverride.applyIfNeeded()
        // #13840 — le canvas du SDK peint le look d'un média par le peintre de l'app.
        ComposerLookPainterAdapter.install()
        MeeshyApp.main()
    }
}
