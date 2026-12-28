import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// **Le partage que l'extension relaie à l'app** (#10947, revue du lot iOS) :
/// - une fiche n'est servie qu'au compte qui l'a déposée (une fiche sans
///   propriétaire, au premier compte connecté) ;
/// - elle reste sur le disque jusqu'à ce que l'écran de partage soit REFERMÉ,
///   pas seulement présenté : une app tuée avant « Envoyer » la retrouve.
@MainActor
final class ShareRelayConsumerTests: XCTestCase {

    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("share-relay-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func fiche(_ shareId: String, owner: String?, at seconds: TimeInterval = 1_000) -> ShareRelayHandoff {
        ShareRelayHandoff(shareId: shareId, createdAt: Date(timeIntervalSince1970: seconds), text: "Texte de \(owner ?? "personne")",
                          media: [], conversationIds: ["c1"], ownerUserId: owner)
    }

    private func consumer(_ directory: URL, user: String?) -> ShareRelayConsumer {
        ShareRelayConsumer(directory: { directory }, mediaRoot: { nil }, now: { Date(timeIntervalSince1970: 2_000) },
                           currentUserId: { user })
    }

    func test_aFicheOfAnotherAccount_isNeverServed() throws {
        let dir = try directory()
        try fiche("cid_a", owner: "alice").write(in: dir)

        let sut = consumer(dir, user: "bob")
        sut.consumeNext()

        XCTAssertNil(sut.pending, "le compte B ne voit jamais le partage du compte A")
    }

    func test_theOwnersFiche_isServedToItsOwner() throws {
        let dir = try directory()
        try fiche("cid_a", owner: "alice").write(in: dir)

        let sut = consumer(dir, user: "alice")
        sut.consumeNext()

        XCTAssertEqual(sut.pending?.shareId, "cid_a")
    }

    func test_aFicheWithoutOwner_isServedToTheSignedInAccount() throws {
        let dir = try directory()
        try fiche("cid_n", owner: nil).write(in: dir)

        let sut = consumer(dir, user: "bob")
        sut.consumeNext()

        XCTAssertEqual(sut.pending?.shareId, "cid_n", "fragment « Connectez-vous pour envoyer » : le partage attend le premier compte")
    }

    func test_withoutSignedInAccount_nothingIsServed() throws {
        let dir = try directory()
        try fiche("cid_n", owner: nil).write(in: dir)

        let sut = consumer(dir, user: nil)
        sut.consumeNext()

        XCTAssertNil(sut.pending)
    }

    func test_aPresentedFiche_staysOnDisk_untilTheSheetCloses() throws {
        let dir = try directory()
        try fiche("cid_a", owner: "alice").write(in: dir)
        let sut = consumer(dir, user: "alice")
        sut.consumeNext()
        sut.markPresented("cid_a")

        let relaunched = consumer(dir, user: "alice")
        relaunched.consumeNext()
        XCTAssertEqual(relaunched.pending?.shareId, "cid_a", "une app tuée avant « Envoyer » retrouve le partage annoncé « En file »")

        sut.settle("cid_a")
        let afterClose = consumer(dir, user: "alice")
        afterClose.consumeNext()
        XCTAssertNil(sut.pending)
        XCTAssertNil(afterClose.pending, "l'écran refermé solde la fiche")
    }

    func test_settling_servesTheNextFicheOfTheSameAccount() throws {
        let dir = try directory()
        try fiche("cid_1", owner: "alice", at: 1_000).write(in: dir)
        try fiche("cid_2", owner: "alice", at: 1_100).write(in: dir)
        try fiche("cid_x", owner: "carol", at: 900).write(in: dir)
        let sut = consumer(dir, user: "alice")
        sut.consumeNext()
        XCTAssertEqual(sut.pending?.shareId, "cid_1")

        sut.settle("cid_1")

        XCTAssertEqual(sut.pending?.shareId, "cid_2")
    }

    /// A arme un relais, se déconnecte, B se connecte avant que l'écran ne
    /// s'ouvre : le relais en mémoire n'est pas présentable à B (#10978).
    func test_aRelayArmedForOneAccount_isNotPresentableToTheNextOne() throws {
        let dir = try directory()
        try fiche("cid_a", owner: "alice").write(in: dir)
        final class Session { var user: String? = "alice" }
        let session = Session()
        let sut = ShareRelayConsumer(directory: { dir }, mediaRoot: { nil }, now: { Date(timeIntervalSince1970: 2_000) },
                                     currentUserId: { session.user })
        sut.consumeNext()
        XCTAssertEqual(sut.presentable()?.shareId, "cid_a")

        session.user = "bob"

        XCTAssertNil(sut.presentable(), "le texte et les médias de A ne s'ouvrent jamais sous B")
        XCTAssertNil(sut.pending)
    }

    func test_forget_dropsTheRelayHeldInMemory() throws {
        let dir = try directory()
        try fiche("cid_a", owner: "alice").write(in: dir)
        let sut = consumer(dir, user: "alice")
        sut.consumeNext()
        sut.markPresented("cid_a")

        sut.forget()

        XCTAssertNil(sut.pending)
        XCTAssertNil(sut.presentedShareId)
    }

    /// « Ajouter au Kernel » depuis une autre app (#26192) : la fiche dit où elle va, et son clair ne reste pas sur le disque.
    func test_aKernelRelay_keepsItsDestination_thenLeavesNoCopy_unlessASendStillNeedsIt() throws {
        for sendIsPending in [false, true] {
            let dir = try directory(), media = try directory(), sends = try directory()
            let copies = media.appendingPathComponent("cid_k", isDirectory: true)
            try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
            if sendIsPending { try Data("{}".utf8).write(to: sends.appendingPathComponent("cid_k.json")) }
            try ShareRelayHandoff(shareId: "cid_k", createdAt: Date(timeIntervalSince1970: 1_000), text: "x", media: [],
                                  conversationIds: [], ownerUserId: "alice", destination: .kernel).write(in: dir)
            let sut = ShareRelayConsumer(directory: { dir }, mediaRoot: { media }, pendingSends: { sends },
                                         now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { "alice" })
            sut.consumeNext()
            XCTAssertEqual(sut.pending?.destination, .kernel)

            sut.settle("cid_k")

            XCTAssertNil(sut.pending)
            XCTAssertEqual(FileManager.default.fileExists(atPath: copies.path), sendIsPending)
        }
    }

    /// La feuille du Kernel vit avec la fiche, pas avec la racine : sa fermeture solde ; la déconnexion l'oublie sans solder.
    func test_aKernelRelay_isSettledWhenItsSheetCloses_andKeptOnDiskAtSignOut() async throws {
        for signsOut in [false, true] {
            let dir = try directory(), media = try directory()
            try ShareRelayHandoff(shareId: "cid_k", createdAt: Date(timeIntervalSince1970: 1_000), text: "note", media: [],
                                  conversationIds: [], ownerUserId: "alice", destination: .kernel).write(in: dir)
            let sut = ShareRelayConsumer(directory: { dir }, mediaRoot: { media }, pendingSends: { nil },
                                         now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { "alice" },
                                         kernelKeep: MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { "alice" }))
            sut.consumeNext()
            let relay = try XCTUnwrap(sut.presentable())
            sut.markPresented(relay.shareId)

            await sut.openInKernel(relay)
            XCTAssertEqual(sut.kernelKeep.kernelBatch?.items.map(\.name), ["note.txt"])
            XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: dir), ["cid_k"], "tant que la feuille est ouverte, rien n'est perdu")

            if signsOut { sut.forget() } else { sut.kernelKeep.kernelBatch = nil }
            sut.kernelClosed()

            XCTAssertNil(sut.kernelKeep.kernelBatch)
            XCTAssertNil(sut.pending)
            XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: dir), signsOut ? ["cid_k"] : [])
        }
    }

    /// Le compte change, la feuille du Kernel ouverte : elle se ferme sans que personne y ait renoncé, et le partage attend son compte.
    func test_aKernelSheetClosedByAnAccountSwitch_keepsTheShareForItsAccount() async throws {
        final class Session { var user: String? = "alice" }
        let session = Session(), dir = try directory(), media = try directory()
        try ShareRelayHandoff(shareId: "cid_k", createdAt: Date(timeIntervalSince1970: 1_000), text: "note", media: [],
                              conversationIds: [], ownerUserId: "alice", destination: .kernel).write(in: dir)
        let sut = ShareRelayConsumer(directory: { dir }, mediaRoot: { media }, pendingSends: { nil },
                                     now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { session.user },
                                     kernelKeep: MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { "alice" }))
        sut.consumeNext()
        let relay = try XCTUnwrap(sut.presentable())
        sut.markPresented(relay.shareId)
        await sut.openInKernel(relay)
        XCTAssertNotNil(sut.kernelKeep.kernelBatch)

        session.user = "bob"
        sut.kernelKeep.kernelBatch = nil
        sut.kernelClosed()

        XCTAssertNil(sut.pending, "rien n'en paraît sous l'autre compte")
        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: dir), ["cid_k"])
        session.user = "alice"
        sut.consumeNext()
        XCTAssertEqual(sut.pending?.shareId, "cid_k")
    }

    /// #26230 — chaque pièce gardée quitte la fiche et le disque ; ce qui manque reste, et la dernière solde tout.
    func test_aKeptPiece_leavesTheRelay_andTheRestStays() throws {
        let dir = try directory(), media = try directory()
        let copies = media.appendingPathComponent("cid_k", isDirectory: true)
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        let names = ["a.jpg", "b.jpg"]
        for name in names { try Data(name.utf8).write(to: copies.appendingPathComponent(name)) }
        try ShareRelayHandoff(shareId: "cid_k", createdAt: Date(timeIntervalSince1970: 1_000), text: "note",
                              media: names.map { .init(relPath: "cid_k/\($0)", mime: "image/jpeg", bytes: 5) },
                              conversationIds: [], ownerUserId: "alice", destination: .kernel).write(in: dir)
        let sut = ShareRelayConsumer(directory: { dir }, mediaRoot: { media }, pendingSends: { nil },
                                     now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { "alice" }, isHeld: { _ in false })
        func release(_ id: String) {
            var item = KernelIncoming.fromSharedText("x", at: Date(timeIntervalSince1970: 1_000))
            item.sharedPiece = KernelSharedPiece(shareId: "cid_k", id: id)
            sut.released(item)
        }

        release("cid_k/a.jpg")
        release(ShareRelayHandoff.textPiece)

        let left = try XCTUnwrap(ShareRelayHandoff.read(shareId: "cid_k", in: dir))
        XCTAssertEqual(left.media.map(\.relPath), ["cid_k/b.jpg"])
        XCTAssertNil(left.text)
        XCTAssertEqual(left.ownerUserId, "alice")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: copies.path), ["b.jpg"])

        release("cid_k/b.jpg")

        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: dir), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: copies.path))
    }

    /// Une fiche écrite avant ce champ se relit sans lui (rétrocompatibilité).
    func test_aFicheWrittenBeforeTheOwnerField_decodesWithoutOwner() throws {
        let json = #"{"version":1,"shareId":"cid_old","createdAt":"1970-01-01T00:16:40Z","text":"x","media":[],"conversationIds":[]}"#
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decoded = try decoder.decode(ShareRelayHandoff.self, from: Data(json.utf8))
        XCTAssertNil(decoded.ownerUserId)
        XCTAssertNil(decoded.destination, "sans destination, l'écran de partage")
    }
}
