// apps/ios/Meeshy/Features/Main/Views/MessageListViewController+RowGrouping.swift

import Foundation
import MeeshySDK

// Le regroupement des rangées du fil : une même loi (`MessageDayGrouping`) pour la queue des bulles et la tête des rangées plates (#10758).

enum MessageRowGrouping {

    /// Un message SUPPRIMÉ n'est plus une prise de parole : tête de groupe, il emportait l'avatar (#24664).
    static func candidate(of record: MessageRecord) -> MessageDayGrouping.GroupCandidate {
        .init(
            senderId: record.senderId,
            isSystem: record.messageSource == MeeshyMessage.MessageSource.system.rawValue || record.deletedAt != nil,
            createdAt: record.createdAt
        )
    }

    static func candidate(of message: MeeshyMessage) -> MessageDayGrouping.GroupCandidate {
        .init(
            senderId: message.senderId,
            isSystem: message.messageSource == .system || message.deletedAt != nil,
            createdAt: message.createdAt
        )
    }

    static func isLastInGroup(
        _ current: MessageDayGrouping.GroupCandidate,
        at index: Int?,
        in records: [MessageRecord]
    ) -> Bool {
        guard let index, index + 1 < records.count else { return true }
        return MessageDayGrouping.isGroupTail(current: current, next: candidate(of: records[index + 1]))
    }

    static func isFirstInGroup(
        _ current: MessageDayGrouping.GroupCandidate,
        at index: Int?,
        in records: [MessageRecord]
    ) -> Bool {
        guard let index, index > 0 else { return true }
        return MessageDayGrouping.isGroupHead(previous: candidate(of: records[index - 1]), current: current)
    }

    /// Les voisins d'une rangée dans l'ordre AFFICHÉ (#21265) : ceux de la préparation quand elle connaît la
    /// rangée, ceux du store sinon — l'index et la fenêtre viennent toujours de la MÊME source.
    static func displayedWindow(
        of localId: String, prep: MessageListSnapshotPrep?, store: MessageStore
    ) -> (index: Int?, records: [MessageRecord]) {
        if let prep, let index = prep.displayedIndex(of: localId) { return (index, prep.displayedRecords) }
        return (store.index(of: localId), store.messages)
    }

    static func isFirstInGroup(
        _ current: MessageDayGrouping.GroupCandidate, localId: String, prep: MessageListSnapshotPrep?, store: MessageStore
    ) -> Bool {
        let window = displayedWindow(of: localId, prep: prep, store: store)
        return isFirstInGroup(current, at: window.index, in: window.records)
    }

    static func isLastInGroup(
        _ current: MessageDayGrouping.GroupCandidate, localId: String, prep: MessageListSnapshotPrep?, store: MessageStore
    ) -> Bool {
        let window = displayedWindow(of: localId, prep: prep, store: store)
        return isLastInGroup(current, at: window.index, in: window.records)
    }
}
