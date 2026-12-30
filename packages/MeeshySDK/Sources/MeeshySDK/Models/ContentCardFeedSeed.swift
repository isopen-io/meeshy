import Foundation

/// **La carte d'un contenu que le fil tient déjà** (#19365) — la même carte que `init(post:)`, lue sur le `FeedPost`
/// du cache du fil au lieu de la réponse de `GET /posts/:id`. Une bulle qui cite un post vu dans le fil le montre
/// ainsi dès sa première image ; la lecture réseau qui suit le revalide en silence.
///
/// Le fil garde l'ORIGINAL et ses traductions : le texte se relit par le Prisme du lecteur de la carte
/// (`PrismTranslationResolver`, la descente unique), jamais sur `translatedContent`, que le fil a résolu pour
/// lui-même. Ce que le fil ne garde pas reste inconnu, jamais inventé : la vue du lecteur (`isViewedByMe == nil`),
/// l'humeur et la durée du son de fond.
extension ContentCard {

    public init(feedPost post: FeedPost, preferredLanguages: [String], announcedKind: PostType? = nil) {
        let shown = FeedShownContent(post: post)
        let portrait = shown.type == .reel || shown.type == .story
        let pages = shown.media.filter { $0.type == .image || $0.type == .video }.map { Media($0, portrait: portrait) }
        postId = post.id
        kind = Self.postType(of: post.type) ?? announcedKind ?? .post
        author = Author(shown.author)
        createdAt = shown.createdAt
        text = Self.nonBlank(
            PrismTranslationResolver.resolve(originalLanguage: shown.originalLanguage, translations: shown.translations,
                                             preferredLanguages: preferredLanguages)?.text ?? shown.content
        )
        textVersions = TextVersions(content: shown.content, originalLanguage: shown.originalLanguage,
                                    translationTexts: shown.translations, servedText: text)
        moodEmoji = shown.type == .status ? Self.nonBlank(shown.moodEmoji) : nil
        media = pages.first
        extraMediaCount = pages.isEmpty ? 0 : max(0, shown.media.count - 1)
        stats = Stats(views: post.viewCount, likes: post.likes, comments: post.commentCount, bookmarks: post.bookmarkCount)
        visibility = Self.audience(own: post.visibility, original: post.repost?.visibility)
        isBookmarkedByMe = post.isBookmarkedByMe
        isLikedByMe = post.isLiked
        isViewedByMe = nil
        ownerId = post.authorId
        imagerSeed = PublicationVisualSeed(publicationId: shown.id)
        scene = Scene(feedShown: shown)
        visual = Self.visual(pages: pages, sound: Sound(feedShown: shown), document: scene?.document)
    }
}

/// Le contenu dont la carte montre l'auteur, le texte et les médias, lu sur le fil : le post lui-même, ou l'original
/// d'une republication qui n'a ni texte ni média — la règle de `ShownContent`.
struct FeedShownContent {
    let id: String
    let type: PostType?
    let author: APIAuthor
    let createdAt: Date
    let content: String?
    let originalLanguage: String?
    /// Langue → texte traduit.
    let translations: [String: String]
    let moodEmoji: String?
    let media: [FeedMedia]
    let storyEffects: StoryEffects?
    let audioUrl: String?

    init(post: FeedPost) {
        let isBareRepost = ContentCard.nonBlank(post.content) == nil && post.media.isEmpty
        guard isBareRepost, let original = post.repost else {
            self.init(own: post)
            return
        }
        self.init(id: original.id, type: original.type,
                  author: Self.seededAuthor(id: original.authorId, name: original.author,
                                            username: original.authorUsername, avatar: original.authorAvatarURL),
                  createdAt: original.timestamp, content: original.content, originalLanguage: original.originalLanguage,
                  translations: (original.translations ?? [:]).mapValues(\.text), moodEmoji: original.moodEmoji,
                  media: original.media, storyEffects: original.storyEffects, audioUrl: original.audioUrl)
    }

    /// Le post lui-même, même s'il republie : la vignette de « mes contenus » (`ContentCard.Showcase`).
    init(own post: FeedPost) {
        self.init(id: post.id, type: post.type,
                  author: Self.seededAuthor(id: post.authorId, name: post.author,
                                            username: post.authorUsername, avatar: post.authorAvatarURL),
                  createdAt: post.timestamp, content: post.content, originalLanguage: post.originalLanguage,
                  translations: (post.translations ?? [:]).mapValues(\.text), moodEmoji: nil,
                  media: post.media, storyEffects: post.storyEffects, audioUrl: post.audioUrl)
    }

    private init(id: String, type: String?, author: APIAuthor, createdAt: Date, content: String,
                 originalLanguage: String?, translations: [String: String], moodEmoji: String?, media: [FeedMedia],
                 storyEffects: StoryEffects?, audioUrl: String?) {
        self.id = id
        self.type = ContentCard.postType(of: type)
        self.author = author
        self.createdAt = createdAt
        self.content = content.isEmpty ? nil : content
        self.originalLanguage = originalLanguage
        self.translations = translations
        self.moodEmoji = moodEmoji
        self.media = media
        self.storyEffects = storyEffects
        self.audioUrl = audioUrl
    }

    /// Le fil garde `APIAuthor.name` (le nom affiché, sinon le pseudo) : un nom égal au pseudo n'en était pas un.
    private static func seededAuthor(id: String, name: String, username: String?, avatar: String?) -> APIAuthor {
        APIAuthor(id: id, username: username, displayName: name == username ? nil : name, avatar: avatar)
    }
}

extension ContentCard.Sound {
    /// Le premier média audio du contenu, sinon son son de fond (`audioUrl`) — dont le fil ne garde pas la durée.
    init?(feedShown shown: FeedShownContent) {
        if let audio = shown.media.first(where: { $0.type == .audio }), let url = ContentCard.nonBlank(audio.url) {
            self.init(attachmentId: audio.id, url: url, durationSeconds: audio.duration, audioKind: audio.audioKind,
                      fileName: audio.audioKind == .file ? ContentCard.nonBlank(audio.fileName) : nil)
            return
        }
        guard let url = ContentCard.nonBlank(shown.audioUrl) else { return nil }
        self.init(attachmentId: "\(shown.id)-audio", url: url, durationSeconds: nil)
    }
}

extension ContentCard.Scene {
    init?(feedShown shown: FeedShownContent) {
        guard let effects = shown.storyEffects, let document = effects.canvasV3, !document.scenes.isEmpty else {
            return nil
        }
        carrierId = shown.id
        content = shown.content
        createdAt = shown.createdAt
        self.document = document
        self.effects = effects
        media = shown.media
        floorHex = shown.author.storyAccentHex
    }
}
