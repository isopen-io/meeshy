import XCTest
import MeeshySDK
@testable import Meeshy

/// **Loi 12 de la barre de saisie** (#22489) : le détail d'une protection
/// armée s'affiche quelques secondes dans la bande au-dessus du champ, puis
/// seule la couleur de l'outil dit qu'elle est armée.
@MainActor
final class ComposerProtectionNoticeTests: XCTestCase {

    private func armed(_ ephemeral: EphemeralChoice? = nil, blurred: Bool = false, viewOnce: Bool = false) -> ComposerArmedProtections {
        ComposerArmedProtections(ephemeral: ephemeral, blurred: blurred, viewOnce: viewOnce)
    }

    func test_armerLEphemere_annonceSonDetail() {
        let notice = ComposerProtectionNotice.announcing(from: armed(), to: armed(.afterRead))
        XCTAssertEqual(notice?.protection, .ephemeral)
        XCTAssertTrue(notice?.text.contains(EphemeralChoiceCopy.chipLabel(.afterRead)) == true)
    }

    func test_changerLaDureeDeLEphemere_reannonce() {
        let notice = ComposerProtectionNotice.announcing(from: armed(.afterRead), to: armed(.duration(.oneHour)))
        XCTAssertEqual(notice?.protection, .ephemeral)
        XCTAssertTrue(notice?.text.contains(EphemeralDuration.oneHour.displayLabel) == true)
    }

    func test_armerLaVueUnique_annonceLaVueUnique() {
        XCTAssertEqual(ComposerProtectionNotice.announcing(from: armed(), to: armed(viewOnce: true))?.protection, .viewOnce)
    }

    /// Flou et vue unique s'excluent : passer de l'un à l'autre annonce celui
    /// qui s'ARME, jamais celui qui s'éteint.
    func test_basculerDuFlouALaVueUnique_annonceLaVueUnique() {
        let notice = ComposerProtectionNotice.announcing(from: armed(blurred: true), to: armed(viewOnce: true))
        XCTAssertEqual(notice?.protection, .viewOnce)
    }

    func test_armerLeFlou_annonceLeFlou() {
        XCTAssertEqual(ComposerProtectionNotice.announcing(from: armed(), to: armed(blurred: true))?.protection, .blurred)
    }

    func test_desarmer_retireLeDetail() {
        XCTAssertNil(ComposerProtectionNotice.announcing(from: armed(.afterRead), to: armed()))
        XCTAssertNil(ComposerProtectionNotice.announcing(from: armed(viewOnce: true), to: armed()))
    }

    func test_etatInchange_nAnnonceRien() {
        XCTAssertNil(ComposerProtectionNotice.announcing(from: armed(.afterRead, blurred: true), to: armed(.afterRead, blurred: true)))
    }

    /// « Quelques secondes » : assez pour être lu, jamais permanent.
    func test_dureeDAffichage_quelquesSecondes() {
        XCTAssertEqual(ComposerProtectionNotice.displayDuration, .seconds(3))
    }

    /// Écran 5 de la planche : « s'efface dans 3 s » à côté du détail, qui
    /// décompte jusqu'à son départ.
    func test_decompte_partDeLaDureeEtDescendSeconde_parSeconde() {
        XCTAssertEqual(ComposerProtectionNotice.secondsLeft(after: .zero), 3)
        XCTAssertEqual(ComposerProtectionNotice.secondsLeft(after: .milliseconds(1_200)), 2)
        XCTAssertEqual(ComposerProtectionNotice.secondsLeft(after: .seconds(2)), 1)
        XCTAssertEqual(ComposerProtectionNotice.secondsLeft(after: .seconds(5)), 0)
    }

    func test_decompte_libelle_porteLesSecondesRestantes() {
        let three = ComposerProtectionNotice.countdownText(secondsLeft: 3)
        XCTAssertTrue(three.contains("3"))
        XCTAssertNotEqual(three, ComposerProtectionNotice.countdownText(secondsLeft: 2))
    }

    /// Une fois le détail parti, la couleur de l'outil suffit : les boutons de
    /// la rangée ne portent plus de libellé permanent.
    func test_lesBoutonsDeLaRangee_neRepetentPasLeDetail() throws {
        let source = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Protections.swift")
        XCTAssertFalse(source.contains("\"composer.viewonce.label\""))
        XCTAssertFalse(source.contains("\"composer.blur.label\""))
        XCTAssertFalse(source.contains("Text(duration.label)"))
    }

    /// Sous « Réduire les animations », le détail part en fondu (décision 1 du
    /// 2026-12-07, le kit décide) et la minuterie part de la même constante.
    func test_laBande_disparaitApresLaDuree_enFonduSousReduceMotion() throws {
        let source = try Self.source("Meeshy/Features/Main/Components/ComposerProtectionNotice.swift")
        let band = try Self.source("Meeshy/Features/Main/Components/ComposerFieldBand.swift")
        XCTAssertTrue(source.contains(".task(id: notice)"))
        XCTAssertTrue(source.contains("Task.sleep(for: ComposerProtectionNotice.displayDuration)"))
        XCTAssertTrue(source.contains("MeeshyMotion.animation(.rise, reduce: reduceMotion)"))
        XCTAssertTrue(band.contains("MeeshyMotion.animation(.rise, reduce: still)"))
        XCTAssertTrue(band.contains("still ? .opacity"))
    }

    func test_laBande_portesLeDetail_auDessusDeLaLigne() throws {
        let layout = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        let fieldBand = try Self.source("Meeshy/Features/Main/Components/ComposerFieldBand.swift")
        XCTAssertTrue(fieldBand.contains("ComposerProtectionNoticeTimer(armed: armed"),
                      "La bande unique porte le détail de protection.")
        guard let band = layout.range(of: "ComposerFieldBand("),
              let line = layout.range(of: "            composerRow\n") else {
            return XCTFail("La bande du détail n'est pas montée.")
        }
        XCTAssertTrue(band.lowerBound < line.lowerBound, "Le détail s'affiche au-dessus de la ligne, à la place des options de la baguette.")
    }

    private static func source(_ relative: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: iosRoot.appendingPathComponent(relative), encoding: .utf8)
    }
}
