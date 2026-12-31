import Foundation
import MeeshySDK
@testable import Meeshy
import XCTest

nonisolated(unsafe) private let emptyPaginatedPosts: PaginatedAPIResponse<[APIPost]> = JSONStub.decode("""
{"success":true,"data":[],"pagination":null,"error":null}
""")

private let stubPost: APIPost = JSONStub.decode("""
{"id":"post-stub","type":"POST","content":"stub","createdAt":"2026-01-01T00:00:00.000Z","author":{"id":"a1","username":"stub"}}
""")

private let stubComment: APIPostComment = JSONStub.decode("""
{"id":"comment-stub","content":"stub","createdAt":"2026-01-01T00:00:00.000Z","author":{"id":"a1","username":"stub"}}
""")

final class MockPostService: PostServiceProviding, @unchecked Sendable {

    // MARK: - Stubbing

    var getFeedResult: Result<PaginatedAPIResponse<[APIPost]>, Error> = .success(emptyPaginatedPosts)
    var getReelsResult: Result<PaginatedAPIResponse<[APIPost]>, Error>? = nil
    var getPostsByHashtagResult: Result<PaginatedAPIResponse<[APIPost]>, Error> = .success(emptyPaginatedPosts)
    var getTrendingHashtagsResult: Result<[APIHashtag], Error> = .success([])
    var createResult: Result<APIPost, Error> = .success(stubPost)
    var deleteResult: Result<Void, Error> = .success(())
    var makePrivateResult: Result<Void, Error> = .success(())
    /// `nil` ⇒ rend l'état demandé, comme la passerelle qui l'écrit.
    var setCommentsDisabledResult: Result<Bool, Error>? = nil
    var setCommentsDisabledCalls: [(postId: String, disabled: Bool)] = []
    var makePrivateCallCount = 0
    var lastMakePrivatePostId: String?
    var lastMakePrivateAuthorId: String?
    var lastMakePrivateReason: String?
    var likeResult: Result<Void, Error> = .success(())
    var unlikeResult: Result<Void, Error> = .success(())
    var bookmarkResult: Result<Void, Error> = .success(())
    var addCommentResult: Result<APIPostComment, Error> = .success(stubComment)
    var likeCommentResult: Result<Void, Error> = .success(())
    var unlikeCommentResult: Result<Void, Error> = .success(())
    var deleteCommentResult: Result<Void, Error> = .success(())
    var repostResult: Result<APIPost, Error> = .success(stubPost)
    var shareResult: Result<Void, Error> = .success(())
    var createStoryResult: Result<APIPost, Error> = .success(stubPost)
    /// File de résultats pour les scénarios multi-slides (une story = un
    /// `createStory` par slide) : consommée en priorité, une entrée par appel.
    /// Même pattern que `getCommentsResultsQueue`.
    var createStoryResultsQueue: [Result<APIPost, Error>] = []
    /// Maintient `createStory` EN VOL tant qu'il est levé : indispensable pour
    /// tester ce qui n'arrive qu'à un upload en cours (annuler la story qui
    /// monte). L'attente honore l'annulation de tâche — `uploadTask.cancel()`
    /// en sort par un `CancellationError`, comme un TUS interrompu.
    var createStoryHangs = false
    var createWithTypeResult: Result<APIPost, Error> = .success(stubPost)

    // MARK: - Call Tracking

    var getFeedCallCount = 0
    var getPostsByHashtagCallCount = 0
    var getTrendingHashtagsCallCount = 0
    var lastGetFeedCursor: String?
    var lastGetFeedLimit: Int?

    var getReelsCallCount = 0
    var lastGetReelsSeedId: String?
    var lastGetReelsCursor: String?
    var lastGetReelsLimit: Int?

    var createCallCount = 0
    var lastCreateContent: String?
    var lastCreateType: String?
    var lastCreateVisibility: String?
    var lastCreateVisibilityUserIds: [String]?
    var lastCreateRepostOfId: String?
    /// Références DÉCLARÉES du dernier post créé. `nil` = aucune déclaration,
    /// ce qui n'est PAS `[]` : le serveur relit alors le texte lui-même.
    var lastCreateMentions: [PostMentionInput]?
    var lastCreateLocation: SharedPlace?
    /// Le SECOND opt-in de position (spec du 2026-08-02 §2). Observable ici
    /// SEULEMENT si la surcharge complète est implémentée ci-dessous : le
    /// défaut du protocole rabat sinon l'appel sur une signature plus pauvre
    /// et laisse tomber le champ en silence — un test comptant les appels
    /// resterait vert pendant que le consentement disparaît.
    var lastCreateDiscoverabilityPrecision: DiscoverabilityPrecision?
    /// La ville d'origine remise au terminal complet (spec du 2026-12-06 § 1).
    var lastCreateOriginPosition: PostOriginPosition?
    var lastCreateCanvasOriginPosition: PostOriginPosition?
    /// La LÉGENDE par média, observée pour elle-même. L'enregistrer n'est pas
    /// du zèle : un paramètre qu'aucun observatoire ne lit se perd au premier
    /// élargissement suivant, exactement comme celui-ci s'est perdu.
    var lastCreateMediaCaption: [String: String]?

    var deleteCallCount = 0
    var lastDeletePostId: String?
    var lastDeleteReason: String?

    var likeCallCount = 0
    var lastLikePostId: String?

    var unlikeCallCount = 0
    var lastUnlikePostId: String?

    var bookmarkCallCount = 0
    var lastBookmarkPostId: String?

    var addCommentCallCount = 0
    var lastAddCommentPostId: String?
    var lastAddCommentContent: String?
    var lastAddCommentParentId: String?
    var lastAddCommentClientMutationId: String?
    var lastAddCommentAttachmentIds: [String]?

    var likeCommentCallCount = 0
    var lastLikeCommentPostId: String?
    var lastLikeCommentCommentId: String?
    /// #24722 — l'emoji que le repli REST a nommé. `nil` tant qu'aucun appel.
    var lastLikeCommentEmoji: String?
    var unlikeCommentCallCount = 0
    var lastUnlikeCommentPostId: String?
    var lastUnlikeCommentCommentId: String?
    /// #24722 — idem au retrait, où l'absence d'emoji retirerait la réaction la
    /// PLUS RÉCENTE côté passerelle.
    var lastUnlikeCommentEmoji: String?
    var deleteCommentCallCount = 0
    var lastDeleteCommentPostId: String?
    var lastDeleteCommentCommentId: String?
    var lastDeleteCommentReason: String?

    var repostCallCount = 0
    var lastRepostPostId: String?
    var lastRepostTargetType: PostType?
    var lastRepostContent: String?
    var lastRepostIsQuote: Bool?
    var lastRepostVisibility: String?
    /// Le jeton d'idempotence du repost (lot 7, tâche 7.5). Le défaut de
    /// `PostServiceProviding` le laisse tomber en silence : sans la surcharge
    /// ci-dessous, un test qui croirait vérifier son voyage vérifierait qu'il
    /// disparaît.
    var lastRepostClientMutationId: String?
    /// TOUS les jetons partis, dans l'ordre. `lastRepostClientMutationId` ne
    /// dit que le DERNIER : un témoin du double envoi a besoin de voir les deux
    /// pour pouvoir les nommer dans son message d'échec.
    var repostClientMutationIds: [String] = []
    /// Retient `repost` EN VOL jusqu'à cette date — voir `holdRepost(for:)`.
    private(set) var repostHoldUntil: Date?

    var shareCallCount = 0
    var lastSharePostId: String?
    var lastShareGenerateLink: Bool?
    var lastSharePlatform: String?

    var createStoryCallCount = 0
    var lastCreateStoryContent: String?
    var lastCreateStoryRepostOfId: String?
    var lastCreateStoryOriginalLanguage: String?
    /// Effets de la DERNIÈRE slide envoyée au serveur — sert à prouver que les
    /// thumbHashes calculés en aval du hand-off arrivent bien avant le TUS.
    var lastCreateStoryEffects: StoryEffects?
    /// Références DÉCLARÉES de la dernière slide envoyée. `nil` = aucune, ce
    /// qui n'est PAS la même chose qu'une liste vide : le serveur relit alors
    /// le texte lui-même.
    var lastCreateStoryMentions: [PostMentionInput]?
    /// Le FORMAT sous lequel la dernière publication par canevas est partie
    /// (V3-3). `nil` tant qu'aucune publication n'a eu lieu — jamais `.story`
    /// par défaut, sans quoi « le format n'est pas parti » et « il est parti en
    /// story » se confondraient.
    var lastCreateCanvasPostType: PostType?
    var lastCreateCanvasMediaCaption: [String: String]?

    var createWithTypeCallCount = 0
    var lastCreateWithTypeType: PostType?

    var updateCallCount = 0
    var lastUpdatePostId: String?
    var lastUpdateContent: String?
    var lastUpdateVisibility: String?
    var lastUpdateVisibilityUserIds: [String]?
    var lastUpdateOriginalLanguage: String?
    var lastUpdateType: String?
    var lastUpdateRemoveMediaIds: [String]?
    var lastUpdateStoryEffects: StoryEffects?
    var lastUpdateMediaIds: [String]?
    var lastUpdateLocation: PostLocationUpdate?
    /// Références DÉCLARÉES de la dernière édition. TROIS états observables :
    /// `nil` (clé absente — le serveur préserve), `[]` (effacement explicite),
    /// une liste (remplacement).
    var lastUpdateMentions: [PostMentionInput]?

    var getPostViewsCallCount = 0
    var getUserPostsCallCount = 0
    /// Curseur reçu par le dernier `getUserPosts` — vérifie la reprise au
    /// curseur persisté (pagination du profil).
    var lastGetUserPostsCursor: String?
    /// File de résultats page-par-page pour `getUserPosts` ; vide → repli sur
    /// `getFeedResult` (comportement historique).
    var getUserPostsResultsQueue: [Result<PaginatedAPIResponse<[APIPost]>, Error>] = []
    var getCommentRepliesCallCount = 0
    var lastGetCommentRepliesPostId: String?
    var lastGetCommentRepliesCommentId: String?
    var lastGetCommentRepliesCursor: String?
    var getCommentRepliesResult: Result<PaginatedAPIResponse<[APIPostComment]>, Error> = {
        let empty: PaginatedAPIResponse<[APIPostComment]> = JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"error":null}
        """)
        return .success(empty)
    }()
    /// File de pages pour les tests multi-pages (pagination / chasse paginée
    /// d'une réponse notifiée) : consommée en priorité, une entrée par appel.
    /// Même pattern que `getCommentsResultsQueue`.
    var getCommentRepliesResultsQueue: [Result<PaginatedAPIResponse<[APIPostComment]>, Error>] = []
    var getCommunityPostsCallCount = 0
    /// Communauté et curseur reçus par le dernier `getCommunityPosts` (#16878).
    var lastGetCommunityPostsCommunityId: String?
    var lastGetCommunityPostsCursor: String?
    /// File de résultats page par page pour `getCommunityPosts` ; vide → repli
    /// sur `getFeedResult` (comportement historique).
    var getCommunityPostsResultsQueue: [Result<PaginatedAPIResponse<[APIPost]>, Error>] = []

    var getBookmarksResult: Result<PaginatedAPIResponse<[APIPost]>, Error> = .success(emptyPaginatedPosts)
    var getBookmarksCallCount = 0
    var lastGetBookmarksCursor: String?

    var removeBookmarkResult: Result<Void, Error> = .success(())
    var removeBookmarkCallCount = 0
    var lastRemoveBookmarkPostId: String?

    var getPostResult: Result<APIPost, Error> = .success(stubPost)
    /// Le temps que mettent `getPost` et `getComments` : annulés pendant ce temps, ils lèvent comme une vraie requête.
    var readDelay: Duration?
    var getPostCallCount = 0
    var lastGetPostId: String?

    var getCommentsResult: Result<PaginatedAPIResponse<[APIPostComment]>, Error> = {
        let empty: PaginatedAPIResponse<[APIPostComment]> = JSONStub.decode("""
        {"success":true,"data":[],"pagination":null,"error":null}
        """)
        return .success(empty)
    }()
    var getCommentsCallCount = 0
    var lastGetCommentsPostId: String?
    var lastGetCommentsCursor: String?
    var lastGetCommentsLimit: Int?
    /// Les réponses demandées par racine (#26655) ; `nil` tant que personne n'en demande.
    var lastGetCommentsReplies: Int?
    /// File de pages pour les tests multi-pages (chasse paginée d'un
    /// commentaire notifié) : consommée en priorité, une entrée par appel.
    var getCommentsResultsQueue: [Result<PaginatedAPIResponse<[APIPostComment]>, Error>] = []
    /// Ce qui arrive pendant qu'une page se lit (un écho du socket, #26661).
    var duringGetComments: (@MainActor () -> Void)?

    /// #10483 — la porte `POST /social/events` : chaque lot reçu, dans l'ordre,
    /// et l'identité sous laquelle il est parti. La file de résultats est
    /// consommée en priorité, une entrée par appel.
    var recordSocialEventsCallCount = 0
    var recordedSocialEventBatches: [[SocialEvent]] = []
    /// #10500 — les mêmes lots, enveloppes comprises (`eventId`, `occurredAt`).
    var recordedStampedSocialEventBatches: [[StampedSocialEvent]] = []
    var recordedSocialEventsCredentials: [SocialEventsCredential] = []
    /// #26654 — les files qui confient leurs impressions au lot du compte.
    var audienceCompanions: [@MainActor () -> (any AudienceLotCompanion)?] = []
    var recordSocialEventsResult: Result<SocialEventsReceipt, Error> = .success(SocialEventsReceipt(recorded: 0, rejected: 0))
    var recordSocialEventsResultsQueue: [Result<SocialEventsReceipt, Error>] = []
    /// Ce qui se passe à l'écran PENDANT que le lot voyage (#26654).
    var duringRecordSocialEvents: (@MainActor () async -> Void)?
    var recordedSocialEvents: [SocialEvent] { recordedSocialEventBatches.flatMap { $0 } }
    /// #10500 — les lots v2, tels que partis sur le fil (corps JSON décodé).
    var recordedSocialEventsV2Bodies: [[String: Any]] = []
    var recordSocialEventsV2Result: Result<SocialEventsV2Receipt, Error> = .success(SocialEventsV2Receipt(recorded: 0, rejected: 0))
    var recordedSocialEventsV2Types: [String] {
        recordedSocialEventsV2Bodies.flatMap { ($0["events"] as? [[String: Any]] ?? []).compactMap { $0["type"] as? String } }
    }
    /// Les impressions reçues par la porte, dans l'ordre.
    var recordedImpressions: [SocialEvent] {
        recordedSocialEvents.filter { if case .impression = $0 { return true } else { return false } }
    }
    /// Les vues reçues par la porte, dans l'ordre.
    var recordedViews: [SocialEvent] {
        recordedSocialEvents.filter { if case .view = $0 { return true } else { return false } }
    }
    /// Les identifiants du dernier lot reçu par la porte.
    var lastSocialEventPostIds: [String]? { recordedSocialEventBatches.last?.map(\.postId) }
    /// Les identifiants des impressions reçues, dans l'ordre.
    var recordedImpressionPostIds: [String] { recordedImpressions.map(\.postId) }
    /// Les sources des impressions reçues, dans l'ordre.
    var recordedImpressionSources: [String] {
        recordedImpressions.compactMap { if case .impression(_, let source, _, _, _) = $0 { return source } else { return nil } }
    }
    /// #10501 — les impressions reçues, sans leur contexte de listing ni leur
    /// visibilité : ce qui est COMPTÉ, quel que soit ce qui le qualifie.
    var recordedCountedImpressions: [SocialEvent] {
        recordedImpressions.compactMap {
            guard case .impression(let postId, let source, let surface, _, _) = $0 else { return nil }
            return .impression(postId: postId, source: source, surface: surface)
        }
    }

    // MARK: - Protocol Conformance

    func getFeed(cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        getFeedCallCount += 1
        lastGetFeedCursor = cursor
        lastGetFeedLimit = limit
        return try getFeedResult.get()
    }

    func getReels(seedReelId: String?, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        getReelsCallCount += 1
        lastGetReelsSeedId = seedReelId
        lastGetReelsCursor = cursor
        lastGetReelsLimit = limit
        // Falls through to `getFeedResult` when no dedicated reels stub is set, so
        // existing tests that only stub the feed keep working unchanged.
        return try (getReelsResult ?? getFeedResult).get()
    }

    /// Une réponse par curseur, servie après ce que le témoin fait PENDANT l'appel.
    var getPostsByHashtagByCursor: [String: PaginatedAPIResponse<[APIPost]>] = [:]
    var duringGetPostsByHashtag: (@MainActor (_ cursor: String?) async -> Void)?

    func getPostsByHashtag(tag: String, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        getPostsByHashtagCallCount += 1
        await duringGetPostsByHashtag?(cursor)
        if let served = getPostsByHashtagByCursor[cursor ?? ""] { return served }
        return try getPostsByHashtagResult.get()
    }

    func getTrendingHashtags(limit: Int) async throws -> [APIHashtag] {
        getTrendingHashtagsCallCount += 1
        return try getTrendingHashtagsResult.get()
    }

    func create(content: String?, type: String, visibility: String, moodEmoji: String?,
                mediaIds: [String]?, audioUrl: String?, audioDuration: Int?,
                originalLanguage: String?,
                mobileTranscription: MobileTranscriptionPayload?,
                repostOfId: String?) async throws -> APIPost {
        createCallCount += 1
        lastCreateContent = content
        lastCreateType = type
        lastCreateRepostOfId = repostOfId
        return try createResult.get()
    }

    /// Surcharge COMPLÈTE du terminal réel : c'est elle que `PostService`
    /// implémente et que `FeedViewModel.createPost` appelle. Sans elle, le
    /// défaut du protocole rabat l'appel sur la signature `visibilityUserIds`
    /// et `discoverabilityPrecision` s'évapore — un test vert prouverait
    /// l'inverse de ce qu'il croit.
    ///
    /// **`mediaCaption` a été AJOUTÉ à la requirement, et l'oublier ici a rendu
    /// deux suites rouges** (#4117, #4118). Une surcharge du double qui perd un
    /// paramètre ne casse RIEN à la compilation — l'extension par défaut du
    /// protocole rabat l'appel sur une signature plus pauvre, en silence. Le
    /// paragraphe ci-dessus l'annonçait mot pour mot et ça n'a rien empêché :
    /// `test_leDouble_observeLaRequirementCompleteDeCreate` le fait rougir.
    func create(content: String?, type: String, visibility: String, visibilityUserIds: [String]?,
                moodEmoji: String?, mediaIds: [String]?, audioUrl: String?, audioDuration: Int?,
                originalLanguage: String?,
                mobileTranscription: MobileTranscriptionPayload?,
                repostOfId: String?, location: SharedPlace?,
                mentions: [PostMentionInput]?,
                allowSoundExtraction: Bool?, mediaAlt: [String: String]?,
                mediaCaption: [String: String]?,
                discoverabilityPrecision: DiscoverabilityPrecision?) async throws -> APIPost {
        lastCreateDiscoverabilityPrecision = discoverabilityPrecision
        lastCreateMediaCaption = mediaCaption
        return try await create(content: content, type: type, visibility: visibility,
                                visibilityUserIds: visibilityUserIds, moodEmoji: moodEmoji,
                                mediaIds: mediaIds, audioUrl: audioUrl, audioDuration: audioDuration,
                                originalLanguage: originalLanguage, mobileTranscription: mobileTranscription,
                                repostOfId: repostOfId, location: location, mentions: mentions)
    }

    /// La ville d'origine : sans cette surcharge, le défaut du protocole la jetterait et elle serait inobservable.
    func create(content: String?, type: String, visibility: String, visibilityUserIds: [String]?,
                moodEmoji: String?, mediaIds: [String]?, audioUrl: String?, audioDuration: Int?,
                originalLanguage: String?,
                mobileTranscription: MobileTranscriptionPayload?,
                repostOfId: String?, location: SharedPlace?,
                mentions: [PostMentionInput]?,
                allowSoundExtraction: Bool?, mediaAlt: [String: String]?,
                mediaCaption: [String: String]?,
                discoverabilityPrecision: DiscoverabilityPrecision?,
                originPosition: PostOriginPosition?) async throws -> APIPost {
        lastCreateOriginPosition = originPosition
        return try await create(content: content, type: type, visibility: visibility,
                                visibilityUserIds: visibilityUserIds, moodEmoji: moodEmoji,
                                mediaIds: mediaIds, audioUrl: audioUrl, audioDuration: audioDuration,
                                originalLanguage: originalLanguage, mobileTranscription: mobileTranscription,
                                repostOfId: repostOfId, location: location, mentions: mentions,
                                allowSoundExtraction: allowSoundExtraction, mediaAlt: mediaAlt,
                                mediaCaption: mediaCaption, discoverabilityPrecision: discoverabilityPrecision)
    }

    /// Surcharge de l'audience NOMMÉE : même raison que ci-dessous — sans
    /// elle, le défaut du protocole rabat l'appel sur la signature sans liste
    /// et `visibilityUserIds` deviendrait inobservable.
    func create(content: String?, type: String, visibility: String, visibilityUserIds: [String]?,
                moodEmoji: String?, mediaIds: [String]?, audioUrl: String?, audioDuration: Int?,
                originalLanguage: String?,
                mobileTranscription: MobileTranscriptionPayload?,
                repostOfId: String?, location: SharedPlace?,
                mentions: [PostMentionInput]?) async throws -> APIPost {
        lastCreateVisibility = visibility
        lastCreateVisibilityUserIds = visibilityUserIds
        return try await create(content: content, type: type, visibility: visibility, moodEmoji: moodEmoji,
                                mediaIds: mediaIds, audioUrl: audioUrl, audioDuration: audioDuration,
                                originalLanguage: originalLanguage, mobileTranscription: mobileTranscription,
                                repostOfId: repostOfId, location: location, mentions: mentions)
    }

    /// Surcharge COMPLÈTE : sans elle, le défaut du protocole rabat l'appel sur
    /// la signature courte et les références déclarées disparaissent avant
    /// d'être observables — un test vert prouverait l'inverse de ce qu'il croit.
    func create(content: String?, type: String, visibility: String, moodEmoji: String?,
                mediaIds: [String]?, audioUrl: String?, audioDuration: Int?,
                originalLanguage: String?,
                mobileTranscription: MobileTranscriptionPayload?,
                repostOfId: String?, location: SharedPlace?,
                mentions: [PostMentionInput]?) async throws -> APIPost {
        lastCreateMentions = mentions
        lastCreateLocation = location
        return try await create(content: content, type: type, visibility: visibility, moodEmoji: moodEmoji,
                                mediaIds: mediaIds, audioUrl: audioUrl, audioDuration: audioDuration,
                                originalLanguage: originalLanguage, mobileTranscription: mobileTranscription,
                                repostOfId: repostOfId)
    }

    func delete(postId: String) async throws {
        try await delete(postId: postId, reason: nil)
    }

    func delete(postId: String, reason: String?) async throws {
        deleteCallCount += 1
        lastDeletePostId = postId
        lastDeleteReason = reason
        try deleteResult.get()
    }

    func makePrivate(postId: String, authorId: String, reason: String?) async throws {
        makePrivateCallCount += 1
        lastMakePrivatePostId = postId
        lastMakePrivateAuthorId = authorId
        lastMakePrivateReason = reason
        try makePrivateResult.get()
    }

    func like(postId: String) async throws {
        likeCallCount += 1
        lastLikePostId = postId
        try likeResult.get()
    }

    func unlike(postId: String) async throws {
        unlikeCallCount += 1
        lastUnlikePostId = postId
        try unlikeResult.get()
    }

    func bookmark(postId: String) async throws {
        bookmarkCallCount += 1
        lastBookmarkPostId = postId
        try bookmarkResult.get()
    }

    func addComment(postId: String, content: String, parentId: String?, effectFlags: Int?,
                    attachmentIds: [String]?, mobileTranscription: MobileTranscriptionPayload?,
                    originalLanguage: String?) async throws -> APIPostComment {
        addCommentCallCount += 1
        lastAddCommentPostId = postId
        lastAddCommentContent = content
        lastAddCommentParentId = parentId
        lastAddCommentAttachmentIds = attachmentIds
        return try addCommentResult.get()
    }

    func addComment(postId: String, content: String, parentId: String?, effectFlags: Int?, clientMutationId: String?) async throws -> APIPostComment {
        lastAddCommentClientMutationId = clientMutationId
        return try await addComment(postId: postId, content: content, parentId: parentId, effectFlags: effectFlags,
                                    attachmentIds: nil, mobileTranscription: nil, originalLanguage: nil)
    }

    func likeComment(postId: String, commentId: String, emoji: String) async throws {
        likeCommentCallCount += 1
        lastLikeCommentPostId = postId
        lastLikeCommentCommentId = commentId
        lastLikeCommentEmoji = emoji
        try likeCommentResult.get()
    }

    func unlikeComment(postId: String, commentId: String, emoji: String) async throws {
        unlikeCommentCallCount += 1
        lastUnlikeCommentPostId = postId
        lastUnlikeCommentCommentId = commentId
        lastUnlikeCommentEmoji = emoji
        try unlikeCommentResult.get()
    }

    func deleteComment(postId: String, commentId: String) async throws {
        try await deleteComment(postId: postId, commentId: commentId, reason: nil)
    }

    func deleteComment(postId: String, commentId: String, reason: String?) async throws {
        deleteCommentCallCount += 1
        lastDeleteCommentPostId = postId
        lastDeleteCommentCommentId = commentId
        lastDeleteCommentReason = reason
        try deleteCommentResult.get()
    }

    /// Defaults mirror `PostService.repost`, which defaults every parameter.
    /// Without them a caller that omits an argument compiles against the real
    /// service and fails against this mock — which is exactly how `visibility`
    /// broke the test target when it was added.
    func repost(
        postId: String,
        targetType: PostType? = nil,
        content: String? = nil,
        isQuote: Bool = false,
        visibility: String? = nil
    ) async throws -> APIPost {
        repostCallCount += 1
        lastRepostPostId = postId
        lastRepostTargetType = targetType
        lastRepostContent = content
        lastRepostIsQuote = isQuote
        lastRepostVisibility = visibility
        while let limite = repostHoldUntil, Date() < limite {
            try Task.checkCancellation()
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        return try repostResult.get()
    }

    /// Maintient tout `repost` EN VOL pendant AU PLUS `secondes` — le seul
    /// moyen d'observer ce qui n'arrive qu'à une republication en cours (un
    /// second tap sur la même carte).
    ///
    /// **La retenue est BORNÉE, et ce n'est pas un détail** : contrairement à
    /// `createStoryHangs`, un témoin du verrou « en vol » doit pouvoir voir un
    /// second appel NON retenu. Sans borne, ce second appel attendrait pour
    /// toujours et la suite se PENDRAIT au lieu de rougir — un témoin qui se
    /// pend ne dit rien de ce qu'il mesurait.
    func holdRepost(for secondes: TimeInterval) {
        repostHoldUntil = Date().addingTimeInterval(secondes)
    }

    /// Laisse retomber les vols retenus.
    func releaseRepost() { repostHoldUntil = nil }

    /// Surcharge de la variante IDEMPOTENTE : elle enregistre le jeton PUIS
    /// retombe sur la surcharge ci-dessus, de sorte que `repostCallCount` et
    /// les autres témoins continuent de compter comme avant ce lot.
    func repost(
        postId: String,
        targetType: PostType?,
        content: String?,
        isQuote: Bool,
        visibility: String?,
        clientMutationId: String?
    ) async throws -> APIPost {
        lastRepostClientMutationId = clientMutationId
        repostClientMutationIds.append(clientMutationId ?? "<aucun>")
        return try await repost(postId: postId, targetType: targetType, content: content,
                                isQuote: isQuote, visibility: visibility)
    }

    func share(postId: String) async throws {
        shareCallCount += 1
        lastSharePostId = postId
        try shareResult.get()
    }

    func share(postId: String, platform: String?, generateLink: Bool) async throws -> PostShareResult {
        shareCallCount += 1
        lastSharePostId = postId
        lastSharePlatform = platform
        lastShareGenerateLink = generateLink
        try shareResult.get()
        return PostShareResult(
            shared: true,
            shareCount: 1,
            shortUrl: generateLink ? "https://meeshy.me/l/mock123" : nil,
            token: generateLink ? "mock123" : nil
        )
    }

    func createStory(content: String?, storyEffects: StoryEffects?, visibility: String,
                     visibilityUserIds: [String]?, originalLanguage: String?, mediaIds: [String]?,
                     repostOfId: String?) async throws -> APIPost {
        createStoryCallCount += 1
        lastCreateStoryContent = content
        lastCreateStoryRepostOfId = repostOfId
        lastCreateStoryOriginalLanguage = originalLanguage
        lastCreateStoryEffects = storyEffects
        while createStoryHangs {
            try Task.checkCancellation()
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        if !createStoryResultsQueue.isEmpty {
            return try createStoryResultsQueue.removeFirst().get()
        }
        return try createStoryResult.get()
    }

    /// Surcharge PORTEUSE des modes déclarés. Sans elle, le défaut du protocole
    /// retomberait sur la signature sans `mentions` et le double ne verrait
    /// jamais ce que la publication déclare.
    func createStory(content: String?, storyEffects: StoryEffects?, visibility: String,
                     visibilityUserIds: [String]?, originalLanguage: String?, mediaIds: [String]?,
                     repostOfId: String?, mentions: [PostMentionInput]?) async throws -> APIPost {
        lastCreateStoryMentions = mentions
        return try await createStory(content: content, storyEffects: storyEffects, visibility: visibility,
                                     visibilityUserIds: visibilityUserIds, originalLanguage: originalLanguage,
                                     mediaIds: mediaIds, repostOfId: repostOfId)
    }

    /// Surcharge PORTEUSE du format (V3-3). Sans elle, le défaut du protocole
    /// retomberait sur `createStory` et le double ne verrait jamais sous quel
    /// type la publication est réellement partie — la chaîne aurait l'air
    /// recousue.
    func createCanvasPost(type: PostType, content: String?, storyEffects: StoryEffects?,
                          visibility: String, visibilityUserIds: [String]?, originalLanguage: String?,
                          mediaIds: [String]?, repostOfId: String?, mentions: [PostMentionInput]?,
                          allowSoundExtraction: Bool?, mediaAlt: [String: String]?,
                          mediaCaption: [String: String]?) async throws -> APIPost {
        lastCreateCanvasPostType = type
        lastCreateCanvasMediaCaption = mediaCaption
        return try await createStory(content: content, storyEffects: storyEffects, visibility: visibility,
                                     visibilityUserIds: visibilityUserIds, originalLanguage: originalLanguage,
                                     mediaIds: mediaIds, repostOfId: repostOfId, mentions: mentions)
    }

    /// #10321 — la clé d'idempotence de chaque publication par canevas, dans l'ordre.
    var createCanvasClientMutationIds: [String?] = []

    func createCanvasPost(type: PostType, content: String?, storyEffects: StoryEffects?,
                          visibility: String, visibilityUserIds: [String]?, originalLanguage: String?,
                          mediaIds: [String]?, repostOfId: String?, mentions: [PostMentionInput]?,
                          allowSoundExtraction: Bool?, mediaAlt: [String: String]?,
                          mediaCaption: [String: String]?, alsoAsReel: Bool?,
                          clientMutationId: String?) async throws -> APIPost {
        createCanvasClientMutationIds.append(clientMutationId)
        return try await createCanvasPost(type: type, content: content, storyEffects: storyEffects,
                                          visibility: visibility, visibilityUserIds: visibilityUserIds,
                                          originalLanguage: originalLanguage, mediaIds: mediaIds,
                                          repostOfId: repostOfId, mentions: mentions,
                                          allowSoundExtraction: allowSoundExtraction, mediaAlt: mediaAlt,
                                          mediaCaption: mediaCaption)
    }

    func createCanvasPost(type: PostType, content: String?, storyEffects: StoryEffects?,
                          visibility: String, visibilityUserIds: [String]?, originalLanguage: String?,
                          mediaIds: [String]?, repostOfId: String?, mentions: [PostMentionInput]?,
                          allowSoundExtraction: Bool?, mediaAlt: [String: String]?,
                          mediaCaption: [String: String]?, alsoAsReel: Bool?,
                          clientMutationId: String?, originPosition: PostOriginPosition?) async throws -> APIPost {
        lastCreateCanvasOriginPosition = originPosition
        return try await createCanvasPost(type: type, content: content, storyEffects: storyEffects,
                                          visibility: visibility, visibilityUserIds: visibilityUserIds,
                                          originalLanguage: originalLanguage, mediaIds: mediaIds,
                                          repostOfId: repostOfId, mentions: mentions,
                                          allowSoundExtraction: allowSoundExtraction, mediaAlt: mediaAlt,
                                          mediaCaption: mediaCaption, alsoAsReel: alsoAsReel,
                                          clientMutationId: clientMutationId)
    }

    func createWithType(_ type: PostType, content: String, visibility: String,
                        moodEmoji: String?, storyEffects: StoryEffects?) async throws -> APIPost {
        createWithTypeCallCount += 1
        lastCreateWithTypeType = type
        return try createWithTypeResult.get()
    }

    func setCommentsDisabled(postId: String, disabled: Bool) async throws -> Bool {
        setCommentsDisabledCalls.append((postId, disabled))
        return try setCommentsDisabledResult?.get() ?? disabled
    }

    /// #22821 — la permission de garder le rendu, à l'édition et à la création.
    var setAllowKeepingCalls: [(postId: String, allowed: Bool)] = []
    var setAllowKeepingResult: Result<Bool, Error>?
    /// Ce que la réponse attend avant d'arriver : un témoin y retient la première pour la rendre en dernier.
    var beforeSetAllowKeepingAnswers: (@Sendable (Bool) async -> Void)?
    var createCanvasAllowKeeping: [Bool?] = []

    func setAllowKeeping(postId: String, allowed: Bool) async throws -> Bool {
        setAllowKeepingCalls.append((postId, allowed))
        await beforeSetAllowKeepingAnswers?(allowed)
        return try setAllowKeepingResult?.get() ?? allowed
    }

    func createCanvasPost(type: PostType, content: String?, storyEffects: StoryEffects?,
                          visibility: String, visibilityUserIds: [String]?, originalLanguage: String?,
                          mediaIds: [String]?, repostOfId: String?, mentions: [PostMentionInput]?,
                          allowSoundExtraction: Bool?, mediaAlt: [String: String]?,
                          mediaCaption: [String: String]?, alsoAsReel: Bool?,
                          clientMutationId: String?, originPosition: PostOriginPosition?,
                          allowKeeping: Bool?) async throws -> APIPost {
        createCanvasAllowKeeping.append(allowKeeping)
        return try await createCanvasPost(type: type, content: content, storyEffects: storyEffects,
                                          visibility: visibility, visibilityUserIds: visibilityUserIds,
                                          originalLanguage: originalLanguage, mediaIds: mediaIds,
                                          repostOfId: repostOfId, mentions: mentions,
                                          allowSoundExtraction: allowSoundExtraction, mediaAlt: mediaAlt,
                                          mediaCaption: mediaCaption, alsoAsReel: alsoAsReel,
                                          clientMutationId: clientMutationId, originPosition: originPosition)
    }

    func pinPost(postId: String) async throws {}

    func unpinPost(postId: String) async throws {}

    func update(postId: String, content: String?, visibility: String?, visibilityUserIds: [String]?, moodEmoji: String?, originalLanguage: String?, type: String?, removeMediaIds: [String]?, storyEffects: StoryEffects?, mediaIds: [String]?, location: PostLocationUpdate?) async throws -> APIPost {
        updateCallCount += 1
        lastUpdatePostId = postId
        lastUpdateContent = content
        lastUpdateVisibility = visibility
        lastUpdateVisibilityUserIds = visibilityUserIds
        lastUpdateOriginalLanguage = originalLanguage
        lastUpdateType = type
        lastUpdateRemoveMediaIds = removeMediaIds
        lastUpdateStoryEffects = storyEffects
        lastUpdateMediaIds = mediaIds
        lastUpdateLocation = location
        return try createResult.get()
    }

    /// Surcharge COMPLÈTE : sans elle, le défaut du protocole rabat l'appel sur
    /// la signature sans mentions et le tri-état devient inobservable — un test
    /// vert prouverait l'inverse de ce qu'il croit.
    func update(postId: String, content: String?, visibility: String?, visibilityUserIds: [String]?, moodEmoji: String?, originalLanguage: String?, type: String?, removeMediaIds: [String]?, storyEffects: StoryEffects?, mediaIds: [String]?, location: PostLocationUpdate?, mentions: [PostMentionInput]?) async throws -> APIPost {
        lastUpdateMentions = mentions
        return try await update(postId: postId, content: content, visibility: visibility,
                                visibilityUserIds: visibilityUserIds, moodEmoji: moodEmoji,
                                originalLanguage: originalLanguage, type: type,
                                removeMediaIds: removeMediaIds, storyEffects: storyEffects,
                                mediaIds: mediaIds, location: location)
    }

    func getPostViews(
        postId: String, limit: Int, offset: Int
    ) async throws -> OffsetPaginatedAPIResponse<[APIPostViewer]> {
        getPostViewsCallCount += 1
        // La forme que la ROUTE sert : la liste dans `data`, la pagination en
        // sœur (`routes/posts/interactions.ts`). Le double décodait l'ancienne
        // forme, que rien n'a jamais servie.
        return JSONStub.decode("""
        {"success":true,"data":[],"pagination":{"total":0,"offset":\(offset),"limit":\(limit),"hasMore":false}}
        """)
    }

    var updateCommentResult: Result<APIPostComment, Error> = .failure(NSError(domain: "MockPostService", code: 0))
    var updateCommentCallCount = 0
    var lastUpdateCommentId: String?
    var lastUpdateCommentContent: String?
    var lastUpdateCommentEffectFlags: Int?
    var lastUpdateCommentOriginalLanguage: String?

    func updateComment(postId: String, commentId: String, content: String?, effectFlags: Int?, originalLanguage: String?) async throws -> APIPostComment {
        updateCommentCallCount += 1
        lastUpdateCommentId = commentId
        lastUpdateCommentContent = content
        lastUpdateCommentEffectFlags = effectFlags
        lastUpdateCommentOriginalLanguage = originalLanguage
        return try updateCommentResult.get()
    }

    func getUserPosts(userId: String, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        getUserPostsCallCount += 1
        lastGetUserPostsCursor = cursor
        if !getUserPostsResultsQueue.isEmpty {
            return try getUserPostsResultsQueue.removeFirst().get()
        }
        return try getFeedResult.get()
    }

    func getCommentReplies(postId: String, commentId: String, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPostComment]> {
        getCommentRepliesCallCount += 1
        lastGetCommentRepliesPostId = postId
        lastGetCommentRepliesCommentId = commentId
        lastGetCommentRepliesCursor = cursor
        if !getCommentRepliesResultsQueue.isEmpty {
            return try getCommentRepliesResultsQueue.removeFirst().get()
        }
        return try getCommentRepliesResult.get()
    }

    func getCommunityPosts(communityId: String, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        getCommunityPostsCallCount += 1
        lastGetCommunityPostsCommunityId = communityId
        lastGetCommunityPostsCursor = cursor
        if !getCommunityPostsResultsQueue.isEmpty {
            return try getCommunityPostsResultsQueue.removeFirst().get()
        }
        return try getFeedResult.get()
    }

    func getBookmarks(cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPost]> {
        getBookmarksCallCount += 1
        lastGetBookmarksCursor = cursor
        return try getBookmarksResult.get()
    }

    /// Joué PENDANT l'appel : ce qui arrive à l'écran le temps de la réponse.
    var onRemoveBookmark: (@MainActor (String) async -> Void)?

    func removeBookmark(postId: String) async throws {
        removeBookmarkCallCount += 1
        lastRemoveBookmarkPostId = postId
        let result = removeBookmarkResult
        if let onRemoveBookmark { await onRemoveBookmark(postId) }
        try result.get()
    }

    func getPost(postId: String) async throws -> APIPost {
        getPostCallCount += 1
        lastGetPostId = postId
        if let readDelay { try await Task.sleep(for: readDelay) }
        return try getPostResult.get()
    }

    func getComments(postId: String, cursor: String?, limit: Int) async throws -> PaginatedAPIResponse<[APIPostComment]> {
        getCommentsCallCount += 1
        lastGetCommentsPostId = postId
        lastGetCommentsCursor = cursor
        lastGetCommentsLimit = limit
        await duringGetComments?()
        if let readDelay { try await Task.sleep(for: readDelay) }
        if !getCommentsResultsQueue.isEmpty {
            return try getCommentsResultsQueue.removeFirst().get()
        }
        return try getCommentsResult.get()
    }

    func getComments(postId: String, cursor: String?, limit: Int, replies: Int) async throws -> PaginatedAPIResponse<[APIPostComment]> {
        lastGetCommentsReplies = replies
        return try await getComments(postId: postId, cursor: cursor, limit: limit)
    }

    func recordSocialEventsV2(body: Data, credential: SocialEventsCredential) async throws -> SocialEventsV2Receipt {
        recordedSocialEventsV2Bodies.append((try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:])
        return try recordSocialEventsV2Result.get()
    }

    func recordSocialEvents(_ events: [StampedSocialEvent], credential: SocialEventsCredential) async throws -> SocialEventsReceipt {
        recordSocialEventsCallCount += 1
        recordedSocialEventBatches.append(events.map(\.event))
        recordedStampedSocialEventBatches.append(events)
        recordedSocialEventsCredentials.append(credential)
        await duringRecordSocialEvents?()
        if !recordSocialEventsResultsQueue.isEmpty {
            return try recordSocialEventsResultsQueue.removeFirst().get()
        }
        return try recordSocialEventsResult.get()
    }

    // MARK: - Reset

    func reset() {
        getFeedResult = .success(emptyPaginatedPosts)
        getFeedCallCount = 0
        lastGetFeedCursor = nil
        lastGetFeedLimit = nil
        getPostsByHashtagResult = .success(emptyPaginatedPosts)
        getPostsByHashtagCallCount = 0
        getTrendingHashtagsResult = .success([])
        getTrendingHashtagsCallCount = 0

        getReelsResult = nil
        getReelsCallCount = 0
        lastGetReelsSeedId = nil
        lastGetReelsCursor = nil
        lastGetReelsLimit = nil

        createResult = .success(stubPost)
        createCallCount = 0
        lastCreateContent = nil
        lastCreateType = nil
        lastCreateRepostOfId = nil

        deleteResult = .success(())
        deleteCallCount = 0
        lastDeletePostId = nil
        lastDeleteReason = nil

        makePrivateResult = .success(())
        makePrivateCallCount = 0
        lastMakePrivatePostId = nil
        lastMakePrivateAuthorId = nil
        lastMakePrivateReason = nil

        likeResult = .success(())
        likeCallCount = 0
        lastLikePostId = nil

        unlikeResult = .success(())
        unlikeCallCount = 0
        lastUnlikePostId = nil

        bookmarkResult = .success(())
        bookmarkCallCount = 0
        lastBookmarkPostId = nil

        addCommentResult = .success(stubComment)
        addCommentCallCount = 0
        lastAddCommentPostId = nil
        lastAddCommentContent = nil
        lastAddCommentParentId = nil
        lastAddCommentClientMutationId = nil
        lastAddCommentAttachmentIds = nil

        likeCommentResult = .success(())
        likeCommentCallCount = 0
        lastLikeCommentPostId = nil
        lastLikeCommentCommentId = nil
        unlikeCommentResult = .success(())
        unlikeCommentCallCount = 0
        lastUnlikeCommentPostId = nil
        lastUnlikeCommentCommentId = nil
        deleteCommentResult = .success(())
        deleteCommentCallCount = 0
        lastDeleteCommentPostId = nil
        lastDeleteCommentCommentId = nil
        lastDeleteCommentReason = nil

        repostResult = .success(stubPost)
        repostCallCount = 0
        lastRepostPostId = nil
        lastRepostTargetType = nil
        lastRepostContent = nil
        lastRepostIsQuote = nil
        lastRepostVisibility = nil
        lastRepostClientMutationId = nil
        repostClientMutationIds = []
        repostHoldUntil = nil

        shareResult = .success(())
        shareCallCount = 0
        lastSharePostId = nil
        lastShareGenerateLink = nil
        lastSharePlatform = nil

        createStoryResult = .success(stubPost)
        createStoryResultsQueue = []
        createStoryHangs = false
        createStoryCallCount = 0
        lastCreateCanvasPostType = nil
        lastCreateCanvasMediaCaption = nil
        lastCreateMediaCaption = nil
        lastCreateStoryContent = nil
        lastCreateStoryRepostOfId = nil
        lastCreateStoryOriginalLanguage = nil
        lastCreateStoryEffects = nil
        lastCreateStoryMentions = nil

        createWithTypeResult = .success(stubPost)
        createWithTypeCallCount = 0
        lastCreateWithTypeType = nil

        updateCallCount = 0
        lastUpdatePostId = nil
        lastUpdateContent = nil
        lastUpdateOriginalLanguage = nil
        lastUpdateType = nil
        lastUpdateStoryEffects = nil
        lastUpdateMediaIds = nil
        lastUpdateLocation = nil
        getPostViewsCallCount = 0
        getUserPostsCallCount = 0
        lastGetUserPostsCursor = nil
        getUserPostsResultsQueue = []
        getCommentRepliesCallCount = 0
        lastGetCommentRepliesPostId = nil
        lastGetCommentRepliesCommentId = nil
        lastGetCommentRepliesCursor = nil
        getCommentRepliesResult = {
            let empty: PaginatedAPIResponse<[APIPostComment]> = JSONStub.decode("""
            {"success":true,"data":[],"pagination":null,"error":null}
            """)
            return .success(empty)
        }()
        getCommentRepliesResultsQueue = []
        getCommunityPostsCallCount = 0

        getBookmarksResult = .success(emptyPaginatedPosts)
        getBookmarksCallCount = 0
        lastGetBookmarksCursor = nil

        removeBookmarkResult = .success(())
        removeBookmarkCallCount = 0
        lastRemoveBookmarkPostId = nil

        getPostResult = .success(stubPost)
        getPostCallCount = 0
        lastGetPostId = nil

        getCommentsCallCount = 0
        lastGetCommentsPostId = nil
        lastGetCommentsCursor = nil
        lastGetCommentsLimit = nil
        lastGetCommentsReplies = nil

        recordSocialEventsCallCount = 0
        recordedSocialEventBatches = []
        recordedStampedSocialEventBatches = []
        recordedSocialEventsCredentials = []
        recordSocialEventsResult = .success(SocialEventsReceipt(recorded: 0, rejected: 0))
        recordSocialEventsResultsQueue = []
        recordedSocialEventsV2Bodies = []
        recordSocialEventsV2Result = .success(SocialEventsV2Receipt(recorded: 0, rejected: 0))
    }
}

/// Une surface qui dépose dans la file d'audience, vue du service : un dépôt,
/// un lot. Le regroupement lui-même est prouvé par `AudienceEventsQueueTests`.
extension MockPostService: AudienceEventsRecording {
    @MainActor func record(_ events: [SocialEvent]) {
        let now = Date()
        recordSocialEventsCallCount += 1
        recordedSocialEventBatches.append(events)
        recordedStampedSocialEventBatches.append(events.map { StampedSocialEvent.stamping($0, at: now) })
        recordedSocialEventsCredentials.append(.account)
    }

    @MainActor func carry(_ companion: any AudienceLotCompanion) {
        audienceCompanions.append { [weak companion] in companion }
    }

    @MainActor func flushNow() async {
        for companion in audienceCompanions.compactMap({ $0() }) {
            let cargo = companion.board(atMost: AudienceEventsQueue.lotCap)
            guard !cargo.events.isEmpty else { continue }
            do {
                _ = try await recordSocialEvents(cargo.events, credential: .account)
                cargo.settle()
            } catch {
                cargo.takeBack()
            }
        }
    }
}

/// Une file d'impressions SEULE, vue du service : sa file d'audience n'emporte
/// qu'elle, sans mesure durable ni état du réseau réel. Le partage du lot avec
/// les vues et les durées est prouvé par `AudienceEventsQueueTests`.
extension ImpressionBatcher {
    convenience init(
        source: String,
        surface: ReachSurface? = nil,
        postService: MockPostService,
        flushDelay: TimeInterval,
        defaults: UserDefaults,
        accountId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id },
        clock: @escaping @MainActor () -> Date = { Date() },
        listings: ListingContextProviding = ListingContextLedger.shared,
        viewability: ListingViewabilityTracking? = nil
    ) {
        self.init(
            source: source,
            surface: surface,
            audience: AudienceEventsQueue(
                postService: postService,
                outbox: EngagementOutbox(dbPath: ":memory:"),
                accountId: accountId,
                isOnline: { true },
                retryLater: {}
            ),
            window: .seconds(flushDelay),
            defaults: defaults,
            accountId: accountId,
            clock: clock,
            listings: listings,
            viewability: viewability
        )
    }
}
