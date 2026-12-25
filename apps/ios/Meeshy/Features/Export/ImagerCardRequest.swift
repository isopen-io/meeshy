import Foundation
import MeeshySDK
import MeeshyUI

@MainActor
enum ImagerCardRequest {

    static var currentViewer: MessageCardSubject.Viewer {
        let user = AuthManager.shared.currentUser
        return MessageCardSubject.Viewer(id: user?.id ?? "", displayName: user?.displayName, username: user?.username)
    }

    /// Une publication s'image-t-elle ? Sans lire le lecteur ni ses langues : la réponse ne dépend que
    /// du contenu, et elle se pose au rendu de chaque carte.
    static func offers(_ post: FeedPost) -> Bool {
        isComposed(post) || MessageCardSubject.of(post: post, viewer: anonymousViewer, preferredLanguages: [],
                                                  read: MessageTextRenderer.plainText) != nil
    }

    private static let anonymousViewer = MessageCardSubject.Viewer(id: "", displayName: nil, username: nil)

    static func isComposed(_ post: FeedPost) -> Bool {
        ReelSceneRouting.sceneDocument(for: post) != nil || post.storyEffects != nil
    }

    static func post(_ post: FeedPost, quick: Bool = false,
                     viewer: MessageCardSubject.Viewer? = nil,
                     preferredLanguages: [String]? = nil,
                     service: StoryPhotoSaveService = .shared) -> MessageCardExportRequest? {
        let viewer = viewer ?? currentViewer
        let lead = isComposed(post) ? MessageCardLead(id: "scene:\(post.id)", posterURL: MessageCardLead.poster(of: post.media.first)) { await service.renderSceneFile(of: post) } : nil
        var painted = post
        if lead != nil { painted.media = [] }
        let audio = MessageCardExportMenu.servedAudioLanguages(
            of: painted.media, originalLanguage: post.originalLanguage,
            prism: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .voice))
        guard let subject = MessageCardSubject.of(
            post: painted, viewer: viewer,
            preferredLanguages: preferredLanguages ?? ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post),
            read: MessageTextRenderer.plainText, audioLanguages: audio,
            leadMedia: lead.map { [$0.placeholder] } ?? []
        ) else { return nil }
        return request(subject, accentColor: post.authorColor, viewer: viewer, quick: quick, lead: lead)
    }

    static func story(_ story: StoryItem, author: StoryExportAuthor?, accentColor: String, quick: Bool = false,
                      service: StoryPhotoSaveService = .shared) -> MessageCardExportRequest {
        let lead = MessageCardLead(id: "story:\(story.id)", posterURL: MessageCardLead.poster(of: story.media.first)) { await service.renderStoryWorkFile(of: story, author: author) }
        return work(lead: lead, authorName: author?.name, sentAt: story.createdAt, kind: .story, accentColor: accentColor, quick: quick)
    }

    static func scene(_ scene: GallerySceneItem, accentColor: String, quick: Bool = false,
                      service: StoryPhotoSaveService = .shared) -> MessageCardExportRequest {
        let lead = MessageCardLead(id: scene.id, posterURL: scene.thumbnailURL) { await service.renderSceneFile(of: scene) }
        return work(lead: lead, authorName: scene.authorUsername, sentAt: scene.carrier.createdAt, kind: ImagerKind.of(support: scene.contentType, supportPainted: true, comment: false) ?? .post,
                    accentColor: accentColor, quick: quick)
    }

    private static func work(lead: MessageCardLead, authorName: String?, sentAt: Date, kind: ImagerKind, accentColor: String,
                             quick: Bool) -> MessageCardExportRequest {
        let name = authorName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let reply = MessageCardPart(author: name.isEmpty ? "Meeshy" : name, text: "", handle: name.isEmpty ? nil : name)
        let signed = MessageCardMediaAuthor(name: reply.author, handle: reply.handle)
        let subject = MessageCardSubject(quoted: nil, reply: reply, sentAt: sentAt,
                                         media: [lead.placeholder.by(signed)], kind: kind)
        return request(subject, accentColor: accentColor, viewer: currentViewer, quick: quick, lead: lead)
    }

    private static func request(_ subject: MessageCardSubject, accentColor: String, viewer: MessageCardSubject.Viewer,
                                quick: Bool, lead: MessageCardLead?) -> MessageCardExportRequest {
        MessageCardExportRequest(
            subject: subject,
            languages: [],
            subjectIn: { _ in nil },
            handle: viewer.username,
            conversationTitle: nil,
            accentColor: accentColor,
            quick: quick,
            isEndToEndEncrypted: false,
            lead: lead
        )
    }
}

extension MessageCardExportRequest {
    var quickly: MessageCardExportRequest {
        MessageCardExportRequest(subject: subject, languages: languages, subjectIn: subjectIn, handle: handle,
                                 conversationTitle: conversationTitle, accentColor: accentColor, quick: true,
                                 isEndToEndEncrypted: isEndToEndEncrypted,
                                 composition: composition, lead: lead, openPieces: openPieces)
    }

    /// Une pièce chiffrée ne se lit qu'au coffre : ce que l'appareil n'a pas encore déchiffré l'est ici, par la voie du
    /// transfert, qui ne connaît que ce que le coffre a authentifié. `nil` : rien n'est chiffré.
    static func opening(_ messages: [Message], with copier: @escaping @MainActor () -> ShareDeviceCopier = { ShareDeviceCopier() }) -> (@MainActor () async -> Void)? {
        let sealed = messages.filter { $0.isCopyableFromDevice && $0.attachments.contains(where: \.isEncrypted) }
        guard !sealed.isEmpty else { return nil }
        return {
            for message in sealed { _ = await copier().content(of: message, piece: nil) }
        }
    }
}
