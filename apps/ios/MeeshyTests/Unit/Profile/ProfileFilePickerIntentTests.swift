import XCTest
import MeeshySDK
@testable import Meeshy

/// #21910 — « Envoyer un fichier » depuis la fiche d'un autre : seule la directe avec cette personne présente son
/// sélecteur, une seule fois, et tant que la demande est fraîche.
@MainActor
final class ProfileFilePickerIntentTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func request(_ peerId: String = "aaa111", age: TimeInterval = 1) -> ProfileFilePickerRequest {
        ProfileFilePickerRequest(peerId: peerId, armedAt: now.addingTimeInterval(-age))
    }

    func test_opens_theDirectWithThatPerson() {
        XCTAssertTrue(ProfileFilePickerIntent.opens(request(), conversationType: .direct, participantUserId: "aaa111", now: now))
    }

    func test_opens_ignoresTheCaseOfTheIdentifier() {
        XCTAssertTrue(ProfileFilePickerIntent.opens(request("AAA111"), conversationType: .direct, participantUserId: "aaa111", now: now))
    }

    func test_doesNotOpen_anotherPersonsDirect() {
        XCTAssertFalse(ProfileFilePickerIntent.opens(request(), conversationType: .direct, participantUserId: "bbb222", now: now))
    }

    func test_doesNotOpen_aGroupWithThatPerson() {
        XCTAssertFalse(ProfileFilePickerIntent.opens(request(), conversationType: .group, participantUserId: "aaa111", now: now))
    }

    func test_doesNotOpen_withoutARequest() {
        XCTAssertFalse(ProfileFilePickerIntent.opens(nil, conversationType: .direct, participantUserId: "aaa111", now: now))
        XCTAssertFalse(ProfileFilePickerIntent.opens(request(""), conversationType: .direct, participantUserId: "", now: now))
    }

    /// Une ouverture ratée ne fait pas surgir le sélecteur à la prochaine visite de la directe.
    func test_doesNotOpen_onceTheRequestIsStale() {
        let stale = request(age: ProfileFilePickerIntent.lifetime + 1)
        XCTAssertFalse(ProfileFilePickerIntent.opens(stale, conversationType: .direct, participantUserId: "aaa111", now: now))
    }

    func test_router_clearsTheRequest_whenALockedOpeningIsAbandoned() throws {
        let router = try source("Meeshy/Features/Navigation/Router.swift")
        XCTAssertTrue(router.contains("pendingReplyContext = nil\n        pendingFilePicker = nil"))
    }

    func test_conversation_consumesTheRequest_atOpeningAndWhileShown() throws {
        let composer = try source("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        XCTAssertTrue(composer.contains("peer: liveConversation, filePicker: router.pendingFilePicker"))
        let pickers = try source("Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift")
        XCTAssertTrue(pickers.contains(".task { await openRequestedFilePicker() }"), "à l'ouverture de la directe")
        XCTAssertTrue(pickers.contains(".adaptiveOnChange(of: filePicker)"), "à chaud, directe déjà à l'écran")
        XCTAssertTrue(pickers.contains("router?.pendingFilePicker = nil"), "consommée une seule fois")
        XCTAssertTrue(pickers.contains("composerState.showFilePicker = true"), "le sélecteur habituel de la conversation")
        let root = try source("Meeshy/Features/Main/Views/RootLayers/RootSharedLayers.swift")
        XCTAssertTrue(root.contains("ProfileSendFileRequest.notificationName"))
        XCTAssertTrue(root.contains(".modifier(ProfileSendFileRelay(router: router"))
    }

    private func source(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(path)
        return try String(contentsOf: url, encoding: .utf8)
    }
}
