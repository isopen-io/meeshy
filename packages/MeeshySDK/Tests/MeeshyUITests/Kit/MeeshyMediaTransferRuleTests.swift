import XCTest
@testable import MeeshyUI

/// #25407 — règle 9 : l'état d'un média se lit SUR son bouton, et un seul
/// contrôle est monté à la fois (à télécharger → progression → lecture ou
/// réessayer).
final class MeeshyMediaTransferRuleTests: XCTestCase {

    func test_face_mediaDistant_monteTelechargerAvecSaLegende() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .remote, isPlayable: true, caption: "2,4 Mo"),
                       .download(caption: "2,4 Mo"))
    }

    func test_face_telechargementEnCours_monteLAnneauSeul() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .downloading(progress: 0.4), isPlayable: true, caption: "2,4 Mo"),
                       .progress(fraction: 0.4))
    }

    func test_face_progressionInconnue_monteUnAnneauIndetermine() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .downloading(progress: nil), isPlayable: false, caption: nil),
                       .progress(fraction: nil))
    }

    func test_face_progressionHorsBornes_estBornee() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .downloading(progress: 1.7), isPlayable: true, caption: nil),
                       .progress(fraction: 1))
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .downloading(progress: -1), isPlayable: true, caption: nil),
                       .progress(fraction: 0))
    }

    func test_face_mediaPretQuiSeJoue_monteLaLectureAvecSaLegende() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .ready, isPlayable: true, caption: "0:34 · 410 Ko"),
                       .play(caption: "0:34 · 410 Ko", isPlaying: false))
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .ready, isPlayable: true, isPlaying: true, caption: nil),
                       .play(caption: nil, isPlaying: true))
    }

    func test_face_mediaPretQuiNeSeJouePas_neMonteRien() {
        XCTAssertNil(MeeshyMediaTransferRule.face(for: .ready, isPlayable: false, caption: "2,4 Mo"))
    }

    func test_face_echec_monteReessayerAvecSaLegende() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .failed, isPlayable: false, caption: "2,4 Mo"),
                       .retry(caption: "2,4 Mo"))
    }

    func test_face_legendeVide_estAbsente() {
        XCTAssertEqual(MeeshyMediaTransferRule.face(for: .remote, isPlayable: true, caption: ""),
                       .download(caption: nil))
    }

    func test_caption_joinsLesPartiesNonVidesParUnPointMedian() {
        XCTAssertEqual(MeeshyMediaTransferRule.caption(["0:34", nil, "", "410 Ko"]), "0:34 · 410 Ko")
        XCTAssertNil(MeeshyMediaTransferRule.caption([nil, ""]))
    }

    func test_action_chaqueVisageDeclencheSonGeste() {
        XCTAssertEqual(MeeshyMediaTransferRule.action(for: .download(caption: nil)), .download)
        XCTAssertEqual(MeeshyMediaTransferRule.action(for: .progress(fraction: 0.2)), .cancel)
        XCTAssertEqual(MeeshyMediaTransferRule.action(for: .play(caption: nil, isPlaying: false)), .play)
        XCTAssertEqual(MeeshyMediaTransferRule.action(for: .retry(caption: nil)), .retry)
    }

    func test_controle_neRedessineAucunIndicateurEtNeSuperposeRien() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let code = try String(contentsOf: root.appendingPathComponent(
            "Sources/MeeshyUI/Kit/MeeshyMediaTransferControl.swift"), encoding: .utf8)
        XCTAssertFalse(code.contains("ProgressView("), "la progression passe par MeeshyProgressRing")
        XCTAssertFalse(code.contains(".opacity(0"), "un visage qui ne sert plus est démonté, jamais caché")
        XCTAssertFalse(code.contains(".hidden()"), "un visage qui ne sert plus est démonté, jamais caché")
        XCTAssertTrue(code.contains(".id(MeeshyMediaTransferRule.action(for: face))"), "chaque visage a sa propre identité : l'ancien est démonté")
        XCTAssertTrue(code.contains("MeeshyMediaTransferRule.face("))
        XCTAssertTrue(code.contains(".meeshyMotion(.rise"))
    }
}
