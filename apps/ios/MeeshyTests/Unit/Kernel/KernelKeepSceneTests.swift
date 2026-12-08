import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// **Garder une scène depuis l'onglet Meeshy** (#22451, K4 · D) : l'appui long
/// sur une tuile offre « toute la publication ou ce média », la catégorie se
/// déduit du type, un toucher garde (code si le Kernel est fermé), et le toast
/// dit où c'est rangé avec « Ouvrir ».
@MainActor
final class KernelKeepSceneTests: XCTestCase {

    private func media(_ id: String, post: String = "6b1644909fd87cfd63065160", type: String = "STORY",
                       index: Int = 0, count: Int = 1, mime: String = "image/jpeg",
                       name: String? = nil, extraOrigin: String = "") throws -> KernelService.SceneMedia {
        let original = name.map { "\"\($0)\"" } ?? "null"
        let json = """
        {"id":"\(id)","mimeType":"\(mime)","fileUrl":"/api/v1/attachments/file/\(id)","thumbnailUrl":null,"thumbHash":null,
         "width":null,"height":null,"duration":null,"fileSize":null,"originalName":\(original),
         "origin":{"postId":"\(post)","type":"\(type)","createdAt":"2026-12-02T10:00:00Z",
                   "mediaIndex":\(index),"mediaCount":\(count)\(extraOrigin)}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(KernelService.SceneMedia.self, from: Data(json.utf8))
    }

    private func section(_ items: [KernelService.SceneMedia]) -> MeeshySpaceSection {
        MeeshySpaceSections.group(items)[0]
    }

    // MARK: - Ce que la tuile offre

    func test_scene_singleMediaStory_keepsItWithoutAsking() throws {
        let photo = try media("m1", name: "plage.jpg")
        let keep = try XCTUnwrap(PublicationKernelKeep.scene(section([photo]), shown: photo, authorUsername: "awa"))
        XCTAssertFalse(keep.asksFirst)
        XCTAssertEqual(keep.whole.count, 1)
        XCTAssertEqual(keep.requests(for: .whole).first?.remoteURLString, "/api/v1/attachments/file/m1")
        XCTAssertEqual(keep.whole.first?.fileName, "plage.jpg")
        XCTAssertEqual(keep.whole.first?.authorUsername, "awa")
    }

    func test_scene_threeMediaPost_touchedSecond_asksWholeOrThisOne() throws {
        let items = [
            try media("m1", type: "POST", index: 0, count: 3, mime: "image/jpeg"),
            try media("m2", type: "POST", index: 1, count: 3, mime: "video/mp4"),
            try media("m3", type: "POST", index: 2, count: 3, mime: "audio/mp4"),
        ]
        let keep = try XCTUnwrap(PublicationKernelKeep.scene(section(items), shown: items[1], authorUsername: "awa"))
        XCTAssertTrue(keep.asksFirst)
        XCTAssertEqual(keep.shownPosition, 2)
        XCTAssertEqual(keep.whole.map(\.kind), [.image, .video, .audio], "la catégorie se déduit du type")
        XCTAssertEqual(keep.requests(for: .shown).map(\.remoteURLString), ["/api/v1/attachments/file/m2"])
    }

    func test_scene_copyOfAnotherOnesStory_offersNothing() throws {
        let copy = try media("m1", extraOrigin: #","copiesEphemeralSource":true"#)
        XCTAssertTrue(copy.origin.copiesAnotherOnesWork)
        XCTAssertNil(PublicationKernelKeep.scene(section([copy]), shown: copy, authorUsername: "awa"))
    }

    func test_scene_olderGatewayWithoutTheMarker_isTheViewersOwnWork() throws {
        XCTAssertFalse(try media("m1").origin.copiesAnotherOnesWork)
    }

    // MARK: - Un toucher garde (retour porteur § 19)

    func test_autoKeeps_onceTheKernelIsOpen_withoutAnotherTouch() {
        XCTAssertTrue(KernelKeepSheet.autoKeeps(isOpen: true, settingUp: false, attempted: false))
    }

    func test_autoKeeps_neverWhileClosed_settingUp_orAfterAnAttempt() {
        XCTAssertFalse(KernelKeepSheet.autoKeeps(isOpen: false, settingUp: false, attempted: false))
        XCTAssertFalse(KernelKeepSheet.autoKeeps(isOpen: true, settingUp: true, attempted: false))
        XCTAssertFalse(KernelKeepSheet.autoKeeps(isOpen: true, settingUp: false, attempted: true),
                       "un échec ne relance rien tout seul : « Réessayer » le fait")
    }

    func test_keepSheet_neverAsksWhereToFile() throws {
        let sheet = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelKeepSheet.swift"))
        XCTAssertFalse(sheet.contains("kernel.keep.category"), "la catégorie se déduit du type, elle ne se demande plus")
    }

    // MARK: - « Gardé dans … · Ouvrir »

    func test_keptToast_namesTheCategory_andOffersOpen() {
        let toast = KernelKeepCopy.keptToast(in: .image)
        XCTAssertEqual(toast.actionLabel, KernelKeepCopy.open)
        XCTAssertTrue(toast.isTappable)
        XCTAssertEqual(toast.message, KernelKeepCopy.kept(in: .image))
        XCTAssertEqual(toast.spokenLabel, "\(KernelKeepCopy.kept(in: .image)), \(KernelKeepCopy.open)")
    }

    func test_keptToast_forSeveralMedia_offersOpenToo() {
        let toast = KernelKeepCopy.keptToast(count: 3)
        XCTAssertEqual(toast.message, KernelKeepCopy.kept(count: 3))
        XCTAssertEqual(toast.actionLabel, KernelKeepCopy.open)
    }

    func test_plainToast_speaksItsMessageAlone() {
        XCTAssertEqual(FeedbackToast(message: "Enregistré", type: .success).spokenLabel, "Enregistré")
    }
}
