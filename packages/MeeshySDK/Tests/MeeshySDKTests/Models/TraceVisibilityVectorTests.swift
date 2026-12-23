import Foundation
import Testing
@testable import MeeshySDK

/// Rejoue la table commune de la loi des traces du mode fantôme (#25120, #25125) : le miroir Swift rend, pour chaque
/// document `privacy`, ce que rend `packages/shared/utils/trace-visibility.ts`. Le TypeScript a raison sur divergence.
struct TraceVisibilityVectorTests {

    private struct Sharing: Decodable {
        let _label: String
        let stored: PrivacyPreferences
        let shares: [String: Bool]
        let ghostState: String
    }

    private struct Toggle: Decodable {
        let _label: String
        let stored: PrivacyPreferences
        let kind: String
        let shares: Bool
        let expected: [String: Bool]
        let sharesAfter: [String: Bool]
        let ghostStateAfter: String
    }

    private struct GhostPatch: Decodable {
        let _label: String
        let stored: PrivacyPreferences
        let on: Bool
        let expected: [String: Bool]
        let sharesAfter: [String: Bool]
        let ghostStateAfter: String
    }

    private struct Reciprocity: Decodable {
        let bloodBond: Bool
        let isSelf: Bool
        let viewerShares: Bool
        let subjectShares: Bool
        let disclosed: Bool
        let visible: Bool
    }

    private struct Vectors: Decodable {
        let kinds: [String]
        let preferenceKeys: [String: String]
        let sharing: [Sharing]
        let toggle: [Toggle]
        let ghostPatch: [GhostPatch]
        let reciprocity: [Reciprocity]
    }

    private static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/trace-visibility.vectors.json")
    }()

    private static func load() throws -> Vectors {
        try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: fileURL))
    }

    private static func shares(of preferences: PrivacyPreferences) -> [String: Bool] {
        Dictionary(uniqueKeysWithValues: TraceKind.allCases.map { ($0.rawValue, preferences.sharesTrace($0)) })
    }

    /// Les clés POSÉES du document, telles qu'elles partent sur le fil.
    private static func encodedFlags(of preferences: PrivacyPreferences) throws -> [String: Bool] {
        let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(preferences))
        return (object as? [String: Any] ?? [:]).compactMapValues { $0 as? Bool }
    }

    private static func mismatchedKeys(_ expected: [String: Bool], in preferences: PrivacyPreferences) throws -> [String] {
        let flags = try encodedFlags(of: preferences)
        return expected.filter { flags[$0.key] != $0.value }.keys.sorted()
    }

    @Test func kindsAndKeys_matchTheSharedLaw() throws {
        let vectors = try Self.load()
        #expect(TraceKind.allCases.map(\.rawValue) == vectors.kinds)
        #expect(Dictionary(uniqueKeysWithValues: TraceKind.allCases.map { ($0.rawValue, $0.preferenceKey) }) == vectors.preferenceKeys)
    }

    @Test func sharingVectors_matchTheSharedLaw() throws {
        let vectors = try Self.load().sharing
        #expect(vectors.count >= 18)
        let failures = vectors.filter {
            Self.shares(of: $0.stored) != $0.shares || $0.stored.traceGhostState.rawValue != $0.ghostState
        }.map(\._label)
        #expect(failures.isEmpty, "divergences : \(failures)")
    }

    @Test func toggleVectors_matchTheSharedLaw() throws {
        let vectors = try Self.load().toggle
        #expect(vectors.count >= 13)
        let failures = try vectors.filter { vector in
            guard let kind = TraceKind(rawValue: vector.kind) else { return true }
            var preferences = vector.stored
            preferences.setSharesTrace(vector.shares, for: kind)
            return try !Self.mismatchedKeys(vector.expected, in: preferences).isEmpty
                || Self.shares(of: preferences) != vector.sharesAfter
                || preferences.traceGhostState.rawValue != vector.ghostStateAfter
        }.map(\._label)
        #expect(failures.isEmpty, "divergences : \(failures)")
    }

    @Test func ghostPatchVectors_matchTheSharedLaw() throws {
        let vectors = try Self.load().ghostPatch
        #expect(vectors.count >= 6)
        let failures = try vectors.filter { vector in
            var preferences = vector.stored
            preferences.setTraceGhost(vector.on)
            return try !Self.mismatchedKeys(vector.expected, in: preferences).isEmpty
                || Self.shares(of: preferences) != vector.sharesAfter
                || preferences.traceGhostState.rawValue != vector.ghostStateAfter
        }.map(\._label)
        #expect(failures.isEmpty, "divergences : \(failures)")
    }

    @Test func reciprocityVectors_matchTheSharedLaw() throws {
        let vectors = try Self.load().reciprocity
        #expect(vectors.count == 32)
        let failures = vectors.filter {
            TraceVisibility.isVisible(
                isSelf: $0.isSelf, bloodBond: $0.bloodBond, viewerShares: $0.viewerShares,
                subjectShares: $0.subjectShares, disclosed: $0.disclosed
            ) != $0.visible
        }
        #expect(failures.isEmpty)
    }

    @Test func bloodBond_liftsTheGhost_inBothDirections() throws {
        let between = try Self.load().reciprocity.filter { $0.bloodBond && !$0.isSelf }
        #expect(between.count == 8)
        #expect(between.filter { !$0.visible }.isEmpty)
        #expect(TraceVisibility.isVisible(isSelf: false, bloodBond: false, viewerShares: false, subjectShares: true, disclosed: false) == false)
    }

    @Test func untouchedDocument_keepsItsNewKeysOffTheWire() throws {
        let flags = try Self.encodedFlags(of: .defaults)
        let newKeys = ["showDeliveryReceipts", "showStoryViews", "showConversationPresence", "showMediaConsumption"]
        #expect(newKeys.filter { flags[$0] != nil }.isEmpty)
    }

    @Test func storedNewKeys_surviveARoundTrip() throws {
        let json = Data(#"{"showReadReceipts":true,"showDeliveryReceipts":false,"showStoryViews":false}"#.utf8)
        let decoded = try JSONDecoder().decode(PrivacyPreferences.self, from: json)
        let flags = try Self.encodedFlags(of: decoded)
        #expect(flags["showDeliveryReceipts"] == false)
        #expect(flags["showStoryViews"] == false)
        #expect(flags["showConversationPresence"] == nil)
        #expect(decoded.sharesTrace(.read) == false)
    }

    @Test func retainedTraces_listsWhatIsHeldBack_inLawOrder() {
        var preferences = PrivacyPreferences.defaults
        #expect(preferences.retainedTraces.isEmpty)
        preferences.setSharesTrace(false, for: .storyView)
        preferences.setSharesTrace(false, for: .delivery)
        #expect(preferences.retainedTraces == [.delivery, .read, .storyView, .mediaConsumption])
    }
}
