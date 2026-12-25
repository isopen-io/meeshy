import CryptoKit
@testable import MeeshySDK
import SwiftUI
import XCTest
@testable import Meeshy

/// #26059 — une communauté se garde comme une publication : son lien et la date, jamais son nom ni son image. Sa carte se
/// relit en direct, sous les droits du lecteur.
@MainActor
final class KernelKeepCommunityTests: XCTestCase {
    private static let id = "6aa868a7d5f0ce06898bc001"

    private func community(name: String = "Cuisine du monde", description: String? = "Recettes partagées", avatar: String? = nil) -> APICommunity {
        let fields = [description.map { #""description":"\#($0)""# }, avatar.map { #""avatar":"\#($0)""# }].compactMap { $0 }.map { "," + $0 }.joined()
        return JSONStub.decode("""
        {"id":"\(Self.id)","identifier":"mshy_cuisine","name":"\(name)","isPrivate":false,"createdBy":"awa",
         "createdAt":"2026-12-08T10:00:00.000Z"\(fields)}
        """)
    }

    private var mark: KernelCommunityMark { KernelCommunityMark(community().toCommunity()) }

    private func parcel(account: String = "u1") throws -> KernelKeptParcel {
        guard case .ready(let parcel) = KernelKeptPreparer.prepare(mark, account: account) else { throw KernelCrypto.Failure.malformed }
        return parcel
    }

    private func bookmarks(_ answers: [KernelLivePostReader.CommunityReading], image: Data? = nil) -> KernelLiveBookmarks {
        var remaining = answers
        return KernelLiveBookmarks(readPost: { _ in .refused(.unreachable) },
                                   readCommunity: { _ in remaining.count > 1 ? remaining.removeFirst() : remaining[0] },
                                   readImage: { _ in image }, viewer: { "viewer" }, languages: { _ in ["fr"] })
    }

    // MARK: - L'action

    func test_action_isAbsent_withoutAnAccount_aKernel_orAGatewayThatKeepsLinks() {
        let coordinator = MediaSaveCoordinator(exitGate: .open)
        func action(isRegistered: Bool = true, kernelAvailable: Bool = true, keepsLinks: Bool = true) -> (() -> Void)? {
            mark.keepAction(coordinator: coordinator, isRegistered: isRegistered, kernelAvailable: kernelAvailable, keepsLinks: keepsLinks)
        }
        XCTAssertNotNil(action())
        XCTAssertNil(action(isRegistered: false))
        XCTAssertNil(action(kernelAvailable: false))
        XCTAssertNil(action(keepsLinks: false))
    }

    func test_keepMark_opensTheSheet_onItsLink() async {
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { "u1" })
        await coordinator.keepInKernel(mark)
        XCTAssertEqual(coordinator.kernelBatch?.message?.messageId, Self.id)
        XCTAssertEqual(coordinator.kernelBatch?.message?.subject, .community)
        XCTAssertEqual(coordinator.kernelBatch?.items.isEmpty, true)
    }

    // MARK: - Ce qui se garde

    /// Ce qui part vraiment, relu sous la clé du dossier : l'identifiant et la date, ni le nom ni la description.
    func test_keep_theSealedManifest_carriesTheLinkAlone() async throws {
        let gateway = FakeKeptGateway(), folderKey = KernelCrypto.randomKey()
        let folder = KernelKeptFolder(account: "u1", key: folderKey, session: "s", service: gateway, isInside: { true })
        guard case .kept = try await folder.keep(try parcel().draft, recheck: { nil }) else { return XCTFail("gardé") }

        let deposits = await gateway.deposits, sealed = try XCTUnwrap(deposits.first)
        let itemKey = try KernelCrypto.unwrapItemKey(sealed.wrappedDek, categoryKey: folderKey, clientItemId: sealed.clientItemId)
        let json = try KernelCrypto.openManifestJSON(sealed.encryptedManifest, dek: itemKey)
        let manifest = try XCTUnwrap(JSONSerialization.jsonObject(with: json) as? [String: Any])
        let kept = try XCTUnwrap(manifest["kept"] as? [String: Any]), body = try XCTUnwrap(kept["body"] as? [String: Any])
        XCTAssertEqual(kept["kind"] as? String, "community")
        XCTAssertEqual(Set(body.keys), ["ref", "keptAt"])
        XCTAssertEqual(body["ref"] as? [String: String], ["communityId": Self.id])
        let text = String(decoding: json, as: UTF8.self)
        for shown in ["Cuisine", "Recettes"] { XCTAssertFalse(text.contains(shown), shown) }
    }

    func test_keep_aCommunityAlreadyInTheKernel_isRecognised() async throws {
        let gateway = FakeKeptGateway(pageSize: 1), exported = Data((0..<64).map { UInt8($0) }), master = KernelCrypto.randomKey()
        let vault = KernelKeptVaultTests()
        func keep() async throws -> KernelKeptOutcome? {
            try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0
                .keep(try parcel(account: KernelKeptVaultTests.account))
        }
        guard case .kept = try await keep() else { return XCTFail("elle n'y était pas") }

        let again = try await keep()

        XCTAssertEqual(again, .alreadyKept(id: "k0"))
        let rows = await gateway.rows
        XCTAssertEqual(rows.count, 1)
    }

    func test_line_ofACommunity_namesIt_andSaysItIsALink() throws {
        let line = KernelKeepLine(try parcel())
        XCTAssertEqual(line.title, "Cuisine du monde")
        XCTAssertEqual(line.subtitle, "Recettes partagées")
        XCTAssertEqual(line.folder, KernelBookmarkCopy.communities)
        XCTAssertTrue(line.spoken.contains(KernelBookmarkCopy.linkOnly))
    }

    func test_words_neverCallACommunityAPublication() {
        XCTAssertNotEqual(KernelKeptCopy.notKept(.community), KernelKeptCopy.notKept(.publication))
        XCTAssertNotEqual(KernelBookmarkCopy.unavailable(KernelCommunityMark.type), KernelBookmarkCopy.unavailable("POST"))
        XCTAssertNotEqual(KernelBookmarkCopy.kind(KernelCommunityMark.type), KernelBookmarkCopy.kind("POST"))
    }

    // MARK: - Sa carte

    func test_card_showsTheNameAndTheDescription_readLive() async {
        let live = bookmarks([.served(community())])
        await live.read(Self.id, type: KernelCommunityMark.type)
        XCTAssertEqual(live.card(of: Self.id), .shown)
        let line = KernelBookmarkCard.Line.of(.shown, content: live.content(of: Self.id), type: KernelCommunityMark.type)
        XCTAssertEqual(line.title, "Cuisine du monde")
        XCTAssertEqual(line.subtitle?.contains("Recettes partagées"), true)
        XCTAssertEqual(line.press, .open)
    }

    func test_card_itsAvatar_staysInMemory_andLeavesWithTheAccess() async {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 20)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 20, height: 20)) }
        let live = bookmarks([.served(community(avatar: "https://cdn.meeshy.test/a.jpg")), .refused(.unavailable)], image: png)
        await live.read(Self.id, type: KernelCommunityMark.type)
        XCTAssertNotNil(live.images[Self.id])
        await live.read(Self.id, type: KernelCommunityMark.type, now: { Date().addingTimeInterval(KernelLiveBookmarks.freshness + 1) })
        XCTAssertNil(live.images[Self.id])
        let line = KernelBookmarkCard.Line.of(.unavailable, content: live.content(of: Self.id), type: KernelCommunityMark.type)
        XCTAssertEqual(line.title, KernelBookmarkCopy.unavailable(KernelCommunityMark.type))
        XCTAssertEqual(line.press, .retry)
    }

    func test_retry_afterAFailure_readsTheCommunityAgain() async {
        let live = bookmarks([.refused(.unreachable), .served(community())])
        await live.read(Self.id, type: KernelCommunityMark.type)
        XCTAssertEqual(live.card(of: Self.id), .unreachable)
        await live.retry(Self.id, type: KernelCommunityMark.type)
        XCTAssertEqual(live.card(of: Self.id), .shown)
    }

    /// La même voie qu'un lien touché : le Kernel se referme, puis la communauté s'ouvre, sur iPhone comme sur iPad.
    func test_open_goesThroughTheDeepLinkDoor() {
        var asked: DeepLink?

        KernelBookmarkList.open(.community(id: Self.id), ask: { asked = $0 })

        guard case .community(let opened, let viaLink) = asked else { return XCTFail("aucune communauté demandée") }
        XCTAssertEqual(opened, Self.id)
        XCTAssertFalse(viaLink, "ce n'est pas une entrée par le lien d'invitation")
    }
}
