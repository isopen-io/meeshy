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

    /// Ce que le son EST (`PostMedia.audioKind`, #21810) : vocal, fichier, talkie. `nil` d'un serveur ou d'un
    /// client antérieur : le lecteur garde sa forme de vocal.
    @LossyAudioKind public var audioKind: AudioKind?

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
