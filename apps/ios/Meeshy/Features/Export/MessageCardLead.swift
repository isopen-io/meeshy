import Foundation
import MeeshySDK

/// L'œuvre composée d'une carte (scène, story) : son fichier se rend APRÈS
/// l'ouverture ; `posterURL` la montre en attendant.
struct MessageCardLead {
    let id: String
    var posterURL: String? = nil
    let render: @MainActor () async -> URL?

    static let videoExtensions: Set<String> = ["mp4", "mov", "m4v"]

    var placeholder: MessageCardSubjectMedia {
        MessageCardSubjectMedia(media: MessageCardMedia(id: id, kind: .video, aspect: Double(SceneShape.aspect)),
                                fileURL: "", posterURL: posterURL)
    }

    /// La vignette de l'œuvre : celle du serveur, sinon la photo elle-même.
    static func poster(of media: FeedMedia?) -> String? {
        guard let media else { return nil }
        if let thumbnail = media.thumbnailUrl, !thumbnail.isEmpty { return thumbnail }
        guard media.type == .image, let url = media.url, !url.isEmpty else { return nil }
        return url
    }

    func media(rendered file: URL) -> MessageCardSubjectMedia {
        let kind: MessageCardMediaKind = Self.videoExtensions.contains(file.pathExtension.lowercased()) ? .video : .image
        return MessageCardSubjectMedia(media: MessageCardMedia(id: id, kind: kind, aspect: Double(SceneShape.aspect)),
                                       fileURL: file.absoluteString)
    }
}

extension MessageCardSubject {
    func replacing(lead: MessageCardSubjectMedia) -> MessageCardSubject {
        MessageCardSubject(quoted: quoted, reply: reply, sentAt: sentAt, quotedAt: quotedAt,
                           media: media.map { $0.media.id == lead.media.id ? lead.by($0.author) : $0 },
                           heroID: heroID, kind: kind)
    }
}
