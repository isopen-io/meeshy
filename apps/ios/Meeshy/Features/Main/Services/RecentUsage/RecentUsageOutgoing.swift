import Foundation
import MeeshySDK

/// **Ce qu'un message qui part dépose dans les récents** (#23181), lu en UNE
/// fois à son départ (`MessageDeparture`) : les images, vidéos et sons joints,
/// le sticker, et les émojis du texte. Un sticker est compté comme sticker,
/// jamais comme l'image qui le porte. Un groupe de médias part sur la ligne
/// optimiste posée au toucher (`reusedClientMessageId`), avec ses pièces
/// SERVEUR : il compte, et un renvoi ne fait que remonter le même usage.
nonisolated enum RecentUsageOutgoing {

    static func entries(for outgoing: OutgoingMessage, at date: Date = Date()) -> [RecentUsageEntry] {
        let media = outgoing.sticker.map { sticker(of: $0, previews: outgoing.attachments.previews, at: date) }
            ?? attachments(outgoing.attachments.previews ?? [], at: date)
        let emojis = RecentEmojiHistory.emojis(in: outgoing.content)
            .map { RecentUsageEntry(kind: .emoji, id: $0, usedAt: date) }
        return media + emojis
    }

    private static func attachments(_ previews: [MeeshyMessageAttachment], at date: Date) -> [RecentUsageEntry] {
        previews.compactMap { preview in
            kind(of: preview).map {
                RecentUsageEntry(kind: $0, id: preview.id, usedAt: date,
                                 thumbnailURL: thumbnail(of: preview), title: preview.originalName.nilIfEmpty)
            }
        }
    }

    private static func kind(of preview: MeeshyMessageAttachment) -> RecentUsageKind? {
        switch preview.kind {
        case .image: return .image
        case .video: return .video
        case .audio: return .sound
        default: return nil
        }
    }

    private static func sticker(of sticker: MessageSticker, previews: [MeeshyMessageAttachment]?, at date: Date) -> [RecentUsageEntry] {
        let id = [sticker.stickerId, sticker.templateId, sticker.emoji].compactMap { $0?.nilIfEmpty }.first
        guard let id else { return [] }
        let entry = RecentUsageEntry(kind: .sticker, id: id, usedAt: date, thumbnailURL: previews?.first.flatMap(thumbnail(of:)))
        let isEmojiSticker = (sticker.templateId?.isEmpty ?? true) && sticker.stickerId == nil
        let emoji = sticker.emoji?.nilIfEmpty.flatMap { isEmojiSticker ? RecentUsageEntry(kind: .emoji, id: $0, usedAt: date) : nil }
        return [entry] + (emoji.map { [$0] } ?? [])
    }

    private static func thumbnail(of preview: MeeshyMessageAttachment) -> String? {
        (preview.thumbnailUrl ?? "").nilIfEmpty ?? preview.fileUrl.nilIfEmpty
    }
}

private extension String {
    nonisolated var nilIfEmpty: String? { isEmpty ? nil : self }
}
