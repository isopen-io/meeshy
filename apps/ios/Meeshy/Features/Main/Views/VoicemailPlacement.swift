// apps/ios/Meeshy/Features/Main/Views/VoicemailPlacement.swift

import Foundation
import MeeshySDK

/// **La messagerie se range sous son appel (#21265, planche `docs/product/planche-origine-et-audios.html` § 5).**
///
/// Une pièce que la passerelle a gardée `voicemail` porte l'appel qu'elle suit (`voicemailCallId`) ; le fil la pose
/// juste sous le résumé de CET appel, dans l'ordre où elles sont arrivées, même quand un autre message s'est glissé
/// entre les deux. Sans résumé dans la fenêtre, ou rétrogradée en vocal ordinaire, elle reste à son heure. Même loi
/// que le web (`voicemailsUnderTheirCall`) et Android.
///
/// La loi ne lit que les deux blobs qui la concernent, en facettes minimales, et seulement si la fenêtre contient
/// au moins un résumé d'appel : une conversation sans appel ne paie qu'un parcours. Quand un appel a deux résumés
/// dans la fenêtre (le direct puis le terminal), la messagerie suit le DERNIER, et n'apparaît jamais deux fois.
nonisolated enum VoicemailPlacement {

    static func underTheirCall(_ records: [MessageRecord]) -> [MessageRecord] {
        let anchors = records.reduce(into: [String: String]()) { anchors, record in
            if let callId = noticedCall(of: record) { anchors[callId] = record.localId }
        }
        guard !anchors.isEmpty else { return records }
        let tucked = records.compactMap { record -> (record: MessageRecord, anchor: String)? in
            guard let callId = followedCall(of: record), let anchor = anchors[callId] else { return nil }
            return (record, anchor)
        }
        guard !tucked.isEmpty else { return records }
        let tuckedIds = Set(tucked.map(\.record.localId))
        return records
            .filter { !tuckedIds.contains($0.localId) }
            .flatMap { record in [record] + tucked.filter { $0.anchor == record.localId }.map(\.record) }
    }

    nonisolated private struct CallFacet: Decodable {
        let kind: String?
        let callId: String?
    }

    nonisolated private struct PieceFacet: Decodable {
        let audioKind: String?
        let voicemailCallId: String?
    }

    private static let voicemailMark = Data(AudioKind.voicemail.rawValue.utf8)

    private static func noticedCall(of record: MessageRecord) -> String? {
        guard let json = record.callSummaryJson,
              let facet = try? JSONDecoder().decode(CallFacet.self, from: json),
              facet.kind == "call" || facet.kind == "call-live" else { return nil }
        return AudioKind.callId(wire: facet.callId)
    }

    private static func followedCall(of record: MessageRecord) -> String? {
        guard let json = record.attachmentsJson,
              json.range(of: voicemailMark) != nil,
              let pieces = try? JSONDecoder().decode([PieceFacet].self, from: json) else { return nil }
        return pieces.lazy
            .filter { AudioKind(wire: $0.audioKind) == .voicemail }
            .compactMap { AudioKind.callId(wire: $0.voicemailCallId) }
            .first
    }
}
