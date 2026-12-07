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

    /// Une fois le détail parti, la couleur de l'outil suffit : les boutons de
    /// la rangée ne portent plus de libellé permanent.
    func test_lesBoutonsDeLaRangee_neRepetentPasLeDetail() throws {
        let source = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Protections.swift")
        XCTAssertFalse(source.contains("\"composer.viewonce.label\""))
        XCTAssertFalse(source.contains("\"composer.blur.label\""))
        XCTAssertFalse(source.contains("Text(duration.label)"))
    }

    /// Sous « Réduire les animations », le détail disparaît sans animation et
    /// la minuterie part de la même constante.
    func test_laBande_disparaitApresLaDuree_sansAnimationSousReduceMotion() throws {
        let source = try Self.source("Meeshy/Features/Main/Components/ComposerProtectionNotice.swift")
        XCTAssertTrue(source.contains(".task(id: notice)"))
        XCTAssertTrue(source.contains("Task.sleep(for: ComposerProtectionNotice.displayDuration)"))
        XCTAssertTrue(source.contains("transaction.disablesAnimations = true"))
        XCTAssertTrue(source.contains("reduceMotion ? .identity"))
    }

    func test_laBande_estMonteeAuDessusDuChamp() throws {
        let layout = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Layout.swift")
        let fieldBand = try Self.source("Meeshy/Features/Main/Components/ComposerFieldBand.swift")
        XCTAssertTrue(fieldBand.contains("ComposerProtectionNoticeBand(armed: armed"),
                      "La bande au-dessus du champ porte le détail de protection.")
        guard let band = layout.range(of: "ComposerFieldBand("),
              let field = layout.range(of: "                        textInputField\n") else {
            return XCTFail("La bande du détail n'est pas montée dans la rangée du champ.")
        }
        XCTAssertTrue(band.lowerBound < field.lowerBound, "La bande se pose AU-DESSUS du champ.")
    }

    private static func source(_ relative: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: iosRoot.appendingPathComponent(relative), encoding: .utf8)
    }
}
