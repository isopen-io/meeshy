import Foundation

// MARK: - API Post Models

public struct APIAuthor: Codable, Sendable, ProfileDecorWearer {
    public let id: String
    public internal(set) var username: String?
    public internal(set) var displayName: String?
    public internal(set) var avatar: String?

    /// Présence auteur — servie UNIQUEMENT par le chemin stories du gateway
    /// (`storyAuthorSelect` : feed complet + projection tray) pour que
    /// l'interstitiel d'identité du viewer résolve la présence AU moment du
    /// switch de groupe. `nil` sur tous les autres payloads (posts, comments,
    /// viewers) et sur les caches antérieurs — décodage rétro-compatible.
    public let isOnline: Bool?
    public let lastActiveAt: Date?
    /// Le contour d'avatar équipé (#10945), servi avec la personne. Additif et tolérant : absent
    /// (ancien serveur, aucun contour) ⇒ `nil` ; illisible ⇒ aucun contour (`avatarRing == nil`).
    public internal(set) var profileDecor: ServedProfileDecor?
    /// La version de l'identité du compte (#23242). Le fil et les commentaires servis à un client qui annonce leur
    /// capacité retirent le reste d'une personne connue (#23294) : `SurfaceIdentityHydrator` le complète.
    public var identityVersion: String? = nil

    public var name: String { displayName ?? username ?? "Anonymous" }

    public init(id: String, username: String?, displayName: String?, avatar: String?,
                isOnline: Bool? = nil, lastActiveAt: Date? = nil, profileDecor: ServedProfileDecor? = nil) {
        self.profileDecor = profileDecor
        self.id = id
        self.username = username
        self.displayName = displayName
        self.avatar = avatar
        self.isOnline = isOnline
        self.lastActiveAt = lastActiveAt
    }
}

public struct APIPostMedia: Codable, Sendable {
    public let id: String
    public let fileName: String?
    public let originalName: String?
    public let mimeType: String?
    public let fileSize: Int?
    public let fileUrl: String?
    public let width: Int?
    public let height: Int?
    public let thumbnailUrl: String?
    public let thumbHash: String?
    public let duration: Int?
    public let order: Int?
    public let caption: String?
    public let alt: String?

    // Prisme Linguistique foundation (R1 — gateway now selects these on
    // every PostMedia response). `language` is the media's base ISO 639-1
    // code; `variantOf` is the FK to the source media when this row is an
    // auto-generated variant (e.g. a TTS clone in another language).
    // Pre-R7 these fields existed on the wire but iOS dropped them
    // silently because the model didn't declare them — blocking any
    // language-aware fallback resolution on the iOS side.
    public let language: String?
    public let variantOf: String?

    /// Langue SOURCE de `caption` (`PostMedia.captionLanguage`, #6280) — DISTINCTE
    /// de `language` ci-dessus, qui porte la langue du MÉDIA (variantes TTS), pas
    /// celle de sa légende. `nil` tant que le pipeline de traduction de légende
    /// n'a pas encore détecté de langue source.
    public let captionLanguage: String?
    /// Traductions de `caption` (`PostMedia.captionTranslations`, #6280) —
    /// DISTINCTE de `translations` ci-dessous, DÉJÀ prise par les pistes
    /// audio/transcriptions traduites. Même forme que `Post.translations`.
    public let captionTranslations: [String: APIMediaCaptionTranslationEntry]?

    public let transcription: APIAttachmentTranscription?
    public let translations: [String: APIAttachmentTranslation]?

    /// Variantes WebP responsive (D4). `PostMedia` ne les porte pas encore côté
    /// gateway (le schéma Prisma n'a la colonne que sur `MessageAttachment`) :
    /// déclarées ici pour que le jour où le fil les sert, iOS ne les jette pas
    /// en silence — le précédent exact de `language` / `variantOf` ci-dessus.
    /// Décodage tolérant par élément (`LossyImageVariants`) : une variante
    /// partielle ne fait pas DISPARAÎTRE le post porteur.
    @LossyImageVariants public var imageVariants: [MeeshyImageVariant]?

    public var mediaType: FeedMediaType {
        // Single source of truth for the mime → family dispatch.
        // See `AttachmentKind` in MeeshySDK/Models.
        // Missing/empty mime falls back to `.image` — feed posts are
        // image-by-default and the gallery renderer needs SOMETHING to
        // present rather than refusing to display the row.
        guard let mime = mimeType, !mime.isEmpty else { return .image }
        switch AttachmentKind(mimeType: mime) {
        case .video:        return .video
        case .audio:        return .audio
        case .image:        return .image
        case .pdf, .spreadsheet, .document, .presentation,
             .archive, .code, .text, .other:
            return .document
        }
    }
}

public struct APIRepostOf: Codable, Sendable {
    public let id: String
    public let type: String?
    public let content: String?
    public let originalLanguage: String?
    public let translations: [String: APIPostTranslationEntry]?
    public let storyEffects: StoryEffects?
    public let audioUrl: String?
    public let moodEmoji: String?
    public let originalRepostOfId: String?
    public internal(set) var author: APIAuthor
    public let media: [APIPostMedia]?
    public let createdAt: Date
    public let likeCount: Int?
    public let commentCount: Int?
    public let isQuote: Bool?
    /// Lieu du post SOURCE, hissé par le gateway comme sur le post porteur.
    /// `nil` sur les payloads antérieurs — décodage synthétisé tolérant.
    public let location: SharedPlace?
    /// Les personnes que le post SOURCE nomme, servies par le gateway depuis le
    /// 2026-08-19 (`repostOf.postMentions`, aplati en `mentions`).
    ///
    /// `nil` ≠ liste vide, et la distinction porte tout le comportement :
    /// `MessageTextRenderer.render(...)` prend `validUsernames` en `nil` par
    /// défaut, et `nil` veut dire « linkifier TOUT ». Sans ce champ, chaque
    /// `@handle` du texte cité d'un repost devenait un lien mort — un tap qui
    /// ne mène à personne. Une liste, même vide, est un avis ; son absence n'en
    /// est pas un.
    ///
    /// `var` + défaut : même patron que `APIPostComment.location` — reste
    /// source-compatible avec le memberwise init déjà utilisé par les tests,
    /// sans rien changer au décodage (Swift décode la clé quand elle est là,
    /// garde le défaut sinon).
    public var mentions: [PostReference]? = nil
    /// Les commentaires de la publication SOURCE sont fermés (#16541) — une
    /// republication d'un contenu fermé l'est aussi (`APIPost.commentsClosed`).
    /// `nil` d'un serveur antérieur : ouvert.
    public var commentsDisabled: Bool? = nil
    /// L'auteur de la SOURCE permet de garder son RENDU (#22821) — la seule permission qui vaille pour
    /// une republication. `nil` d'un serveur antérieur : refus.
    public var allowKeeping: Bool? = nil
    /// La publication SOURCE est elle-même la copie d'une source éphémère
    /// (`APIPost.copiesEphemeralSource`). `nil` d'un serveur antérieur : non.
    public var copiesEphemeralSource: Bool? = nil
    /// L'audience de la publication SOURCE, quand la passerelle la dit.
    public var visibility: String? = nil
}

public struct APIPostComment: Decodable, Sendable {
    public let id: String
    public let content: String
    public let originalLanguage: String?
    public let parentId: String?
    public let translations: [String: APIPostTranslationEntry]?
    public let likeCount: Int?
    public let replyCount: Int?
    public let effectFlags: Int?
    public let createdAt: Date
    public internal(set) var author: APIAuthor
    public let currentUserReactions: [String]?
    /// Le compte de réactions par emoji (#24713). `nil` d'un serveur antérieur.
    public var reactionSummary: [String: Int]? = nil
    /// Média unique attaché au commentaire (image/vidéo/audio). Réutilise le modèle
    /// `APIPostMedia` (mêmes champs Prisme : transcription/translations). Un commentaire
    /// ne porte qu'un seul média ; le tableau reste pour parité avec les posts.
    public let media: [APIPostMedia]?
    /// Lieu partagé, hissé par le gateway depuis `metadata.location` — même
    /// mécanique que sur `APIMessage`/`APIPost`. Décodage synthétisé (pas de
    /// `CodingKeys` custom sur ce type). `var`/`= nil` : source-compatible
    /// avec le memberwise init déjà utilisé par les tests existants.
    public var location: SharedPlace? = nil
    /// L'ANCRE FIGÉE du média cité (#6578), hissée depuis
    /// `metadata.quotedPostMedia` — même geste que `location` ci-dessus.
    public var quotedPostMedia: APIQuotedPostMediaRef? = nil
    /// Le média cité, RELU par la passerelle à chaque service. Absent quand il
    /// n'existe plus ou qu'il a quitté le post commenté — la citation reste,
    /// portée par `quotedPostMedia`.
    public var quotedMedia: APIPostMedia? = nil
    /// La carte des liens suivis du commentaire — son contenu ET la légende de
    /// son média (#9075). Hissée en tête par l'écho socket (`comment:added`,
    /// `comment:updated`), rangée sous `metadata` par le REST : les deux sont
    /// lues, la hissée d'abord.
    public var trackingLinks: [TrackedLink]? = nil
    /// Les premières réponses d'une racine, servies avec sa page quand le client les demande (`?replies=N`, #26655).
    /// `nil` sans réponse, et d'une passerelle antérieure : les réponses se lisent alors par leur propre route.
    public var repliesPreview: APICommentRepliesPreview? = nil
    var metadata: TrackingLinksMetadata? = nil
    /// Le sticker servi (#23325), lu sans jamais faire tomber le commentaire.
    var sticker: CommentStickerField? = nil

    /// **Le sticker du commentaire** (#23513) — la forme d'un sticker de
    /// message. `nil` sans sticker, et pour un sticker illisible ou qui n'a
    /// rien à dessiner (règle de `MessageSticker.ifWireWorthy`).
    public var postedSticker: MessageSticker? { sticker?.value }

    /// L'ADRESSE du sticker du commentaire (#23147), quand il en porte une.
    public var stickerReference: StickerReference? { postedSticker?.ref }

    /// `[rawURL: token]`, la forme que lit `MessageTextRenderer`.
    public var trackedLinkMap: [String: String] {
        let hoisted = trackingLinks ?? []
        return (hoisted.isEmpty ? (metadata?.trackingLinks ?? []) : hoisted).trackedLinkMap
    }

    /// **Le recollement des deux moitiés, site UNIQUE.**
    ///
    /// Une vue ne doit jamais avoir à savoir que la citation voyage sous deux
    /// clés : c'est exactement le genre de détail qu'un deuxième lecteur
    /// recopie de travers. `nil` ⇒ ce commentaire parle du POST, pas d'un média
    /// en particulier.
    public var quotedCitation: CommentQuotedMedia? {
        guard let ancre = quotedPostMedia else { return nil }
        return CommentQuotedMedia(
            postMediaId: ancre.postMediaId,
            // Une nature inconnue vaut « une pièce jointe » — vrai, et sans
            // effet sur le décodage du commentaire.
            kind: CommentQuotedMedia.Kind(rawValue: ancre.kind) ?? .file,
            media: quotedMedia?.toFeedMedia()
        )
    }
}

/// Le début d'un fil de réponses, servi avec sa racine (#26655). `nextCursor` se passe tel quel à la route des réponses.
public struct APICommentRepliesPreview: Decodable, Sendable {
    public internal(set) var items: [APIPostComment]
    public let hasMore: Bool
    public let nextCursor: String?

    public init(items: [APIPostComment], hasMore: Bool, nextCursor: String?) {
        self.items = items
        self.hasMore = hasMore
        self.nextCursor = nextCursor
    }
}

/// Le champ `sticker` d'un commentaire, décodé sans lever : un sticker publié
/// par une version plus récente, ou mal formé, vaut absent — le commentaire
/// reste.
struct CommentStickerField: Decodable, Sendable {
    let value: MessageSticker?

    init(from decoder: Decoder) throws {
        value = (try? MessageSticker(from: decoder))?.ifWireWorthy
    }
}

/// Le `metadata` d'un contenu social réduit à ce que le client en lit : la
/// carte des liens suivis. Décodage TOLÉRANT — un `metadata` illisible ne doit
/// pas emporter le contenu qui le porte.
struct TrackingLinksMetadata: Decodable, Sendable {
    let trackingLinks: [TrackedLink]?

    private enum CodingKeys: String, CodingKey { case trackingLinks }

    init(from decoder: Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        trackingLinks = (try? c?.decodeIfPresent([TrackedLink].self, forKey: .trackingLinks)) ?? nil
    }
}

public struct APIPostTranslationEntry: Codable, Sendable {
    public let text: String
    public let translationModel: String?
    public let confidenceScore: Double?
    public let createdAt: String?
}

/// Une entrée de `APIPostMedia.captionTranslations` (#6280) — même forme que
/// `APIPostTranslationEntry`, déclarée séparément parce qu'elle qualifie une
/// LÉGENDE de média, jamais `Post.content`. Voir
/// `packages/shared/types/media-caption-translation.ts` (SSOT du contrat).
public struct APIMediaCaptionTranslationEntry: Codable, Sendable {
    public let text: String
    public let translationModel: String?
    public let confidenceScore: Double?
    public let createdAt: String?
    public let updatedAt: String?
}

public struct APIPost: Sendable {
    public let id: String
    public let type: String?
    public let visibility: String?
    /// Ids ciblés (`ONLY`) ou exclus (`EXCEPT`). Renvoyé par le gateway pour
    /// tous les posts (`include: postInclude` ne filtre aucun scalaire).
    /// `nil` sur les payloads antérieurs au champ — le picker d'audience
    /// s'ouvre alors vierge plutôt que de casser le décodage. Défaut
    /// memberwise `= nil`, même patron que `postOpenCount` et les compteurs
    /// juste en dessous : permet la construction runtime/test sans le
    /// fournir explicitement. Décodage INCHANGÉ — `init(from:)` ci-dessous
    /// lit toujours la clé via `decodeIfPresent` (le défaut ne sert qu'à
    /// l'init memberwise, pas au décodage).
    public var visibilityUserIds: [String]? = nil
    /// La communauté où la publication est posée (`Post.communityId`), `nil`
    /// hors communauté ou sur un payload antérieur au champ. Lu par l'onglet
    /// Publications d'une communauté pour y admettre une arrivée en direct
    /// (#20683). Même patron que `visibilityUserIds` : défaut memberwise,
    /// décodage `decodeIfPresent`.
    public var communityId: String? = nil
    public let content: String?
    public let originalLanguage: String?
    public let createdAt: Date
    public let updatedAt: Date?
    /// Horodatage de la dernière édition de CONTENU (texte / storyEffects /
    /// médias) — distinct d'`updatedAt` qui bouge sur chaque écriture
    /// (compteurs inclus). Sert à céder la garde « viewed monotone » après
    /// une édition de story. Défaut memberwise `= nil`, même patron que
    /// `postOpenCount` : décodage via `decodeIfPresent` ci-dessous.
    public var contentEditedAt: Date? = nil
    public let expiresAt: Date?
    /// Lieu partagé, hissé par le gateway depuis `metadata.location` — même
    /// mécanique que sur `APIMessage`. `var`/`= nil` : même patron que
    /// `trackingLinks` plus bas, pour rester source-compatible avec le
    /// memberwise init déjà utilisé par les tests existants.
    public var location: SharedPlace? = nil
    public internal(set) var author: APIAuthor
    public let likeCount: Int?
    public let commentCount: Int?
    public let repostCount: Int?
    public let viewCount: Int?
    // Compteurs d'engagement optionnels (server-augmented). Défaut memberwise
    // `= nil` : permet la construction runtime/test sans les fournir explicitement.
    // Décodage INCHANGÉ — `Decodable` synthétisé lit ces clés via `decodeIfPresent`
    // (le défaut ne sert qu'à l'init memberwise, pas au décodage).
    public var postOpenCount: Int? = nil
    public var qualifiedViewCount: Int? = nil
    public var playCount: Int? = nil
    public var impressionCount: Int? = nil
    /// Part ANONYME de `viewCount` / `impressionCount` (#10483) — les totaux
    /// l'incluent déjà. `nil` d'un serveur antérieur : rien à dire, jamais zéro.
    public var anonymousViewCount: Int? = nil
    public var anonymousImpressionCount: Int? = nil
    /// Vues UNIQUES (#10483) : `viewCount` compte chaque ouverture, celles-ci
    /// une par compte et une par lecteur anonyme. Décodées, pas affichées.
    public var uniqueViewCount: Int? = nil
    public var anonymousUniqueViewCount: Int? = nil
    public let bookmarkCount: Int?
    public let shareCount: Int?
    public let reactionSummary: [String: Int]?
    public let isPinned: Bool?
    public let isEdited: Bool?
    public let media: [APIPostMedia]?
    public internal(set) var comments: [APIPostComment]?
    public internal(set) var repostOf: APIRepostOf?
    public let originalRepostOfId: String?
    public let isQuote: Bool?
    public let moodEmoji: String?
    public let audioUrl: String?
    public let audioDuration: Int?
    /// La source IMMÉDIATE d'une republication. Servie même quand `repostOf`
    /// vaut `null` (original privé, hors ligne ou supprimé — #10325).
    public var repostOfId: String? = nil
    public let storyEffects: StoryEffects?
    /// Une scène servie que ce client n'a pas su lire (`FeedPost.storyEffectsUndecodable`).
    public var storyEffectsUndecodable: Bool = false
    public let translations: [String: APIPostTranslationEntry]?
    public let isLikedByMe: Bool?
    public let isBookmarkedByMe: Bool?
    public let isRepostedByMe: Bool?
    public let isViewedByMe: Bool?
    public let currentUserReactions: [String]?
    /// Les personnes que ce contenu nomme, avec leur mode. Résolues au
    /// chargement côté serveur, donc porteuses du profil À JOUR.
    ///
    /// Les SILENT n'y figurent QUE pour la personne concernée et pour l'auteur
    /// (le serveur projette au détail, filtre au niveau du select pour un feed).
    /// `nil` sur un serveur non encore déployé — décodage tolérant, même
    /// patron que `postOpenCount`/`trackingLinks` plus haut.
    public var mentions: [PostReference]? = nil
    /// Le droit d'ouvrir ce contenu s'il est expiré. `nil` sur un serveur non
    /// encore déployé — traité comme `.none`.
    public var referenceAccess: ReferenceAccess? = nil
    public let viaUsername: String?
    /// Outbound-link tracking mappings minted by the gateway. Parsed from the
    /// top-level `trackingLinks` (socket `post:created` / `story:created` /
    /// `comment:added`) OR from `metadata.trackingLinks` (REST / feed). `nil`
    /// when the payload predates the feature — renderer falls back to raw URLs.
    public var trackingLinks: [TrackedLink]? = nil
    /// Les points que CE post a rapportés au lecteur connecté (#9569, #9571).
    /// Absent (`nil`) : réponse d'écriture, lecteur sans compte, ancien
    /// serveur — « garde ce que tu sais », jamais zéro (`PostViewerPoints.kept`).
    public var viewerPoints: Int? = nil
    /// La source de classement de CET élément dans la page qui l'a servi
    /// (#10501) — recopiée dans `listing.rankingSource` de son impression.
    /// `nil` sur une route ou un serveur qui ne la sert pas.
    public var rankingSource: String? = nil
    /// L'auteur (ou la modération) a fermé les commentaires (#16541). `nil`
    /// d'un serveur antérieur : ouvert. Lu par `commentsClosed`, jamais seul.
    public var commentsDisabled: Bool? = nil
    /// L'auteur permet aux autres de garder le RENDU de cette publication dans leur Kernel (#22821).
    /// `nil` : refus. Une republication sert `false` ; lire alors `repostOf.allowKeeping`.
    public var allowKeeping: Bool? = nil
    /// Ce post est la COPIE d'une source éphémère — ses médias et sa scène
    /// viennent d'un autre auteur, même quand `repostOfId` a été effacé par le
    /// balayage des stories expirées. La passerelle ne le sert que vrai, sans
    /// nommer l'auteur d'origine : absent vaut faux.
    public var copiesEphemeralSource: Bool = false

    /// `[rawURL: token]` lookup derived from `trackingLinks`. Empty when none.
    public var trackedLinkMap: [String: String] { (trackingLinks ?? []).trackedLinkMap }
}

extension APIPost: Decodable {
    private enum CodingKeys: String, CodingKey {
        case id, type, visibility, visibilityUserIds, communityId, content, originalLanguage, createdAt, updatedAt, contentEditedAt, expiresAt, location
        case author, likeCount, commentCount, repostCount, viewCount
        case postOpenCount, qualifiedViewCount, playCount, impressionCount
        case anonymousViewCount, anonymousImpressionCount
        case uniqueViewCount, anonymousUniqueViewCount
        case bookmarkCount, shareCount, reactionSummary, isPinned, isEdited
        case media, comments, repostOf, repostOfId, originalRepostOfId, isQuote, moodEmoji
        case audioUrl, audioDuration, storyEffects, translations
        case isLikedByMe, isBookmarkedByMe, isRepostedByMe, isViewedByMe
        case currentUserReactions, mentions, referenceAccess, viaUsername
        case trackingLinks, metadata, viewerPoints, rankingSource, commentsDisabled
        case copiesEphemeralSource, allowKeeping
    }

    /// Minimal `metadata` envelope to recover `trackingLinks` on REST/feed
    /// payloads (socket payloads hoist it top-level). Decoded tolerantly.
    private struct PostMetadataEnvelope: Decodable {
        let trackingLinks: [TrackedLink]?
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        type = try c.decodeIfPresent(String.self, forKey: .type)
        visibility = try c.decodeIfPresent(String.self, forKey: .visibility)
        visibilityUserIds = try c.decodeIfPresent([String].self, forKey: .visibilityUserIds)
        communityId = try? c.decodeIfPresent(String.self, forKey: .communityId)
        content = try c.decodeIfPresent(String.self, forKey: .content)
        originalLanguage = try c.decodeIfPresent(String.self, forKey: .originalLanguage)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        updatedAt = try c.decodeIfPresent(Date.self, forKey: .updatedAt)
        contentEditedAt = try c.decodeIfPresent(Date.self, forKey: .contentEditedAt)
        expiresAt = try c.decodeIfPresent(Date.self, forKey: .expiresAt)
        location = try c.decodeIfPresent(SharedPlace.self, forKey: .location)
        author = try c.decode(APIAuthor.self, forKey: .author)
        likeCount = try c.decodeIfPresent(Int.self, forKey: .likeCount)
        commentCount = try c.decodeIfPresent(Int.self, forKey: .commentCount)
        repostCount = try c.decodeIfPresent(Int.self, forKey: .repostCount)
        viewCount = try c.decodeIfPresent(Int.self, forKey: .viewCount)
        postOpenCount = try c.decodeIfPresent(Int.self, forKey: .postOpenCount)
        qualifiedViewCount = try c.decodeIfPresent(Int.self, forKey: .qualifiedViewCount)
        playCount = try c.decodeIfPresent(Int.self, forKey: .playCount)
        impressionCount = try c.decodeIfPresent(Int.self, forKey: .impressionCount)
        anonymousViewCount = try c.decodeIfPresent(Int.self, forKey: .anonymousViewCount)
        anonymousImpressionCount = try c.decodeIfPresent(Int.self, forKey: .anonymousImpressionCount)
        uniqueViewCount = try c.decodeIfPresent(Int.self, forKey: .uniqueViewCount)
        anonymousUniqueViewCount = try c.decodeIfPresent(Int.self, forKey: .anonymousUniqueViewCount)
        bookmarkCount = try c.decodeIfPresent(Int.self, forKey: .bookmarkCount)
        shareCount = try c.decodeIfPresent(Int.self, forKey: .shareCount)
        reactionSummary = try c.decodeIfPresent([String: Int].self, forKey: .reactionSummary)
        isPinned = try c.decodeIfPresent(Bool.self, forKey: .isPinned)
        isEdited = try c.decodeIfPresent(Bool.self, forKey: .isEdited)
        media = try c.decodeIfPresent([APIPostMedia].self, forKey: .media)
        comments = try c.decodeIfPresent([APIPostComment].self, forKey: .comments)
        repostOf = try c.decodeIfPresent(APIRepostOf.self, forKey: .repostOf)
        originalRepostOfId = try c.decodeIfPresent(String.self, forKey: .originalRepostOfId)
        repostOfId = try c.decodeIfPresent(String.self, forKey: .repostOfId)
        isQuote = try c.decodeIfPresent(Bool.self, forKey: .isQuote)
        moodEmoji = try c.decodeIfPresent(String.self, forKey: .moodEmoji)
        audioUrl = try c.decodeIfPresent(String.self, forKey: .audioUrl)
        audioDuration = try c.decodeIfPresent(Int.self, forKey: .audioDuration)
        // Resilience: a single malformed `storyEffects` payload (a type mismatch
        // on a present nested field of another user's story) must NOT fail the
        // whole `APIPost` decode — the story feed is decoded as a strict array,
        // so one throwing post would drop the ENTIRE batch ("0 stories loaded").
        // Degrade this post to no effects (it still renders content/media) and
        // keep the rest of the list intact.
        do {
            storyEffects = try c.decodeIfPresent(StoryEffects.self, forKey: .storyEffects)
        } catch {
            storyEffects = nil
            storyEffectsUndecodable = true
        }
        translations = try c.decodeIfPresent([String: APIPostTranslationEntry].self, forKey: .translations)
        isLikedByMe = try c.decodeIfPresent(Bool.self, forKey: .isLikedByMe)
        isBookmarkedByMe = try c.decodeIfPresent(Bool.self, forKey: .isBookmarkedByMe)
        isRepostedByMe = try c.decodeIfPresent(Bool.self, forKey: .isRepostedByMe)
        isViewedByMe = try c.decodeIfPresent(Bool.self, forKey: .isViewedByMe)
        currentUserReactions = try c.decodeIfPresent([String].self, forKey: .currentUserReactions)
        // Même résilience que `storyEffects` ci-dessus, et pour la même raison :
        // une seule référence illisible ne doit pas emporter le post, ni le lot
        // de stories dans lequel il voyage. `nil` — et non `[]` — parce que les
        // consommateurs lisent `nil` comme « pas d'avis » : le surlignage
        // historique est conservé, là où un ensemble vide ne linkifierait plus
        // rien du tout.
        do {
            mentions = try c.decodeIfPresent([PostReference].self, forKey: .mentions)
        } catch {
            mentions = nil
        }
        referenceAccess = try c.decodeIfPresent(ReferenceAccess.self, forKey: .referenceAccess)
        viaUsername = try c.decodeIfPresent(String.self, forKey: .viaUsername)
        viewerPoints = (try? c.decodeIfPresent(Int.self, forKey: .viewerPoints)).flatMap { $0 >= 0 ? $0 : nil }
        rankingSource = (try? c.decodeIfPresent(String.self, forKey: .rankingSource)) ?? nil
        commentsDisabled = (try? c.decodeIfPresent(Bool.self, forKey: .commentsDisabled)) ?? nil
        allowKeeping = (try? c.decodeIfPresent(Bool.self, forKey: .allowKeeping)) ?? nil
        copiesEphemeralSource = (try? c.decodeIfPresent(Bool.self, forKey: .copiesEphemeralSource)) ?? false
        trackingLinks = Self.decodeTrackingLinks(c)
    }

    /// Outbound-link tracking: prefer hoisted top-level `trackingLinks`
    /// (socket), else recover from the REST `metadata` envelope. Tolerant.
    private static func decodeTrackingLinks(_ c: KeyedDecodingContainer<CodingKeys>) -> [TrackedLink]? {
        if let topLevel = try? c.decodeIfPresent([TrackedLink].self, forKey: .trackingLinks), !topLevel.isEmpty {
            return topLevel
        }
        return (try? c.decodeIfPresent(PostMetadataEnvelope.self, forKey: .metadata))??.trackingLinks
    }
}

public struct APIPostViewer: Decodable, Sendable {
    public let id: String
    public let userId: String
    public let viewedAt: Date?
    public let duration: Int?
    public let user: APIAuthor?
}

// `PostViewersResponse` / `PostViewersPagination` ont été RETIRÉS (audit de
// cohérence iOS ↔ passerelle, 2026-09-11). Ils décrivaient
// `{ data: { items, pagination } }` ; `GET /posts/:postId/views` sert
// `{ data: [...], pagination: {...} }` — la liste À LA RACINE et la pagination
// en SŒUR de `data`, comme toute route paginée du dépôt. La réponse était donc
// 100 % indécodable, et aucun appelant de production ne l'avait constaté parce
// qu'il n'y en avait aucun. Le type juste existait déjà :
// `OffsetPaginatedAPIResponse<[APIPostViewer]>`.

// MARK: - Conversion helpers

private func thumbnailColorForMime(_ mimeType: String?) -> String {
    // Defers to `AttachmentKind.hexTintColor` — the single source of truth
    // for attachment palette. Used by the feed thumbnail generator.
    AttachmentKind(mimeType: mimeType ?? "").hexTintColor
}

extension APIPostMedia {
    /// Single source of truth `APIPostMedia → FeedMedia` mapping, shared by post
    /// media, repost media AND comment media. Carries the full Prisme Linguistique
    /// payload (transcription + per-language TTS variants) so a comment's inline
    /// media plays + switches language exactly like a message bubble or a reel.
    public func toFeedMedia() -> FeedMedia {
        let transcription: MessageTranscription? = self.transcription.map { t in
            let segments: [MessageTranscriptionSegment] = (t.segments ?? []).map { seg in
                MessageTranscriptionSegment(
                    text: seg.text,
                    startTime: seg.startTime,
                    endTime: seg.endTime,
                    speakerId: seg.speakerId
                )
            }
            return MessageTranscription(
                attachmentId: id,
                text: t.resolvedText,
                language: t.language ?? "und",
                confidence: t.confidence,
                durationMs: t.durationMs,
                segments: segments,
                speakerCount: t.speakerCount
            )
        }
        let translatedAudios: [MessageTranslatedAudio] = (translations ?? [:]).compactMap { (lang, trans) in
            guard let url = trans.url, !url.isEmpty else { return nil }
            let segments = (trans.segments ?? []).map {
                MessageTranscriptionSegment(
                    text: $0.text,
                    startTime: $0.startTime,
                    endTime: $0.endTime,
                    speakerId: $0.speakerId
                )
            }
            return MessageTranslatedAudio(
                id: "\(id)_\(lang)",
                attachmentId: id,
                targetLanguage: lang,
                url: url,
                transcription: trans.transcription ?? "",
                durationMs: trans.durationMs ?? 0,
                format: trans.format ?? "mp3",
                cloned: trans.cloned ?? false,
                quality: trans.quality ?? 0,
                voiceModelId: trans.voiceModelId,
                ttsModel: trans.ttsModel ?? "xtts",
                segments: segments
            )
        }
        // Aplatit `captionTranslations` (carte → objet riche) en `langue → texte` —
        // la forme qu'attend `PrismTranslationResolver`, même dialecte que
        // `MeeshyConversation.lastMessageTranslations`. Une traduction VIDE
        // n'en est pas une (règle #3 du Prisme) : elle est sautée ici, jamais
        // portée jusqu'au résolveur.
        let flatCaptionTranslations: [String: String]? = captionTranslations.map { entries in
            entries.reduce(into: [String: String]()) { acc, pair in
                guard !pair.value.text.isEmpty else { return }
                acc[pair.key] = pair.value.text
            }
        }
        return FeedMedia(
            id: id, type: mediaType, url: fileUrl,
            thumbnailUrl: thumbnailUrl, thumbHash: thumbHash,
            thumbnailColor: thumbnailColorForMime(mimeType),
            width: width, height: height,
            duration: duration.map { $0 / 1000 },
            fileName: originalName ?? fileName,
            fileSize: fileSize.map { MediaFormat.bytes(Int64($0)) },
            caption: caption,
            alt: alt,
            captionLanguage: captionLanguage,
            captionTranslations: flatCaptionTranslations,
            transcription: transcription,
            translatedAudios: translatedAudios,
            imageVariants: imageVariants,
            mimeType: mimeType,
            byteCount: fileSize
        )
    }
}

extension APIPost {
    /// Ce post appartient-il au TRAY (stories/statuts) plutot qu'a un FIL ?
    ///
    /// Le serveur partage deja ses lectures ainsi — `getFeed` et `getUserPosts`
    /// servent `[POST, REEL]`, `getStories` sert `STORY` — mais le broadcast
    /// `post:reposted` n'est PAS type : contrairement a la creation, qui
    /// aiguille vers `story:created` / `status:created` / `post:created` selon
    /// le type, le repost part toujours sur le canal des posts avec sa charge
    /// utile telle quelle. Une story repostee entrait donc dans le fil en
    /// direct tout en vivant dans le tray — le meme contenu se voyait aux deux
    /// endroits, jusqu'au rafraichissement qui le retirait du fil.
    ///
    /// La source de ces reposts types STORY est tarie cote serveur (un repost
    /// nait POST, `PostService.repostPost`), mais une
    /// surface n'a pas a faire confiance au type de ce qu'on lui pousse.
    ///
    /// Formule par EXCLUSION, et non par liste blanche : `type` est un
    /// `String?`, donc une valeur hors nomenclature est representable — une
    /// liste blanche la ferait disparaitre en silence de toutes les surfaces.
    /// Miroir web : `feedServesType` dans `use-post-socket-cache-sync.ts`.
    public var belongsToStoryTray: Bool {
        guard let type else { return false }
        return ["STORY", "STATUS"].contains(type.uppercased())
    }

    public func toFeedPost(userLanguage: String? = nil, preferredLanguages: [String] = []) -> FeedPost {
        let langs = preferredLanguages.isEmpty ? (userLanguage.map { [$0] } ?? []) : preferredLanguages

        let feedMedia: [FeedMedia] = (media ?? []).map { $0.toFeedMedia() }

        let feedComments = Self.feedComments(comments, preferredLanguages: langs)

        let repost: RepostContent? = repostOf?.toRepostContent(preferredLanguages: langs)

        let postTranslations: [String: PostTranslation]? = translations?.mapValues { entry in
            PostTranslation(text: entry.text, translationModel: entry.translationModel, confidenceScore: entry.confidenceScore)
        }
        let postTranslatedContent: String? = Self.resolveTranslation(
            translations: translations, originalLanguage: originalLanguage, preferredLanguages: langs
        )

        if let username = author.username {
            UserDisplayNameCache.shared.track(username: username, displayName: author.name)
        }

        var feedPost = FeedPost(id: id, author: author.name, authorId: author.id,
                        authorUsername: author.username,
                        authorAvatarURL: author.avatar,
                        type: type, content: content ?? "",
                        timestamp: createdAt, likes: likeCount ?? 0,
                        comments: feedComments, commentCount: commentCount ?? feedComments.count,
                        repost: repost, repostAuthor: repostOf != nil ? author.name : nil,
                        isQuote: isQuote ?? false,
                        media: feedMedia,
                        originalLanguage: originalLanguage, translations: postTranslations, translatedContent: postTranslatedContent)
        feedPost.isLiked = isLikedByMe ?? false
        feedPost.isBookmarkedByMe = isBookmarkedByMe ?? false
        feedPost.isRepostedByMe = isRepostedByMe ?? false
        feedPost.isRepostSourceUnavailable = repostOf == nil && !(repostOfId ?? "").isEmpty
        // Map the three remaining server-issued counters. The init signature
        // doesn't expose them (kept stable for legacy callers), so we set
        // them post-construction. Missing fields default to 0 — which is
        // honest for pre-migration backends.
        feedPost.repostCount = repostCount ?? 0
        feedPost.bookmarkCount = bookmarkCount ?? 0
        feedPost.shareCount = shareCount ?? 0
        feedPost.viewCount = viewCount ?? 0
        feedPost.postOpenCount = postOpenCount ?? 0
        feedPost.impressionCount = impressionCount ?? 0
        feedPost.anonymousViewCount = anonymousViewCount
        feedPost.uniqueViewCount = uniqueViewCount
        feedPost.anonymousUniqueViewCount = anonymousUniqueViewCount
        feedPost.qualifiedViewCount = qualifiedViewCount ?? 0
        feedPost.playCount = playCount ?? 0
        // Story canvas + legacy audio (top-level story posts). The init keeps a
        // stable signature, so we set these post-construction like the counters.
        feedPost.storyEffects = storyEffects
        feedPost.storyEffectsUndecodable = storyEffectsUndecodable
        feedPost.audioUrl = audioUrl
        // Lieu partagé — décodé sur APIPost depuis toujours, mais jeté ici
        // jusqu'au 2026-07-30 : aucun post du feed ne portait sa position.
        feedPost.location = location
        // Outbound-link tracking map (runtime-only, like the counters above).
        feedPost.trackedLinkMap = trackedLinkMap
        feedPost.mentions = mentions
        // Audience : sans ce hissage, la sheet d'édition rouvrirait toujours
        // sur « Public » et un post en ONLY perdrait ses destinataires.
        feedPost.visibility = visibility
        feedPost.visibilityUserIds = visibilityUserIds
        feedPost.viewerPoints = viewerPoints
        feedPost.authorRing = author.avatarRing
        feedPost.commentsDisabled = commentsDisabled ?? false
        feedPost.allowKeeping = allowKeeping ?? false
        feedPost.copiesEphemeralSource = copiesEphemeralSource
        return feedPost
    }

    /// Les commentaires embarqués, résolus par le Prisme du lecteur.
    private static func feedComments(_ comments: [APIPostComment]?, preferredLanguages langs: [String]) -> [FeedComment] {
        (comments ?? []).map { c in
            let commentTranslatedContent: String? = Self.resolveTranslation(
                translations: c.translations, originalLanguage: c.originalLanguage, preferredLanguages: langs
            )
            if let username = c.author.username {
                UserDisplayNameCache.shared.track(username: username, displayName: c.author.name)
            }
            var comment = FeedComment(id: c.id, author: c.author.name, authorId: c.author.id,
                        authorUsername: c.author.username,
                        authorAvatarURL: c.author.avatar,
                        content: c.content,
                        timestamp: c.createdAt, likes: c.likeCount ?? 0, replies: c.replyCount ?? 0,
                        parentId: c.parentId, effectFlags: c.effectFlags ?? 0,
                        originalLanguage: c.originalLanguage, translatedContent: commentTranslatedContent,
                        translations: c.translations?.mapValues { entry in
                            PostTranslation(text: entry.text, translationModel: entry.translationModel,
                                            confidenceScore: entry.confidenceScore)
                        },
                        currentUserReactions: c.currentUserReactions,
                        media: (c.media ?? []).map { $0.toFeedMedia() },
                        location: c.location,
                        quotedMedia: c.quotedCitation,
                        trackedLinkMap: c.trackedLinkMap,
                        sticker: c.postedSticker)
            comment.authorRing = c.author.avatarRing
            comment.reactionSummary = c.reactionSummary
            return comment
        }
    }

    /// Prisme Linguistique resolution: walk preferred languages in order.
    /// If original is already in a preferred language, return nil (no translation needed).
    /// Internal (pas private) : `PostRecord.toFeedPost` réutilise la MÊME
    /// règle — jamais de résolution de langue dupliquée (stores-05).
    ///
    /// Projection de `PrismTranslationResolver`. La boucle vivait ici, et elle
    /// rapprochait les codes par un `.lowercased()` BRUT là où la SSOT canonise
    /// (`MeeshyUser.normalizeLanguageForDedup` : casse repliée ET région
    /// strippée). Un lecteur dont le rang 4 est la locale appareil `"en-US"`
    /// ne rencontrait donc jamais une clé `"en"` — la traduction existait, le
    /// post restait dans la langue de l'auteur, et cela ressemblait à une
    /// traduction absente.
    static func resolveTranslation(
        translations: [String: APIPostTranslationEntry]?,
        originalLanguage: String?,
        preferredLanguages: [String]
    ) -> String? {
        guard let translations, !translations.isEmpty else { return nil }
        return PrismTranslationResolver.resolve(
            originalLanguage: originalLanguage,
            candidates: translations.map { PrismCandidate(language: $0.key, value: $0.value.text) },
            preferredLanguages: preferredLanguages
        )?.text
    }
}

extension APIRepostOf {
    /// Conversion partagée `APIRepostOf` → `RepostContent` — utilisée par
    /// `APIPost.toFeedPost` (réseau) ET `PostRecord.toFeedPost` (cache GRDB,
    /// stores-05) : une seule projection, pas deux qui divergent.
    func toRepostContent(preferredLanguages: [String] = []) -> RepostContent {
        let repostMedia: [FeedMedia] = (media ?? []).map { m in
            FeedMedia(
                id: m.id, type: m.mediaType, url: m.fileUrl,
                thumbnailUrl: m.thumbnailUrl, thumbHash: m.thumbHash,
                thumbnailColor: thumbnailColorForMime(m.mimeType),
                width: m.width, height: m.height,
                duration: m.duration.map { $0 / 1000 },
                fileName: m.originalName ?? m.fileName,
                fileSize: m.fileSize.map { MediaFormat.bytes(Int64($0)) },
                mimeType: m.mimeType,
                byteCount: m.fileSize
            )
        }
        let repostTranslations: [String: PostTranslation]? = translations?.mapValues { entry in
            PostTranslation(text: entry.text, translationModel: entry.translationModel, confidenceScore: entry.confidenceScore)
        }
        var repost = RepostContent(id: id, author: author.name, authorId: author.id,
                             authorUsername: author.username,
                             authorAvatarURL: author.avatar,
                             content: content ?? "",
                             timestamp: createdAt, likes: likeCount ?? 0,
                             isQuote: isQuote ?? false,
                             type: type,
                             originalLanguage: originalLanguage,
                             audioUrl: audioUrl,
                             moodEmoji: moodEmoji,
                             storyEffects: storyEffects,
                             media: repostMedia,
                             translations: repostTranslations,
                             originalRepostOfId: originalRepostOfId,
                             visibility: nil,
                             expiresAt: nil,
                             location: location,
                             mentions: mentions)
        repost.authorRing = author.avatarRing
        repost.commentsDisabled = commentsDisabled ?? false
        repost.allowKeeping = allowKeeping ?? false
        repost.copiesEphemeralSource = copiesEphemeralSource ?? false
        return repost.resolved(preferredLanguages: preferredLanguages)
    }
}
