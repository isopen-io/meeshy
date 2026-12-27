import Foundation
import MeeshySDK

// MARK: - toggleLikePost wire body

/// Corps de `POST /posts/:id/like` quand la ligne porte une RÉACTION (story) :
/// `{ emoji }`, la forme que `LikeSchema` lit côté gateway et que le chemin
/// direct émet déjà (`ReactionRequest`, `StoryInteractionService.react`). Un
/// like simple n'a pas d'emoji et garde son corps vide — le gateway retombe
/// alors sur son défaut, exactement comme avant ce champ.
/// `nonisolated` et `internal`, comme `MarkAsReadBody` : le dispatch hérite de
/// l'isolation de son appelant, et le contrat d'encodage se lit depuis
/// `MeeshyTests`.
nonisolated struct ToggleLikePostBody: Encodable {
    let emoji: String

    /// `nil` sans emoji : un like simple ne change pas de forme sur le fil.
    static func encoded(for payload: ToggleLikePostPayload) throws -> Data? {
        try payload.emoji.map { try JSONEncoder().encode(ToggleLikePostBody(emoji: $0)) }
    }
}

// MARK: - toggleLikeComment wire body

/// Corps de `POST|DELETE /posts/:postId/comments/:commentId/like` : `{ emoji }`,
/// la forme que `LikeSchema` / `UnlikeSchema` lisent côté gateway et que le
/// chemin direct émet déjà (`PostService.likeComment` / `.unlikeComment`,
/// #24722).
///
/// **Il n'a pas de variante sans emoji, et c'est la différence avec
/// `ToggleLikePostBody`** (#24817). Là-bas, un like SIMPLE n'a pas d'emoji et
/// garde son corps vide ; ici, toute réaction en a un — le repli d'une ligne
/// gravée avant le champ est ÉCRIT (`ToggleLikeCommentPayload.servedEmoji`),
/// jamais laissé au défaut de la passerelle, qui pose un cœur à la place d'un
/// 🤣 et retire au retrait la réaction la plus RÉCENTE.
nonisolated struct ToggleLikeCommentBody: Encodable {
    let emoji: String

    /// SEUL site qui traduit un `ToggleLikeCommentPayload` persisté en octets
    /// HTTP. Toujours un corps : il n'y a pas de réaction sans emoji.
    static func encoded(for payload: ToggleLikeCommentPayload) throws -> Data {
        try JSONEncoder().encode(ToggleLikeCommentBody(emoji: payload.servedEmoji))
    }
}

/// **Ce qu'une réaction de commentaire rejouée DEMANDE au serveur** — adresse,
/// verbe, corps et en-têtes, dérivés de la seule ligne d'outbox (#24817).
///
/// Extrait de `OutboxDispatcher` parce que l'unité de ce type était À SON
/// PLAFOND de cohésion (1 500 lignes, déclaration + extensions) : le budget
/// veut qu'on extraie AVANT d'ajouter, et ceci est la chose cohésive à
/// extraire — la traduction d'une intention persistée en requête HTTP, à côté
/// du corps qu'elle porte. Le dispatcher ne garde que l'envoi et son journal.
///
/// `nil` quand la ligne ne nomme aucun `postId` : elle ne désigne alors aucune
/// route, et son rejeu n'a rien à poser.
nonisolated struct ToggleLikeCommentRequest {
    let endpoint: PostsEndpoint
    let method: String
    let body: Data
    let headers: [String: String]

    init?(record: OutboxRecord, payload: ToggleLikeCommentPayload) throws {
        let anchor = record.conversationId
        guard let postId = payload.resolvedPostId(
            anchor: anchor == OfflineQueue.globalConversationSentinel ? nil : anchor
        ) else { return nil }
        self.endpoint = PostsEndpoint.byPostIdCommentsByCommentIdLike(postId: postId, commentId: payload.commentId)
        self.method = payload.liked ? "POST" : "DELETE"
        self.body = try ToggleLikeCommentBody.encoded(for: payload)
        self.headers = ["X-Client-Mutation-Id": payload.clientMutationId]
    }
}

// MARK: - deleteComment wire body

/// Corps de `DELETE /posts/:postId/comments/:commentId` quand la ligne porte un
/// retrait par la MODÉRATION : `{ reason }` (#24930).
///
/// **Il a une variante SANS corps, et c'est la différence qui compte.** La
/// passerelle lit deux gestes sur cette seule route : l'AUTEUR qui retire son
/// propre commentaire (DELETE sans corps, à l'octet près celui d'avant ce lot
/// — `deleteRemovingContent`, #11151) et un TIERS admis à modérer, qui DOIT
/// joindre son motif. Sans lui, `decideContentRemoval` rend
/// `400 MODERATION_REASON_REQUIRED` : un refus TERMINAL, donc une ligne qui
/// s'épuise, un commentaire retiré sous les yeux du modérateur et jamais
/// retiré en base, ni dans l'audit (`recordContentRemoval`), ni chez l'auteur
/// (`notifyContentRemoved`).
///
/// La FORME du corps n'est pas redéclarée ici : c'est `ContentRemovalBody`
/// (SDK), celle que le chemin direct émet déjà. Une jumelle du contrat d'un
/// retrait de modération ne se verrait diverger depuis aucun des deux sites.
nonisolated enum DeleteCommentBody {

    /// SEUL site qui traduit un `DeleteCommentPayload` persisté en octets
    /// HTTP. `nil` sans motif : le retrait d'un auteur ne change pas de forme
    /// sur le fil.
    static func encoded(for payload: DeleteCommentPayload) throws -> Data? {
        try payload.reason.map { try JSONEncoder().encode(ContentRemovalBody(reason: $0)) }
    }
}

/// **Ce qu'une suppression de commentaire rejouée DEMANDE au serveur** —
/// adresse, verbe, corps et en-têtes, dérivés de la seule ligne d'outbox
/// (#24930).
///
/// Extrait de `OutboxDispatcher` pour la raison exacte qui a fait extraire
/// `ToggleLikeCommentRequest` : l'unité de ce type est À SON PLAFOND de
/// cohésion (1 500 lignes, déclaration + extensions), et le budget veut qu'on
/// extraie AVANT d'ajouter. Le dispatcher ne garde que l'envoi et son journal.
///
/// `DeleteCommentPayload` ne porte que le `commentId` ; la route est
/// `/posts/:postId/comments/:commentId`, et le `postId` est gravé dans
/// `OutboxRecord.conversationId` à l'enfilage plutôt que réintroduit dans le
/// payload, qui sert de clé de déduplication à la passerelle (`MutationLog`).
/// `nil` quand la ligne ne le nomme pas : elle ne désigne alors aucune route.
nonisolated struct DeleteCommentRequest {
    let endpoint: PostsEndpoint
    let method: String
    /// `nil` pour le retrait d'un AUTEUR — la requête part sans corps, à
    /// l'octet près celle d'avant #24930. Non-`nil` pour un retrait de
    /// MODÉRATION, que la passerelle refuse en
    /// `400 MODERATION_REASON_REQUIRED` sans son motif.
    let body: Data?
    let headers: [String: String]

    init?(record: OutboxRecord, payload: DeleteCommentPayload) throws {
        let anchor = record.conversationId
        guard anchor != OfflineQueue.globalConversationSentinel else { return nil }
        self.endpoint = PostsEndpoint.byPostIdCommentsByCommentId(postId: anchor, commentId: payload.commentId)
        self.method = "DELETE"
        self.body = try DeleteCommentBody.encoded(for: payload)
        self.headers = ["X-Client-Mutation-Id": payload.clientMutationId]
    }
}

// MARK: - createComment wire body

/// Corps de `POST /posts/:postId/comments` — la forme que `CreateCommentSchema`
/// lit côté gateway, et l'ULTIME saut d'un commentaire rejoué depuis la file
/// durable.
///
/// Il vivait NESTÉ dans `dispatchCreateComment`, donc hors d'atteinte de tout
/// témoin : retirer une clé de cet encodeur ne faisait rougir nulle part, et le
/// voyage de la langue d'écriture (#6587) s'arrêtait au dernier mètre sans un
/// seul signal. Hissé au fichier, `nonisolated` et `internal` comme
/// `MarkAsReadBody` et `ToggleLikePostBody` — le dispatch hérite de l'isolation
/// de son appelant, et le contrat d'encodage se lit depuis `MeeshyTests`.
nonisolated struct CreateCommentBody: Encodable {
    let content: String
    let parentId: String?
    /// Lieu partagé — même clé `location` que le chemin direct
    /// (`PostService.addComment`), hissée par le gateway depuis
    /// `metadata.location`.
    let location: SharedPlace?
    let effectFlags: Int?
    /// Langue d'ÉCRITURE déclarée par l'auteur (#6587) — `CreateCommentSchema`
    /// l'accepte côté gateway, et `PostTranslationService.translateComment`
    /// ne retombe sur son heuristique de mots QUE si la clé est absente.
    /// Encodée en `encodeIfPresent` : une ligne gravée avant le champ rejoue
    /// sans la clé, donc sous le repli, exactement comme avant.
    let originalLanguage: String?
    /// **L'ANCRE du média cité** (#6578) — l'ULTIME saut d'une citation rejouée
    /// depuis la file durable. Le serveur attend un OBJET
    /// (`quotedPostMedia: { postMediaId }`) et REFUSE en 400 un média étranger
    /// au post commenté : encoder une chaîne plate ferait échouer l'envoi
    /// entier, pas seulement la citation.
    let quotedPostMediaId: String?
    /// Les médias du commentaire, DÉJÀ téléversés (#9743). `nil` quand il n'en
    /// porte aucun : la clé ne part pas, comme avant le champ.
    var attachmentIds: [String]? = nil
    var mobileTranscription: MobileTranscriptionPayload? = nil
    /// Le sticker du commentaire (#23513) — sa référence seule, ou son
    /// descripteur hérité à côté de son image (`attachmentIds`).
    var sticker: MessageSticker? = nil

    enum CodingKeys: String, CodingKey {
        case content, parentId, location, effectFlags, originalLanguage, quotedPostMedia
        case attachmentIds, mobileTranscription, sticker
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(content, forKey: .content)
        if let parentId { try container.encode(parentId, forKey: .parentId) }
        try container.encodeIfPresent(location, forKey: .location)
        try container.encodeIfPresent(effectFlags, forKey: .effectFlags)
        try container.encodeIfPresent(originalLanguage, forKey: .originalLanguage)
        // `encodeIfPresent` : une ligne gravée avant le champ rejoue SANS la
        // clé, donc exactement comme avant.
        try container.encodeIfPresent(
            quotedPostMediaId.map { CreateCommentRequest.QuotedPostMediaAnchor(postMediaId: $0) },
            forKey: .quotedPostMedia
        )
        try container.encodeIfPresent(attachmentIds, forKey: .attachmentIds)
        try container.encodeIfPresent(mobileTranscription, forKey: .mobileTranscription)
        try container.encodeIfPresent(sticker, forKey: .sticker)
    }

    /// SEUL site qui traduit un `CreateCommentPayload` persisté en octets HTTP.
    static func encoded(for payload: CreateCommentPayload, attachmentIds: [String] = []) throws -> Data {
        try JSONEncoder().encode(CreateCommentBody(
            content: payload.content,
            parentId: payload.parentCommentId,
            location: payload.location,
            effectFlags: payload.effectFlags,
            originalLanguage: payload.originalLanguage,
            quotedPostMediaId: payload.quotedPostMediaId,
            attachmentIds: attachmentIds.isEmpty ? nil : attachmentIds,
            mobileTranscription: attachmentIds.isEmpty ? nil : payload.mobileTranscription,
            sticker: payload.sticker
        ))
    }
}

// MARK: - updateProfile wire bodies

/// Wire body for `PATCH /users/me/avatar` — mirrors the online path's
/// `UserService.updateAvatar(url:)` body shape (`updateAvatarSchema` on the
/// gateway: `{ avatar: string }`).
nonisolated struct UpdateProfileAvatarBody: Encodable {
    let avatar: String
}

/// **Ce qu'une édition de profil rejouée DEMANDE au serveur** — jusqu'à DEUX
/// requêtes, parce que l'avatar ne passe pas par la même route (#24933).
///
/// Extrait de `OutboxDispatcher` pour la raison exacte qui a fait extraire
/// `DeleteCommentRequest` (#24930) : l'unité de ce type est à son plafond de
/// cohésion (1 500 lignes, déclaration + extensions), et le budget veut qu'on
/// extraie AVANT d'ajouter. Le dispatcher ne garde que l'envoi et son journal.
///
/// ## Les deux décisions qui vivent ici
///
/// 1. **Le corps du profil part en OCTETS**, tels que l'enfileur les a écrits.
///    `UpdateProfilePayload` déclarait `displayName` et `bio` : recomposer
///    perdait les dix autres champs d'un `UpdateProfileRequest`, et en aurait
///    perdu un de plus à chaque champ ajouté.
/// 2. **Une clé que le schéma strict refuse est arrêtée ICI.**
///    `updateUserProfileSchema` (`packages/shared/utils/validation.ts`) est
///    `.strict()` et ne déclare ni `avatar` ni `avatarUrl` : une telle clé
///    rejette la requête ENTIÈRE en 400 et emporte les champs légitimes du même
///    corps. Le refus est levé avant l'envoi plutôt que subi cinq fois — un 400
///    est terminal pour `OutboxFlusher`, mais l'aller-retour, lui, ne sert à
///    rien. L'avatar a sa route (`PATCH /users/me/avatar`, `updateAvatarSchema`),
///    comme le chemin en ligne (`UserService.updateAvatar`).
///
/// **Le refus est ATOMIQUE, et c'est un choix — ne pas le « corriger » en succès
/// partiel.** Il part de l'`init`, donc AVANT qu'aucune des deux requêtes ne soit
/// envoyée : une charge fautive ne produit aucun effet, et sa ligne est
/// dead-lettrée en disant « Profil non mis à jour » à la pastille. L'autre forme
/// — sauter la seule étape des champs et laisser partir l'avatar — appliquerait
/// une moitié du geste, retirerait la ligne, et **n'avertirait personne que les
/// champs sont perdus**. C'est exactement le défaut que #24930 a nommé : un geste
/// qui réussit à l'écran et échoue en base est pire qu'un geste qui échoue
/// visiblement.
nonisolated struct UpdateProfileRequests {

    struct Step {
        let endpoint: UsersEndpoint
        let method: String
        /// `nil` n'arrive pas pour ce genre — les deux étapes portent un corps —
        /// mais la forme suit celle qu'`APIClient` attend.
        let body: Data?
        let headers: [String: String]
    }

    /// Dans l'ORDRE d'envoi : l'avatar d'abord, les champs ensuite. Vide quand
    /// la ligne ne porte rien à écrire — le dispatcher n'envoie alors rien.
    let steps: [Step]

    init(record: OutboxRecord, payload: UpdateProfilePayload) throws {
        let headers = ["X-Client-Mutation-Id": payload.clientMutationId]
        var steps: [Step] = []

        if let avatarUrl = payload.avatarUrl {
            steps.append(
                Step(
                    endpoint: .meAvatar,
                    method: "PATCH",
                    body: try JSONEncoder().encode(UpdateProfileAvatarBody(avatar: avatarUrl)),
                    headers: headers
                )
            )
        }

        if let fields = payload.fields, ProfileFieldsBody.carriesAnEdit(fields) {
            guard !ProfileFieldsBody.carriesAKeyTheSchemaRefuses(fields) else {
                throw MeeshyError.server(
                    statusCode: 400,
                    message: "Profile body carries a key updateUserProfileSchema refuses for \(record.id)"
                )
            }
            steps.append(Step(endpoint: .me, method: "PATCH", body: fields, headers: headers))
        }

        self.steps = steps
    }
}

/// Corps de `POST /conversations/:id/mark-read` — les messages RÉELLEMENT
/// affichés. `MarkReadBodySchema` est `.strict()` côté gateway : toute clé non
/// déclarée rejette la requête ENTIÈRE en 400, ce qui perdrait aussi les
/// lectures légitimes du même lot. D'où un type qui ne porte que `messageIds`.
/// `internal` (et non `private`) pour que son contrat d'encodage soit
/// directement testable depuis `MeeshyTests`.
///
/// Voir `docs/superpowers/specs/2026-07-24-read-exactness-design.md`.
nonisolated struct MarkAsReadBody: Encodable {
    let messageIds: [String]

    /// Version linguistique affichée pendant que le lot défilait.
    var language: String?

    /// EXCEPTIONS à `language`, par message : sans traduction disponible, c'est
    /// l'ORIGINAL qui s'affiche. Restreintes au lot réellement envoyé — le
    /// gateway n'accepte que des identifiants qu'il vient de recevoir, une clé
    /// écartée par le plafond ferait rejeter le corps entier.
    var messageLanguages: [String: String]?

    /// Le lecteur a atteint ce message, le plus récent : le curseur de non-lus
    /// avance jusque-là et le badge tombe à zéro côté serveur. N'élargit PAS
    /// l'ensemble des messages marqués lus — cf. `MarkAsReadPayload`.
    var caughtUpToMessageId: String?

    /// Plafond accepté par le gateway.
    static let limit = 200

    /// Tronque en gardant les PLUS RÉCENTS : ce sont ceux que l'utilisateur
    /// vient de voir, et dépasser la borne ferait rejeter tout le lot.
    static func cap(_ ids: [String]) -> [String] {
        ids.count <= limit ? ids : Array(ids.suffix(limit))
    }

    /// Restreint les exceptions aux identifiants effectivement rapportés.
    static func scopedLanguages(
        _ table: [String: String]?,
        to reported: [String]
    ) -> [String: String]? {
        guard let table, !table.isEmpty else { return nil }
        let allowed = Set(reported)
        let scoped = table.filter { allowed.contains($0.key) }
        return scoped.isEmpty ? nil : scoped
    }
}

nonisolated struct CreatePostBody: Encodable {
    let content: String?
    let mediaIds: [String]?
    let visibility: String
    let originalLanguage: String?
    /// Post type forwarded to `CreatePostSchema`. Omitted when nil so the
    /// gateway applies its `POST` default — keeps legacy rows (written
    /// before reel-offline carried no `type`) replaying as plain posts.
    let type: String?
    // STATUS/mood fields — only set for `type == "STATUS"` rows; omitted
    // (and ignored by the gateway) otherwise.
    let moodEmoji: String?
    let audioUrl: String?
    let audioDuration: Int?
    let visibilityUserIds: [String]?
    /// Task 17 — même clé top-level `location` que le chemin direct
    /// (`CreatePostRequest`, `PostService.create`) : sans elle ici, la
    /// position survivrait jusqu'au décodage de `CreatePostPayload` mais
    /// serait tout de même jetée en silence à l'ultime saut réseau.
    let location: SharedPlace?
    /// Les références DÉCLARÉES (note, silence) — même clé que le chemin
    /// direct. Sans elle, nommer quelqu'un dans un post TEXTE, le cas le plus
    /// courant de l'app, ne produirait rien : ces posts-là n'empruntent que
    /// ce chemin.
    let mentions: [PostMentionInput]?
    /// Le SECOND opt-in de position — même clé top-level `discoverabilityPrecision`
    /// que le chemin direct (`CreatePostRequest`). Sans elle ICI, le
    /// consentement survivrait jusqu'au décodage de `CreatePostPayload` puis
    /// serait jeté en silence à l'ultime saut réseau : exactement le défaut
    /// que `location` a payé avant lui, et sur le chemin que prend le cas
    /// nominal (post TEXTE + lieu).
    let discoverabilityPrecision: DiscoverabilityPrecision?
    /// La publication REPARTAGÉE — même clé top-level `repostOfId` que le
    /// chemin direct (`CreatePostRequest`). Sans elle ICI, l'attribution
    /// survivrait jusqu'au décodage de `CreatePostPayload` puis serait jetée en
    /// silence à l'ultime saut réseau : le défaut que `location` a payé avant
    /// elle. **Seul porteur de l'attribution** — pas de `viaUsername`, que le
    /// gateway n'a jamais lu.
    let repostOfId: String?
    /// La transcription faite SUR L'APPAREIL. Le gateway la persiste sur le
    /// premier `PostMedia` audio et évite alors la re-transcription Whisper.
    /// Sa graphie (`duration_ms`, `speaker_id`) est portée par les
    /// `CodingKeys` du type lui-même — ne pas la réécrire ici.
    let mobileTranscription: MobileTranscriptionPayload?
    /// **LE CANVAS** — même clé top-level `storyEffects` que le chemin direct
    /// (`CreatePostRequest`, `PostService.createCanvasPost`), et même schéma
    /// gateway (`CreatePostSchema`).
    ///
    /// Sans elle ICI, la scène survivait jusqu'au décodage de
    /// `CreatePostPayload` puis était jetée en silence à l'ultime saut réseau :
    /// exactement le défaut que `location`, `discoverabilityPrecision` et
    /// `repostOfId` ont payé avant elle, sur le chemin que prend **tout** post
    /// du meuble.
    ///
    /// > Trois champs ont déjà été perdus à ce même mètre du fil, et chacun
    /// > porte son commentaire disant pourquoi. Ce type est un INVENTAIRE
    /// > recopié à la main : rien n'y signale un champ absent — ni le
    /// > compilateur, ni le schéma, ni le serveur, qui publie sans lui.
    let storyEffects: StoryEffects?
    /// **Les LÉGENDES par média** — même clé top-level `mediaCaption` que le
    /// chemin direct (`CreatePostRequest`, `PostService.createCanvasPost`).
    /// Clée par `PostMedia.id`, la seule que le gateway reconnaisse : il filtre
    /// le reste sans rien dire.
    let mediaCaption: [String: String]?

    /// Le texte ALTERNATIF par média, keyé `PostMedia.id` — champ distinct de
    /// la légende dans `CreatePostSchema`, et jamais son repli.
    let mediaAlt: [String: String]?

    /// **L'autorisation d'extraction du son** (#3996) — même clé top-level
    /// `allowSoundExtraction` que le chemin direct (`CreatePostRequest`,
    /// `PostService.create`). Sans elle ICI, le choix de l'auteur survivait
    /// jusqu'au décodage de `CreatePostPayload` puis était jeté en silence à
    /// l'ultime saut réseau — exactement le défaut que `storyEffects` a payé
    /// avant lui, sur le chemin que prend tout post/réel du meuble.
    let allowSoundExtraction: Bool?

    /// La publication naît fermée aux commentaires (#16541) — le choix du
    /// composer, relu sur la ligne (`CreatePostPayload`). `nil` omet la clé.
    let commentsDisabled: Bool?

    /// **La communauté où la publication est posée** (#21455) — même clé
    /// top-level `communityId` que le chemin direct (`CreatePostRequest`).
    /// Relue sur la ligne (`CreatePostPayload`) ; `nil` omet la clé.
    let communityId: String?

    /// **La VILLE d'origine** (spec « ville des publications » § 1) — même clé top-level que le chemin direct
    /// (`CreatePostRequest.originPosition`), déjà ramenée à la grille CITY. Seul champ À DÉFAUT de ce corps : il
    /// vient en dernier, et un site qui ne la connaît pas (rejeu d'une ligne d'avant) publie sans ville, le sens
    /// protecteur. `OutboxDispatcher.dispatchCreatePost` le pose toujours explicitement.
    var originPosition: PostOriginPosition? = nil

    /// L'auteur permet de garder le RENDU (#22821) ; `nil` OMET la clé : refus.
    var allowKeeping: Bool? = nil

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let content, !content.isEmpty { try container.encode(content, forKey: .content) }
        if let mediaIds, !mediaIds.isEmpty { try container.encode(mediaIds, forKey: .mediaIds) }
        try container.encode(visibility, forKey: .visibility)
        if let originalLanguage, !originalLanguage.isEmpty { try container.encode(originalLanguage, forKey: .originalLanguage) }
        if let type, !type.isEmpty { try container.encode(type, forKey: .type) }
        if let moodEmoji, !moodEmoji.isEmpty { try container.encode(moodEmoji, forKey: .moodEmoji) }
        if let audioUrl, !audioUrl.isEmpty { try container.encode(audioUrl, forKey: .audioUrl) }
        if let audioDuration { try container.encode(audioDuration, forKey: .audioDuration) }
        if let visibilityUserIds, !visibilityUserIds.isEmpty { try container.encode(visibilityUserIds, forKey: .visibilityUserIds) }
        if let location { try container.encode(location, forKey: .location) }
        // Vide vaut absent à la CRÉATION : il n'existe encore aucune ligne à
        // effacer, et le `[]` du tri-état n'a de sens qu'à l'édition.
        if let mentions, !mentions.isEmpty { try container.encode(mentions, forKey: .mentions) }
        // Encodé seulement quand il existe : le schéma gateway est un
        // `z.enum().optional()`, qui REJETTE un `null` explicite — et
        // l'ABSENCE de la clé vaut « non découvrable ».
        if let discoverabilityPrecision {
            try container.encode(discoverabilityPrecision, forKey: .discoverabilityPrecision)
        }
        // Encodés seulement quand ils existent : un post d'origine n'a pas de
        // source, un post visuel n'a pas de voix — et un `null` explicite est
        // une affirmation là où il n'y en a aucune.
        if let repostOfId, !repostOfId.isEmpty { try container.encode(repostOfId, forKey: .repostOfId) }
        if let mobileTranscription {
            try container.encode(mobileTranscription, forKey: .mobileTranscription)
        }
        // Encodé seulement quand il existe : un post TEXTE n'a pas de scène, et
        // un blob vide affirmerait une scène composée puis effacée.
        if let storyEffects {
            try container.encode(storyEffects, forKey: .storyEffects)
        }
        // Vide vaut absent : une carte vide n'efface rien à la CRÉATION, et le
        // schéma n'attend pas de verdict ici.
        if let mediaCaption, !mediaCaption.isEmpty {
            try container.encode(mediaCaption, forKey: .mediaCaption)
        }
        if let mediaAlt, !mediaAlt.isEmpty {
            try container.encode(mediaAlt, forKey: .mediaAlt)
        }
        // Encodé seulement quand présent : `CreatePostSchema.allowSoundExtraction`
        // est optionnel, et un `null` explicite serait une affirmation
        // (« l'auteur a refusé ») là où il n'a rien décidé.
        if let allowSoundExtraction {
            try container.encode(allowSoundExtraction, forKey: .allowSoundExtraction)
        }
        if let commentsDisabled {
            try container.encode(commentsDisabled, forKey: .commentsDisabled)
        }
        if let allowKeeping {
            try container.encode(allowKeeping, forKey: .allowKeeping)
        }
        if let communityId, !communityId.isEmpty {
            try container.encode(communityId, forKey: .communityId)
        }
        if let originPosition {
            try container.encode(originPosition, forKey: .originPosition)
        }
    }

    enum CodingKeys: String, CodingKey {
        case content, mediaIds, visibility, originalLanguage, type
        case moodEmoji, audioUrl, audioDuration, visibilityUserIds, location, mentions
        case discoverabilityPrecision, repostOfId, mobileTranscription, storyEffects
        case mediaCaption
        case mediaAlt
        case allowSoundExtraction
        case commentsDisabled
        case allowKeeping
        case communityId
        case originPosition
    }
}
