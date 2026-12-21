import XCTest
import MeeshySDK
@testable import Meeshy

/// #25170 — « Qui a vu » reste offert à qui retient ses accusés, mais aucun compteur ne lui parvient : chaque onglet
/// dont la trace est retenue dit la CAUSE. La retenue se lit des deux côtés — ce que le serveur déclare avoir tu, et
/// le réglage local, qui peut être en avance d'une synchronisation. Seul le cercle de Sang reste lisible (#25217) :
/// la fiche montre ce que le serveur sert SOUS la retenue qu'il déclare, jamais une liste d'avant le réglage.
@MainActor
final class MessageViewsWithholdingTests: XCTestCase {

    private static let languages = ["fr", "en", "es", "it", "de", "pt-BR", "ar"]
    private static let countedFilters: [MessageViewsFilter] = [.delivered, .read, .notSeen, .listened, .watched, .opened]

    private func privacy(_ configure: (inout PrivacyPreferences) -> Void = { _ in }) -> PrivacyPreferences {
        var value = PrivacyPreferences()
        configure(&value)
        return value
    }

    private func bundle(_ code: String) throws -> Bundle {
        let path = try XCTUnwrap(Bundle.main.path(forResource: code, ofType: "lproj"), "localisation « \(code) » absente")
        return try XCTUnwrap(Bundle(path: path))
    }

    // MARK: - Ce qui se tait

    func test_sharingEverything_silencesNoTab() {
        let sut = MessageViewsWithholding(served: [], privacy: privacy())

        MessageViewsFilter.allCases.forEach { XCTAssertNil(sut.cause(of: $0), "\($0) ne doit pas se taire") }
    }

    func test_withholdingReadOnly_keepsDeliveryTabs_andSilencesReadAndConsumption() {
        let sut = MessageViewsWithholding(served: nil, privacy: privacy {
            $0.showDeliveryReceipts = true
            $0.showReadReceipts = false
        })

        XCTAssertNil(sut.cause(of: .delivered))
        XCTAssertNil(sut.cause(of: .notSeen))
        XCTAssertEqual(sut.cause(of: .read), .read)
        XCTAssertEqual(sut.cause(of: .listened), .mediaConsumption, "la consommation suit la lecture effective")
    }

    func test_readTurnedOffBeforeTheGhostMode_silencesDeliveryToo() {
        let sut = MessageViewsWithholding(served: nil, privacy: privacy { $0.showReadReceipts = false })

        XCTAssertEqual(sut.cause(of: .delivered), .delivery, "la remise hérite de la lecture tant qu'elle n'est pas posée")
        XCTAssertEqual(sut.cause(of: .notSeen), .delivery)
        XCTAssertEqual(sut.cause(of: .read), .read)
    }

    func test_withholdingConsumptionOnly_silencesTheThreeMediaTabs() {
        let sut = MessageViewsWithholding(served: nil, privacy: privacy { $0.showMediaConsumption = false })

        XCTAssertNil(sut.cause(of: .read))
        [MessageViewsFilter.listened, .watched, .opened].forEach { XCTAssertEqual(sut.cause(of: $0), .mediaConsumption) }
    }

    func test_sent_neverGoesSilent_evenInFullGhostMode() {
        var ghost = privacy()
        ghost.setTraceGhost(true)
        let sut = MessageViewsWithholding(served: ["delivery", "read", "mediaConsumption"], privacy: ghost)

        XCTAssertNil(sut.cause(of: .sent))
        Self.countedFilters.forEach { XCTAssertNotNil(sut.cause(of: $0), "\($0) doit dire sa cause") }
    }

    // MARK: - Deux sources, fermées

    func test_serverDeclaration_silences_evenWhenTheLocalSettingShares() {
        let sut = MessageViewsWithholding(served: ["read"], privacy: privacy())

        XCTAssertEqual(sut.cause(of: .read), .read)
        XCTAssertNil(sut.cause(of: .delivered))
    }

    func test_localSetting_silences_beforeTheServerKnows() {
        let sut = MessageViewsWithholding(served: [], privacy: privacy { $0.showDeliveryReceipts = false })

        XCTAssertEqual(sut.cause(of: .delivered), .delivery)
    }

    func test_deliveryDeclaredAlone_stillSilencesRead_readingProvesDelivery() {
        let sut = MessageViewsWithholding(served: ["delivery"], privacy: privacy())

        XCTAssertEqual(sut.cause(of: .read), .read)
    }

    func test_unknownServedTrace_isIgnored_notMistakenForAKnownOne() {
        let sut = MessageViewsWithholding(served: ["somethingNewer"], privacy: privacy())

        MessageViewsFilter.allCases.forEach { XCTAssertNil(sut.cause(of: $0)) }
    }

    // MARK: - Le cercle de Sang reste lisible

    private func status(
        receivedBy: [String] = [], readBy: [String] = [], notSeenBy: [String] = [], withheld: [String]? = nil
    ) -> ReadStatusData {
        let at = Date(timeIntervalSince1970: 1_800_000_000)
        return ReadStatusData(
            messageId: "m1", totalMembers: 5, receivedCount: receivedBy.count, readCount: readBy.count,
            notSeenCount: notSeenBy.count,
            receivedBy: receivedBy.map { ReceivedByUser(participantId: $0, displayName: $0, avatarURL: nil, receivedAt: at) },
            readBy: readBy.map { ReadByUser(participantId: $0, displayName: $0, avatarURL: nil, readAt: at) },
            notSeenBy: notSeenBy.map { NotSeenByUser(participantId: $0, displayName: $0, avatarURL: nil) },
            withheldForViewer: withheld
        )
    }

    func test_bloodCircle_isWhatTheServerServes_underTheWithholdingItDeclares() {
        var ghost = privacy()
        ghost.setTraceGhost(true)
        let served = status(receivedBy: ["sang-1", "sang-2"], readBy: ["sang-1"], notSeenBy: ["sang-3"], withheld: ["delivery", "read"])
        let sut = MessageViewsWithholding(served: served.withheldForViewer, privacy: ghost)

        XCTAssertEqual(sut.bloodCircle(of: .read, in: served).map(\.participantId), ["sang-1"])
        XCTAssertEqual(sut.bloodCircle(of: .delivered, in: served).map(\.participantId), ["sang-1", "sang-2"])
        XCTAssertEqual(sut.bloodCircle(of: .notSeen, in: served).map(\.participantId), ["sang-3"])
        XCTAssertNotNil(sut.cause(of: .read), "la cause reste dite : le reste de la conversation ne parvient pas")
    }

    func test_bloodCircle_isEmpty_whileOnlyTheLocalSettingWithholds_theAnswerPredatesIt() {
        let everyone = status(receivedBy: ["a", "b", "c"], readBy: ["a", "b"], withheld: [])
        let sut = MessageViewsWithholding(served: everyone.withheldForViewer, privacy: privacy { $0.showReadReceipts = false })

        XCTAssertEqual(sut.bloodCircle(of: .read, in: everyone), [])
        XCTAssertEqual(sut.bloodCircle(of: .delivered, in: everyone), [])
    }

    func test_bloodCircle_ofATabThatSpeaks_isEmpty_itsOwnListSaysIt() {
        let served = status(receivedBy: ["a"], readBy: ["a"], withheld: [])
        let sut = MessageViewsWithholding(served: served.withheldForViewer, privacy: privacy())

        XCTAssertEqual(sut.bloodCircle(of: .read, in: served), [])
    }

    func test_bloodCircle_ofRead_isServed_whenDeliveryAloneIsDeclared() {
        let served = status(readBy: ["sang-1"], withheld: ["delivery"])
        let sut = MessageViewsWithholding(served: served.withheldForViewer, privacy: privacy())

        XCTAssertEqual(sut.bloodCircle(of: .read, in: served).map(\.participantId), ["sang-1"])
    }

    func test_bloodCircle_withoutAnAnswer_isEmpty() {
        let sut = MessageViewsWithholding(served: ["read"], privacy: privacy())

        XCTAssertEqual(sut.bloodCircle(of: .read, in: nil), [])
    }

    func test_servedUnderWithholding_coversTheMediaTabs_onlyWhenTheServerDeclaresIt() {
        let declared = MessageViewsWithholding(served: ["mediaConsumption"], privacy: privacy())
        let localOnly = MessageViewsWithholding(served: [], privacy: privacy { $0.showMediaConsumption = false })

        [MessageViewsFilter.listened, .watched, .opened].forEach {
            XCTAssertTrue(declared.isServedUnderWithholding($0))
            XCTAssertFalse(localOnly.isServedUnderWithholding($0))
        }
        XCTAssertFalse(declared.isServedUnderWithholding(.read), "un onglet qui parle n'est pas servi sous retenue")
    }

    func test_bloodCircleTitle_namesTheCircle_inEachLanguage() throws {
        for code in Self.languages {
            let table = try bundle(code)
            let blood = String(localized: "circles.level.blood", defaultValue: "Sang", bundle: table)
            XCTAssertTrue(MessageViewsWithholding.bloodCircleTitle(bundle: table).contains(blood), code)
        }
    }

    // MARK: - La cause, sept langues

    func test_explanations_areDistinctPerTrace_andServedInEachLanguage() throws {
        let traces: [TraceKind] = [.delivery, .read, .mediaConsumption]
        let french = try bundle("fr")
        XCTAssertEqual(Set(traces.map { MessageViewsWithholding.explanation(for: $0, bundle: french) }).count, traces.count)

        for code in Self.languages where code != "fr" {
            let table = try bundle(code)
            for trace in traces {
                let served = MessageViewsWithholding.explanation(for: trace, bundle: table)
                XCTAssertFalse(served.isEmpty)
                XCTAssertNotEqual(served, MessageViewsWithholding.explanation(for: trace, bundle: french), "« \(code) » sert le français pour \(trace)")
            }
            XCTAssertNotEqual(MessageViewsWithholding.settingsAction(bundle: table), MessageViewsWithholding.settingsAction(bundle: french))
        }
    }

    // MARK: - L'onglet d'ouverture

    func test_initial_withReadWithheld_opensOnRead_toSayWhyAtOnce() {
        let sut = MessageViewsWithholding(served: ["read"], privacy: privacy())

        XCTAssertEqual(MessageViewsFilter.initial(readCount: 0, deliveredCount: 3, withholding: sut), .read)
    }

    func test_initial_withConsumptionWithheldOnly_followsTheCounts() {
        let sut = MessageViewsWithholding(served: nil, privacy: privacy { $0.showMediaConsumption = false })

        XCTAssertEqual(MessageViewsFilter.initial(readCount: 0, deliveredCount: 3, withholding: sut), .delivered)
    }
}
