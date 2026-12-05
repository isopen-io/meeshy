import XCTest
@testable import MeeshyUI

/// #21910 — « Envoyer un fichier » sur la face Actions d'un autre : la fiche se ferme et demande à l'app la directe
/// avec son sélecteur de fichiers. Elle ne présente jamais le sélecteur elle-même — c'est ce qui plantait.
@MainActor
final class ProfileSendFileTests: XCTestCase {

    func test_request_readsTheUserId_fromTheNotificationObject() {
        let note = Notification(name: ProfileSendFileRequest.notificationName, object: "u1")
        XCTAssertEqual(ProfileSendFileRequest.userId(from: note), "u1")
    }

    func test_request_withoutAUserId_isIgnored() {
        XCTAssertNil(ProfileSendFileRequest.userId(from: Notification(name: ProfileSendFileRequest.notificationName)))
        XCTAssertNil(ProfileSendFileRequest.userId(from: Notification(name: ProfileSendFileRequest.notificationName,
                                                                       object: "")))
    }

    func test_request_hasItsOwnName_distinctFromWriting() {
        XCTAssertNotEqual(ProfileSendFileRequest.notificationName, Notification.Name("sendMessageToUser"))
    }

    func test_action_saysSendAFile_withADocumentGlyph() {
        XCTAssertFalse(ProfileSendFileAction.title.isEmpty)
        XCTAssertEqual(ProfileSendFileAction.systemImage, "doc")
    }

    func test_actionsFace_offersSendFile_inTheTalkGrid() throws {
        let actions = try source("UserProfileSheet+ActionsFace.swift")
        XCTAssertTrue(actions.contains("ProfileSendFileAction(reach: talkReach(.write)"))
        XCTAssertTrue(actions.contains("if offersSendFile"))
    }

    /// La fiche ne présente aucun sélecteur : elle se ferme, puis l'app présente le sien depuis la conversation.
    func test_sheet_neverPresentsAPickerItself() throws {
        let sendFile = try source("ProfileSendFile.swift")
        XCTAssertFalse(sendFile.contains(".fileImporter("))
        XCTAssertFalse(sendFile.contains(".sheet("))
        XCTAssertTrue(sendFile.contains("dismiss()"))
    }

    private func source(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/\(name)")
        return try String(contentsOf: url, encoding: .utf8)
    }
}
