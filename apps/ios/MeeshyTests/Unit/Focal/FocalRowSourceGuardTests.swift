import XCTest
@testable import Meeshy

/// F-083 (WS-4) — gardes de source sur `Focal/Row/FocalRow.swift` (+
/// `FocalIdentityHeader.swift`) : les critères §7 qui ne se prouvent pas en
/// exécutant une assertion sur une valeur, mais en inspectant le CODE
/// (contrat §7 « R15 — aucun snapshot, aucun test de rendu » : la vraie
/// vérification visuelle reste au harnais UIHostingController de WS-11,
/// hors périmètre F-083 — ces gardes couvrent ce qui EST vérifiable sans
/// rendu réel).
final class FocalRowSourceGuardTests: XCTestCase {

    private func source(_ fileName: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Focal
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent("Meeshy/Features/Focal/Row/\(fileName)")
        return try String(contentsOf: url, encoding: .utf8)
    }

    /// `FocalRow.swift` et `FocalFocusChrome.swift` (le décor du message en focus,
    /// sorti de la rangée pour la cohésion) se lisent comme UNE unité : les
    /// gardes négatives balaient tout le code qui vient de la rangée.
    private func rowUnit() throws -> String {
        try source("FocalRow.swift") + "\n" + source("FocalFocusChrome.swift")
    }

    /// L'unité ENTIÈRE de la rangée : `FocalRow.swift`, toutes ses extensions
    /// `FocalRow+…` et le décor de focus. Pour COMPTER une lecture, une
    /// extension sœur ne doit pas pouvoir en cacher une seconde — `rowUnit()`
    /// ci-dessus ne lit que deux fichiers, ce qui suffit aux gardes négatives
    /// qui n'ont jamais compté que ces deux-là.
    private func fullRowUnit() throws -> String {
        try AppSourceGuard.unitURLs(
            "Meeshy/Features/Focal/Row/FocalRow.swift",
            alsoIncluding: ["Meeshy/Features/Focal/Row/FocalFocusChrome.swift"]
        )
        .map { try String(contentsOf: $0, encoding: .utf8) }
        .joined(separator: "\n")
    }

    // MARK: - « Aucune bulle nulle part »

    func test_focalRow_doesNotReferenceBubbleBackground() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertFalse(stripped.contains("BubbleBackground"), "FocalRow.swift ne doit référencer aucun fond de bulle")
    }

    func test_focalRow_doesNotReferenceBubbleStandardLayout() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertFalse(stripped.contains("BubbleStandardLayout"), "FocalRow.swift ne doit pas composer BubbleStandardLayout")
    }

    // MARK: - Aucun `@State` de langue (contrainte dure §WS-4)

    /// `FocalRow` lui-même ne porte AUCUN `@State` — la sélection de langue
    /// vient de `input`/`actions` (régression `b9a39c2c`).
    func test_focalRow_hasNoState() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertFalse(stripped.contains("@State"), "FocalRow.swift ne doit porter aucun @State — la langue vient de FocalRowInput/FocalRowActions")
    }

    // MARK: - Button(.plain), jamais .onTapGesture sur un CONTRÔLE

    /// `FocalIdentityHeader` porte le seul CONTRÔLE interactif de la rangée
    /// (ouverture de profil) — doit être un `Button` avec `.buttonStyle(.plain)`,
    /// jamais un `.onTapGesture` nu (avalé par le long-press du conteneur
    /// parent, `BubbleSwipeContainer`).
    func test_focalIdentityHeader_usesPlainButton_notBareTapGesture() throws {
        let stripped = AppSourceGuard.stripComments(try source("FocalIdentityHeader.swift"))
        XCTAssertTrue(stripped.contains("Button"), "FocalIdentityHeader.swift doit exposer un Button pour l'ouverture de profil")
        XCTAssertTrue(stripped.contains(".buttonStyle(.plain)"), "FocalIdentityHeader.swift doit utiliser Button(.plain)")
        XCTAssertFalse(stripped.contains(".onTapGesture"), "FocalIdentityHeader.swift ne doit pas utiliser .onTapGesture sur son contrôle")
    }

    // MARK: - « 1 rangée = 1 élément VoiceOver »

    func test_focalRow_combinesAccessibilityChildren() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertTrue(stripped.contains(".accessibilityElement(children: .combine)"))
    }

    func test_focalRow_usesSharedAccessibilityLabelComposer() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertTrue(
            stripped.contains("MessageAccessibilityLabelComposer.compose("),
            "FocalRow.swift doit réutiliser le composeur partagé (WS-1, F-080) — aucune seconde résolution du libellé VoiceOver"
        )
    }

    // MARK: - Le gate `.equatable()` ne se pose jamais sur `FocalRow` lui-même

    /// « Régression documentée du 2026-05-25 » (contrat §WS-4) : `FocalRow`
    /// ne doit PAS déclarer sa propre conformance `Equatable` — seule
    /// `EquatableFocalRow` (l'enveloppe) l'est.
    ///
    /// **La règle porte sur une TOPOLOGIE, pas sur un fichier.** L'enveloppe a
    /// quitté `FocalRow.swift` pour `EquatableFocalRow.swift` quand le budget
    /// de taille a imposé le découpage : la lire encore dans le fichier
    /// d'origine ne prouvait plus son absence de conformance, seulement son
    /// déménagement. Chaque moitié se lit donc là où elle vit — et `source(_:)`
    /// jette si le fichier de l'enveloppe disparaît, ce qui garde la seconde
    /// moitié aussi exigeante qu'avant.
    func test_focalRow_isNotItselfEquatable() throws {
        let row = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertFalse(
            row.contains("struct FocalRow: View, Equatable") || row.contains("struct FocalRow: Equatable"),
            "FocalRow ne doit pas porter sa propre conformance Equatable — le gate vit sur EquatableFocalRow"
        )

        let wrapper = AppSourceGuard.stripComments(try source("EquatableFocalRow.swift"))
        XCTAssertTrue(wrapper.contains("struct EquatableFocalRow"), "EquatableFocalRow doit exister (même topologie que EquatableMessageBubble)")
        XCTAssertTrue(
            wrapper.contains("lhs.row.input == rhs.row.input"),
            "EquatableFocalRow.== doit comparer row.input (FocalRowActions exclu, comme FocalRowInput l'exige)"
        )
    }

    // MARK: - Aucune police fixe (règle #9 du contrat, §8)

    func test_focalRow_neverUsesSystemFontDirectly() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertFalse(stripped.contains(".font(.system(size:"))
    }

    // MARK: - Script = lecture dense, Focal = lecture aérée, zéro perspective conditionnelle

    /// « Script = lecture dense, Focal = lecture aérée » (#25144) : la densité
    /// de la rangée plate pilote UNE chose, son RYTHME vertical, et `FocalRow`
    /// ne la lit qu'à UN endroit — `FocalMetrics.Rhythm.of(input.density)`.
    /// Jamais un effet visuel : RETRAIT FOCAL iOS (le pass de perspective est
    /// supprimé), une autre lecture de `input.density` dans `FocalRow.swift`
    /// serait un début de perspective conditionnelle réintroduite au mauvais
    /// endroit.
    func test_focalRow_readsItsDensityOnce_andOnlyForItsRhythm() throws {
        let stripped = AppSourceGuard.stripComments(try fullRowUnit())

        XCTAssertEqual(
            stripped.components(separatedBy: "input.density").count - 1, 1,
            "la rangée lit la densité à UN seul endroit : le rythme vertical de la rangée"
        )
        XCTAssertTrue(
            stripped.contains("FocalMetrics.Rhythm.of(input.density)"),
            "la rangée tient ses cotes verticales de la loi du rythme (`FocalMetrics.Rhythm`), pas d'un jugement local"
        )
    }

    /// …et ne retombe jamais sur les cotes de Script en dur : une marge lue sur
    /// `FocalMetrics.Row` rendrait Focal aussi dense que Script, sans qu'aucun
    /// rouge ne le dise (la rangée compile et se rend).
    func test_focalRow_neverReadsTheScriptCotesDirectly() throws {
        let stripped = AppSourceGuard.stripComments(try fullRowUnit())

        XCTAssertFalse(stripped.contains("FocalMetrics.Row.paddingVertical"), "la marge verticale vient de `rhythm.paddingVertical`")
        XCTAssertFalse(stripped.contains("FocalMetrics.Row.groupTopPadding"), "la respiration de tête de suite vient de `rhythm.groupTopPadding`")
    }

    func test_focalRow_neverAppliesVisualEffectOrScaleConditionally() throws {
        let stripped = AppSourceGuard.stripComments(try rowUnit())
        XCTAssertFalse(stripped.contains(".visualEffect"), "aucune perspective — le pass est retiré (2026-08-18), rien ne doit en repousser dans la rangée")
        XCTAssertFalse(stripped.contains(".scaleEffect"), "aucune échelle conditionnelle dans FocalRow — la rangée Script est plate par construction")
    }
}
