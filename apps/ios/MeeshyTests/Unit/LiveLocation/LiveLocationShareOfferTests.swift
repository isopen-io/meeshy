import SwiftUI
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #23886 — l'entrée « Partager ma position en direct » : où elle est offerte, ce qu'elle démarre, et ce que l'auteur
/// apprend ensuite.
@MainActor
final class LiveLocationShareOfferTests: XCTestCase {

    private static let objectId = "64b7f0c2a1d3e4f5a6b7c8d9"

    private final class RecordingSharer: ConversationLiveLocationSharing {
        var shares: [String: ConversationLiveLocationShare] = [:]
        var outcome: ConversationLiveLocationStartOutcome
        private(set) var starts: [(conversationId: String, durationMinutes: Int, isEndToEnd: Bool)] = []

        init(outcome: ConversationLiveLocationStartOutcome) { self.outcome = outcome }

        func start(conversationId: String, durationMinutes: Int, isEndToEnd: Bool) async
            -> ConversationLiveLocationStartOutcome {
            starts.append((conversationId, durationMinutes, isEndToEnd))
            return outcome
        }

        func stop(conversationId: String) {}
        func abandon() {}
    }

    private func run(_ outcome: ConversationLiveLocationStartOutcome, isEndToEnd: Bool = false,
                     share: ConversationLiveLocationShare? = nil, postCard: (SharedPlace) -> Void = { _ in })
        async -> (sharer: RecordingSharer, toasts: MockFeedbackToast, settingsOpened: () -> Int) {
        let sharer = RecordingSharer(outcome: outcome)
        sharer.shares[Self.objectId] = share
        let toasts = MockFeedbackToast()
        var opened = 0
        await LiveLocationShareStart.run(conversationId: Self.objectId, durationMinutes: 60, isEndToEnd: isEndToEnd,
                                         sharer: sharer, toasts: toasts, postCard: postCard,
                                         openSettings: { opened += 1 })
        return (sharer, toasts, { opened })
    }

    private static func share(minutes: Int = 60) -> ConversationLiveLocationShare {
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        return ConversationLiveLocationShare(conversationId: objectId, durationMinutes: minutes, startedAt: start,
                                             expiresAt: start.addingTimeInterval(TimeInterval(minutes) * 60),
                                             precision: .exact,
                                             origin: SharedLocationFix(latitude: 45.76, longitude: 4.83)!)
    }

    // MARK: La carte du fil (#24831)

    func test_run_whenStarted_postsTheLiveCardAtTheFirstPublishedPoint() async {
        var cards: [SharedPlace] = []
        _ = await run(.started, share: Self.share(), postCard: { cards.append($0) })
        XCTAssertEqual(cards.count, 1)
        XCTAssertEqual(cards.first?.latitude, 45.76)
        XCTAssertEqual(cards.first?.live?.durationMinutes, 60)
    }

    func test_run_whenNotStarted_postsNoCard() async {
        var cards: [SharedPlace] = []
        _ = await run(.refused(code: nil), share: Self.share(), postCard: { cards.append($0) })
        _ = await run(.cancelled, share: Self.share(), postCard: { cards.append($0) })
        XCTAssertTrue(cards.isEmpty)
    }

    func test_card_carriesTheWindowOfTheShare() {
        let live = LiveLocationCard.place(for: Self.share(minutes: 15)).live
        let sentAt = Date(timeIntervalSince1970: 0)
        XCTAssertEqual(live?.durationMinutes, 15)
        XCTAssertEqual(live?.expiry(sentAt: sentAt), Date(timeIntervalSince1970: 1_800_000_900))
    }

    // MARK: ✈ vers une personne (#24877)

    private func directSend(_ outcome: ConversationLiveLocationStartOutcome, encryptionMode: String? = nil,
                            opens: Bool = true)
        async -> (sharer: RecordingSharer, toasts: MockFeedbackToast, posted: [(String, SharedPlace)], asked: [String]) {
        let sharer = RecordingSharer(outcome: outcome)
        sharer.shares[Self.objectId] = Self.share(minutes: 15)
        let toasts = MockFeedbackToast()
        var posted: [(String, SharedPlace)] = []
        var asked: [String] = []
        await LiveLocationDirectSend.run(
            to: "peer-1", durationMinutes: 15,
            opener: { userId in
                asked.append(userId)
                return opens ? MeeshyConversation(id: Self.objectId, identifier: Self.objectId, type: .direct,
                                                  encryptionMode: encryptionMode) : nil
            },
            sharer: sharer, toasts: toasts, post: { posted.append(($0, $1)) })
        return (sharer, toasts, posted, asked)
    }

    func test_directSend_opensOurPrivateConversation_startsTheShare_andPostsTheCardThere() async {
        let result = await directSend(.started)
        XCTAssertEqual(result.asked, ["peer-1"])
        XCTAssertEqual(result.sharer.starts.map(\.conversationId), [Self.objectId])
        XCTAssertEqual(result.sharer.starts.first?.durationMinutes, 15)
        XCTAssertEqual(result.sharer.starts.first?.isEndToEnd, false)
        XCTAssertEqual(result.posted.map(\.0), [Self.objectId])
        XCTAssertEqual(result.posted.first?.1.live?.durationMinutes, 15)
    }

    func test_directSend_inAnEndToEndConversation_passesTheEncryption_andPostsNothing() async {
        let result = await directSend(.endToEndEncrypted, encryptionMode: "e2ee")
        XCTAssertEqual(result.sharer.starts.first?.isEndToEnd, true)
        XCTAssertTrue(result.posted.isEmpty)
        XCTAssertEqual(result.toasts.errorMessages.count, 1)
    }

    func test_directSend_whenTheConversationDoesNotOpen_startsNothing() async {
        let result = await directSend(.started, opens: false)
        XCTAssertTrue(result.sharer.starts.isEmpty)
        XCTAssertTrue(result.posted.isEmpty)
    }

    // MARK: Où elle est offerte

    func test_isOffered_inAPlainConversationNamedByItsObjectId_offersIt() {
        XCTAssertTrue(LiveLocationShareOffer.isOffered(conversationId: Self.objectId, isEndToEnd: false))
    }

    func test_isOffered_inAnEndToEndConversation_hidesIt() {
        XCTAssertFalse(LiveLocationShareOffer.isOffered(conversationId: Self.objectId, isEndToEnd: true))
    }

    /// #23882 : la passerelle range le partage sous l'ObjectId normalisé ; sous un autre nom, son arrêt ne le
    /// retrouverait pas.
    func test_isOffered_underAnIdentifierThatIsNotAnObjectId_hidesIt() {
        for id in ["meeshy", "", String(Self.objectId.dropLast()), "64b7f0c2a1d3e4f5a6b7c8dz", Self.objectId + "0"] {
            XCTAssertFalse(LiveLocationShareOffer.isOffered(conversationId: id, isEndToEnd: false), id)
        }
    }

    func test_inConversation_forAGuest_offersNothing() {
        XCTAssertNil(LiveLocationShareOffer.inConversation(Self.objectId, isGuest: true, isEndToEnd: { false }))
    }

    func test_inConversation_inAnEndToEndConversation_offersNothing() {
        XCTAssertNil(LiveLocationShareOffer.inConversation(Self.objectId, isGuest: false, isEndToEnd: { true }))
    }

    /// Le chiffrement se relit au TOUCHER : une conversation passée en chiffré entre l'affichage et le choix part
    /// marquée chiffrée, et l'émetteur la refuse sans rien relever.
    func test_inConversation_aChosenDuration_startsTheShare_withTheEncryptionReadAtTheTouch() async {
        let sharer = RecordingSharer(outcome: .started)
        let toasts = MockFeedbackToast()
        var encrypted = false
        let offer = LiveLocationShareOffer.inConversation(Self.objectId, isGuest: false, isEndToEnd: { encrypted },
                                                          sharer: { sharer }, toasts: { toasts })
        encrypted = true
        offer?.start(15)
        for _ in 0..<10_000 where sharer.starts.isEmpty || toasts.successMessages.isEmpty { await Task.yield() }
        XCTAssertEqual(sharer.starts.count, 1)
        XCTAssertEqual(sharer.starts.first?.conversationId, Self.objectId)
        XCTAssertEqual(sharer.starts.first?.durationMinutes, 15)
        XCTAssertEqual(sharer.starts.first?.isEndToEnd, true)
        XCTAssertEqual(toasts.successMessages.count, 1)
    }

    func test_durations_areAscending_andWithinWhatTheGatewayAccepts() {
        let durations = LiveLocationShareOffer.durations
        XCTAssertEqual(durations, durations.sorted())
        XCTAssertEqual(Set(durations).count, durations.count)
        XCTAssertTrue(durations.allSatisfy { (1...480).contains($0) }, "\(durations)")
    }

    /// #26177 — la demande du porteur : 8 min, 15 min, 30 min, 1 h, 4 h, 8 h.
    func test_durations_areTheSixAskedFor() {
        XCTAssertEqual(LiveLocationShareOffer.durations, [8, 15, 30, 60, 240, 480])
    }

    /// Les six puces sont entières et touchables sur le plus petit écran, au texte normal comme au plus grand, et se
    /// lisent dans l'ordre.
    func test_row_theSixDurations_areWholeAndTouchable_onASmallScreen_atEveryTextSize() throws {
        for (name, size) in [("normal", DynamicTypeSize.large), ("ax5", .accessibility5)] {
            let screen = RenderedScreen(LiveLocationShareOfferRow(accentColor: "6366F1") { _ in }.dynamicTypeSize(size),
                                        size: CGSize(width: 320, height: 700))
            let frames = try [8, 15, 30, 60, 240, 480].map {
                try XCTUnwrap(screen.frame(of: "location.live.duration.\($0)"), "\($0) min, \(name)")
            }
            for frame in frames {
                XCTAssertGreaterThanOrEqual(frame.minX, 0, name)
                XCTAssertLessThanOrEqual(frame.maxX, 320, name)
                XCTAssertGreaterThanOrEqual(min(frame.width, frame.height), MeeshyControlSize.tapTarget - 0.01, name)
            }
            for (previous, next) in zip(frames, frames.dropFirst()) {
                XCTAssertFalse(previous.insetBy(dx: 0.5, dy: 0.5).intersects(next), name)
                XCTAssertTrue(next.minY > previous.minY + 1 || next.minX > previous.minX, "\(name) : l'ordre de lecture")
            }
            if let png = screen.snapshotPNG() {
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("position-\(name).png")
                try png.write(to: url)
                print("RECETTE-26177 capture : \(url.path)")
            }
            screen.dismount()
        }
    }

    /// Le texte d'une durée se lit sur sa puce (4,5:1), en clair comme en sombre, quel que soit l'accent de la conversation.
    func test_row_theDurations_areReadable_whateverTheAccent_inLightAndDark() throws {
        for scheme in [ColorScheme.light, .dark] {
            for accent in ["6366F1", "4338CA", "FBBF24", "34D399", "F87171"] {
                let row = LiveLocationShareOfferRow(accentColor: accent) { _ in }
                    .background(MeeshyColors.backgroundPrimary(isDark: scheme == .dark))
                    .dynamicTypeSize(.accessibility5).environment(\.colorScheme, scheme).preferredColorScheme(scheme)
                let screen = RenderedScreen(row, size: CGSize(width: 320, height: 700))
                let chip = try XCTUnwrap(screen.frame(of: "location.live.duration.15"))
                let image = try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))?.cgImage)
                let ratio = try Self.textContrast(in: chip, of: image, scale: CGFloat(image.width) / 320)
                XCTAssertGreaterThanOrEqual(ratio, 4.5, "\(accent) \(scheme)")
                screen.dismount()
            }
        }
    }

    /// Le plus grand contraste d'un pixel de la puce avec son fond, pris à gauche du texte : celui du plein des lettres.
    private static func textContrast(in chip: CGRect, of image: CGImage, scale: CGFloat) throws -> Double {
        let width = image.width, height = image.height
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        try bytes.withUnsafeMutableBytes { buffer in
            let context = try XCTUnwrap(CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                                  bytesPerRow: width * 4, space: space,
                                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        func color(_ x: Int, _ y: Int) -> MeeshyKitRGB {
            let start = (y * width + x) * 4
            return MeeshyKitRGB(red: Double(bytes[start]) / 255, green: Double(bytes[start + 1]) / 255, blue: Double(bytes[start + 2]) / 255)
        }
        let middle = Int(chip.midY * scale)
        let fill = color(Int((chip.minX + 4) * scale), middle)
        let columns = Int((chip.minX + 8) * scale)..<Int((chip.maxX - 8) * scale)
        let rows = (middle - Int(10 * scale))..<(middle + Int(10 * scale))
        return rows.flatMap { y in columns.map { MeeshyKitRGB.contrast(color($0, y), fill) } }.max() ?? 0
    }

    // MARK: Ce qu'elle démarre

    func test_run_startsTheShareOfThisConversation_forTheChosenDuration() async {
        let (sharer, _, _) = await run(.started, isEndToEnd: false)
        XCTAssertEqual(sharer.starts.count, 1)
        XCTAssertEqual(sharer.starts.first?.conversationId, Self.objectId)
        XCTAssertEqual(sharer.starts.first?.durationMinutes, 60)
        XCTAssertEqual(sharer.starts.first?.isEndToEnd, false)
    }

    /// Le chiffrement relu au toucher part avec la demande : l'émetteur refuse alors sans rien relever.
    func test_run_passesTheEncryptionReadAtTheTouch() async {
        let (sharer, toasts, _) = await run(.endToEndEncrypted, isEndToEnd: true)
        XCTAssertEqual(sharer.starts.first?.isEndToEnd, true)
        XCTAssertEqual(toasts.errorMessages, [LiveLocationShareCopy.endToEndEncrypted])
    }

    // MARK: Ce que l'auteur apprend

    func test_run_whenStarted_saysSoWithTheDuration() async {
        let (_, toasts, _) = await run(.started)
        XCTAssertEqual(toasts.successMessages, [LiveLocationShareCopy.started(durationMinutes: 60)])
        XCTAssertTrue(toasts.errorMessages.isEmpty)
    }

    func test_run_whenLocationIsDenied_leadsToTheSettings() async {
        let (_, toasts, settingsOpened) = await run(.locationDenied)
        XCTAssertEqual(toasts.errorMessages, [LiveLocationShareCopy.locationDenied])
        XCTAssertEqual(toasts.errorTapActions.count, 1)
        toasts.errorTapActions.first?()
        XCTAssertEqual(settingsOpened(), 1)
    }

    func test_run_whenWithdrawn_saysNothing() async {
        let (_, toasts, _) = await run(.cancelled)
        XCTAssertTrue(toasts.successMessages.isEmpty)
        XCTAssertTrue(toasts.errorMessages.isEmpty)
    }

    func test_feedback_eachFailure_saysWhyInItsOwnWords() {
        let failures: [ConversationLiveLocationStartOutcome] = [
            .locationUnavailable, .endToEndEncrypted, .refused(code: nil), .offline, .unconfirmed,
        ]
        let messages = failures.compactMap { outcome -> String? in
            guard case .failed(let message) = LiveLocationShareFeedback.of(outcome, durationMinutes: 15) else {
                XCTFail("\(outcome) devrait être un échec")
                return nil
            }
            return message
        }
        XCTAssertEqual(messages.count, failures.count)
        XCTAssertEqual(Set(messages).count, failures.count, "\(messages)")
        XCTAssertTrue(messages.allSatisfy { !$0.isEmpty })
    }

    func test_feedback_aCodedRefusal_isAFailure() {
        XCTAssertEqual(LiveLocationShareFeedback.of(.refused(code: "GLOBAL_ADULTS_ONLY"), durationMinutes: 15),
                       .failed(LiveLocationShareCopy.refused))
    }

    // MARK: Les durées et le temps restant

    func test_duration_namesEachChoiceDifferently() {
        let english = Locale(identifier: "en_US")
        let labels = LiveLocationShareOffer.durations.map { LiveLocationShareCopy.duration(minutes: $0, locale: english) }
        XCTAssertEqual(Set(labels).count, labels.count, "\(labels)")
        for (label, number) in zip(labels, ["8", "15", "30", "1", "4", "8"]) {
            XCTAssertTrue(label.contains(number), "\(labels)")
        }
    }

    func test_remainingMinutes_roundsUp_soTheLastMinuteStillReadsOne() {
        let now = Date(timeIntervalSince1970: 1_797_238_800)
        XCTAssertEqual(LiveLocationShareCopy.remainingMinutes(until: now.addingTimeInterval(3_570), now: now), 60)
        XCTAssertEqual(LiveLocationShareCopy.remainingMinutes(until: now.addingTimeInterval(120), now: now), 2)
        XCTAssertEqual(LiveLocationShareCopy.remainingMinutes(until: now.addingTimeInterval(10), now: now), 1)
        XCTAssertEqual(LiveLocationShareCopy.remainingMinutes(until: now.addingTimeInterval(-30), now: now), 1)
    }

    func test_banner_carriesTheRemainingTime() {
        let english = Locale(identifier: "en_US")
        XCTAssertTrue(LiveLocationShareCopy.banner(remainingMinutes: 42, locale: english).contains("42"))
    }
}

/// #24832 — « Aussi dans nos conversations » : qui reçoit la carte en direct, pour combien de temps, ce qui est sauté et
/// pourquoi, et l'arrêt du partage qui arrête la carte postée chez la personne.
@MainActor
final class LiveLocationAlsoInConversationsTests: XCTestCase {

    private final class StoppingSharer: ConversationLiveLocationSharing {
        var shares: [String: ConversationLiveLocationShare] = [:]
        private(set) var stopped: [String] = []

        func start(conversationId: String, durationMinutes: Int, isEndToEnd: Bool) async
            -> ConversationLiveLocationStartOutcome { .started }
        func stop(conversationId: String) { stopped.append(conversationId) }
        func abandon() {}
    }

    private static func share(_ conversationId: String) -> ConversationLiveLocationShare {
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        return ConversationLiveLocationShare(conversationId: conversationId, durationMinutes: 60, startedAt: start,
                                             expiresAt: start.addingTimeInterval(3_600), precision: .exact,
                                             origin: SharedLocationFix(latitude: 45.76, longitude: 4.83)!)
    }

    // MARK: Le plan

    func test_decision_sendsToEachPersonReached_once_inTheOrderOfTheGesture() {
        let decision = LiveLocationAlsoInConversations.decision(reached: ["b", "a", "b"], term: .bounded(.oneHour),
                                                                isOn: true, isFixedPoint: false)
        XCTAssertEqual(decision, .send(.init(userIds: ["b", "a"], durationMinutes: 60)))
    }

    func test_decision_eightHours_andUntilStopped_bothBecomeTheGatewayCeiling() {
        XCTAssertEqual(LiveLocationAlsoInConversations.durationMinutes(for: .bounded(.eightHours)), 480)
        XCTAssertEqual(LiveLocationAlsoInConversations.durationMinutes(for: .untilStopped), 480)
        XCTAssertEqual(LiveLocationAlsoInConversations.ceilingMinutes, LiveLocationShareOffer.durations.max())
    }

    func test_decision_optionOff_skipsEveryone() {
        let decision = LiveLocationAlsoInConversations.decision(reached: ["a"], term: .bounded(.oneHour),
                                                                isOn: false, isFixedPoint: false)
        XCTAssertEqual(decision, .skip(.optionOff))
    }

    func test_decision_aFixedPoint_isNotLive_andPostsNoCard() {
        let decision = LiveLocationAlsoInConversations.decision(reached: ["a"], term: .bounded(.oneHour),
                                                                isOn: true, isFixedPoint: true)
        XCTAssertEqual(decision, .skip(.fixedPoint))
    }

    func test_decision_nobodyReached_postsNothing() {
        let decision = LiveLocationAlsoInConversations.decision(reached: [], term: .bounded(.oneHour),
                                                                isOn: true, isFixedPoint: false)
        XCTAssertEqual(decision, .skip(.nobodyReached))
    }

    /// Une personne trouvée sur la plateforme, hors de mes cercles, ne reçoit ma position QUE dans notre conversation :
    /// l'option coupée ne la retient pas (#25032).
    func test_decision_conversationOnly_isSentEvenWithTheOptionOff_afterThoseReached() {
        let decision = LiveLocationAlsoInConversations.decision(reached: ["a"], term: .bounded(.oneHour),
                                                                isOn: false, isFixedPoint: false,
                                                                conversationOnly: ["p", "p"])
        XCTAssertEqual(decision, .send(.init(userIds: ["p"], durationMinutes: 60)))
    }

    func test_decision_conversationOnly_followsThoseReachedWhenTheOptionIsOn() {
        let decision = LiveLocationAlsoInConversations.decision(reached: ["a"], term: .untilStopped,
                                                                isOn: true, isFixedPoint: false,
                                                                conversationOnly: ["p", "a"])
        XCTAssertEqual(decision, .send(.init(userIds: ["a", "p"], durationMinutes: 480)))
    }

    func test_option_isOnByDefault() {
        XCTAssertTrue(LiveLocationAlsoInConversations.isOnByDefault)
    }

    // MARK: L'envoi et l'arrêt lié

    func test_run_sendsEachPerson_andLinksOnlyThoseWhoseCardStarted() async {
        let links = LiveLocationPeopleLinks(sharer: StoppingSharer())
        var asked: [(String, Int)] = []
        await LiveLocationAlsoInConversations.run(.init(userIds: ["a", "b"], durationMinutes: 480), links: links,
                                                  send: { userId, minutes in
                                                      asked.append((userId, minutes))
                                                      return userId == "a" ? "conv-a" : nil
                                                  })
        XCTAssertEqual(asked.map(\.0), ["a", "b"])
        XCTAssertEqual(asked.map(\.1), [480, 480])
        XCTAssertEqual(links.conversation(for: "a"), "conv-a")
        XCTAssertNil(links.conversation(for: "b"), "une conversation chiffrée ou fermée ne laisse aucun lien")
    }

    func test_stop_stopsTheLiveCardPostedForThatPerson_once() {
        let sharer = StoppingSharer()
        sharer.shares["conv-a"] = Self.share("conv-a")
        let links = LiveLocationPeopleLinks(sharer: sharer)
        links.link(userId: "a", conversationId: "conv-a")
        links.stop(for: "a")
        links.stop(for: "a")
        XCTAssertEqual(sharer.stopped, ["conv-a"])
    }

    func test_stop_aCardAlreadyEnded_isLeftAlone() {
        let sharer = StoppingSharer()
        let links = LiveLocationPeopleLinks(sharer: sharer)
        links.link(userId: "a", conversationId: "conv-a")
        links.stop(for: "a")
        XCTAssertTrue(sharer.stopped.isEmpty)
    }

    func test_stop_someoneElse_leavesTheOtherCardsRunning() {
        let sharer = StoppingSharer()
        sharer.shares["conv-a"] = Self.share("conv-a")
        let links = LiveLocationPeopleLinks(sharer: sharer)
        links.link(userId: "a", conversationId: "conv-a")
        links.stop(for: "b")
        XCTAssertTrue(sharer.stopped.isEmpty)
        XCTAssertEqual(links.conversation(for: "a"), "conv-a")
    }

    // MARK: Le câblage

    func test_sheet_offersTheOption_sendsAfterTheShare_andStopsTheLinkedCard() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let sheet = try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/SharedLocation/Map/ShareMyLocationSheet.swift"), encoding: .utf8)
        let row = try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/SharedLocation/ProfileShareLocationRow.swift"), encoding: .utf8)
        XCTAssertTrue(sheet.contains("sharedLocation.share.alsoInConversations"), "l'interrupteur est dans les réglages")
        XCTAssertTrue(sheet.contains("postLiveCards(to: sent, conversationOnly: reach.conversation)"), "les cartes partent après le partage abouti, la plateforme comprise (#25032)")
        XCTAssertTrue(sheet.contains("isFixedPoint: false"))
        let stop = try String(contentsOf: root.appendingPathComponent(
            "Meeshy/Features/SharedLocation/AnchoredOutcomeNote.swift"), encoding: .utf8)
        XCTAssertTrue(stop.contains("LiveLocationPeopleLinks.shared.stop(for: userId)"), "l'arrêt coupe la carte liée, au site unique")
        XCTAssertTrue(sheet.contains("SharedLocationStop.run(userId, center: center)"), "Arrêter, dans la feuille")
        XCTAssertTrue(row.contains("SharedLocationStop.run(userId, center: center)"), "Arrêter, sur la fiche")
    }
}
