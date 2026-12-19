import XCTest
@testable import Meeshy

/// #24364 — l'autorisation de transcrire sa voix ne surgit jamais hors contexte. Quand c'est
/// l'AUTRE qui lit les sous-titres, la demande passe d'abord par LA PLAQUE de l'appel ; l'alerte
/// système ne vient qu'après un « Oui ». Et rien n'est demandé à un appareil qui ne sait pas
/// transcrire sur place, puisqu'il ne transcrira jamais.
@MainActor
final class CallTranscriptionPermissionRouteTests: XCTestCase {

    func test_route_alreadyAuthorized_captures() {
        XCTAssertEqual(
            TranscriptionPermissionRoute.route(permission: .authorized, localPanelOpen: false, onDeviceSupported: true),
            .capture
        )
    }

    func test_route_peerListensAndNothingDecided_asksInThePlaqueFirst() {
        XCTAssertEqual(
            TranscriptionPermissionRoute.route(permission: .notDetermined, localPanelOpen: false, onDeviceSupported: true),
            .askInPlaque
        )
    }

    func test_route_userOpenedTheirOwnPanel_asksTheSystemDirectly() {
        XCTAssertEqual(
            TranscriptionPermissionRoute.route(permission: .notDetermined, localPanelOpen: true, onDeviceSupported: true),
            .askSystem
        )
    }

    func test_route_deviceCannotTranscribeOnDevice_neverAsks() {
        XCTAssertEqual(
            TranscriptionPermissionRoute.route(permission: .notDetermined, localPanelOpen: false, onDeviceSupported: false),
            .none
        )
        XCTAssertEqual(
            TranscriptionPermissionRoute.route(permission: .notDetermined, localPanelOpen: true, onDeviceSupported: false),
            .unsupported
        )
    }

    func test_route_refusedOrRestricted_neverAsksAgain() {
        for permission in [TranscriptionPermission.denied, .restricted] {
            XCTAssertEqual(
                TranscriptionPermissionRoute.route(permission: permission, localPanelOpen: false, onDeviceSupported: true),
                .none
            )
        }
    }

    func test_plaque_isARequestWithItsOwnId() {
        let plaque = CallPlaque.transcriptionPermission()
        XCTAssertEqual(plaque.id, "transcription.permission")
        XCTAssertTrue(plaque.isRequest)
        XCTAssertFalse(plaque.text.isEmpty)
    }

    func test_toggleTranscription_peerOnlyTrigger_postsThePlaqueInsteadOfTheSystemAlert() throws {
        let manager = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+Transcription.swift"))
        let route = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Models/TranscriptionPermissionRoute.swift"))
        XCTAssertTrue(manager.contains("TranscriptionPermissionRoute.settle("), "la route décide qui demande")
        XCTAssertFalse(manager.contains("requestPermission()"), "le manager ne déclenche plus l'alerte système lui-même")
        XCTAssertTrue(route.contains("controls.post(.transcriptionPermission())"), "la demande d'un pair passe par la plaque")
    }

}
