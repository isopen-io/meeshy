import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #25217 — le mode fantôme ne s'applique pas au Sang : dans le fil direct d'une personne de mon cercle de Sang, la
/// coche de mes bulles suit les accusés servis, quels que soient mes réglages. Partout ailleurs, la réciprocité tient.
@MainActor
final class BloodConversationDirectoryTests: XCTestCase {

    private final class Levels {
        var table: [String: RelationLevel]
        init(_ table: [String: RelationLevel]) { self.table = table }
    }

    private func makeSUT(_ table: [String: RelationLevel]) -> (sut: BloodConversationDirectory, levels: Levels) {
        let levels = Levels(table)
        return (BloodConversationDirectory(levels: { AvatarCircleLevels(levels.table) }), levels)
    }

    private func direct(_ id: String, peer: String?) -> MeeshyConversation {
        MeeshyConversation(id: id, identifier: id, type: .direct, participantUserId: peer)
    }

    private var ghost: PrivacyPreferences {
        var privacy = PrivacyPreferences()
        privacy.setTraceGhost(true)
        return privacy
    }

    // MARK: - Le fil d'un Sang

    func test_isBloodThread_forADirectConversationWithABloodPeer() {
        let (sut, _) = makeSUT(["sang": .blood])
        sut.note(direct("c1", peer: "sang"))

        XCTAssertTrue(sut.isBloodThread("c1"))
    }

    func test_noting_returnsTheConversationId_andNotesItsPeer() {
        let (sut, _) = makeSUT(["sang": .blood])

        XCTAssertEqual(sut.noting(direct("c1", peer: "sang")), "c1")
        XCTAssertTrue(sut.isBloodThread("c1"))
    }

    func test_isBloodThread_isFalse_oneCircleBelowBlood() {
        let (sut, _) = makeSUT(["proche": .close])
        sut.note(direct("c1", peer: "proche"))

        XCTAssertFalse(sut.isBloodThread("c1"))
    }

    func test_isBloodThread_isFalse_forAGroup_evenWhenItNamesABloodPeer() {
        let (sut, _) = makeSUT(["sang": .blood])
        sut.note(MeeshyConversation(id: "g1", identifier: "g1", type: .group, participantUserId: "sang"))

        XCTAssertFalse(sut.isBloodThread("g1"))
    }

    func test_isBloodThread_isFalse_forAThreadNobodyNoted_orWithoutAPeer() {
        let (sut, _) = makeSUT(["sang": .blood])
        sut.note(direct("c2", peer: ""))
        sut.note(direct("c3", peer: nil))

        XCTAssertFalse(sut.isBloodThread("c1"))
        XCTAssertFalse(sut.isBloodThread("c2"))
        XCTAssertFalse(sut.isBloodThread("c3"))
        XCTAssertFalse(sut.isBloodThread(nil))
    }

    func test_isBloodThread_followsTheCircle_noVerdictIsKept() {
        let (sut, levels) = makeSUT(["sang": .blood])
        sut.note(direct("c1", peer: "sang"))
        XCTAssertTrue(sut.isBloodThread("c1"))

        levels.table["sang"] = .close

        XCTAssertFalse(sut.isBloodThread("c1"), "redescendu à Proche, le fil n'est plus celui d'un Sang")
    }

    func test_note_replacesThePeer_whenTheThreadBecomesAGroup() {
        let (sut, _) = makeSUT(["sang": .blood])
        sut.note(direct("c1", peer: "sang"))
        sut.note(MeeshyConversation(id: "c1", identifier: "c1", type: .group, participantUserId: "sang"))

        XCTAssertFalse(sut.isBloodThread("c1"))
    }

    // MARK: - Ce que la coche montre

    func test_isTraceOpen_inGhostMode_onlyInTheThreadOfABlood() {
        let (sut, _) = makeSUT(["sang": .blood, "ami": .friend])
        sut.note(direct("sang-thread", peer: "sang"))
        sut.note(direct("ami-thread", peer: "ami"))

        for kind in [TraceKind.read, .delivery, .activity] {
            XCTAssertTrue(sut.isTraceOpen(kind, in: "sang-thread", privacy: ghost), "\(kind) : le fantôme ne s'applique pas au Sang")
            XCTAssertFalse(sut.isTraceOpen(kind, in: "ami-thread", privacy: ghost), "\(kind) : la réciprocité tient hors du Sang")
        }
    }

    func test_isTraceOpen_whenIShareTheTrace_everywhere() {
        let (sut, _) = makeSUT([:])

        XCTAssertTrue(sut.isTraceOpen(.read, in: "anything", privacy: PrivacyPreferences()))
        XCTAssertTrue(sut.isTraceOpen(.delivery, in: nil, privacy: PrivacyPreferences()))
    }
}
