import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - StoryExportDressing
//
// **L'HABILLAGE d'une vidéo qui sort de Meeshy se décide ICI, et nulle part
// ailleurs** (#10536, lorsqu'on
// sauvegarde une story, la pose du prélude et de l'interlude, l'export utilisé
// est celui des réels et postes, préserver les deux types d'export »).
//
// Trois habillages coexistent :
//   - STORY : interlude d'identité + signature sonore en tête, la story, la
//     carte de fin de son auteur ;
//   - ŒUVRE SIGNÉE (réel, post, scène de post) : pas d'interlude, mais la
//     carte de fin de son AUTEUR — avatar, pseudo, signature sonore. Décision
//     porteur (#22721) : « le générique de clôture sur tous ».
//     Elle remplace l'« œuvre seule » de #7052 et #9681, sans carte ni jingle ;
//   - TÊTE DE CARTE (Imager, #16393) : l'œuvre seule, parce que la carte qui
//     l'enchâsse la signe déjà — une carte de fin DANS une carte serait un
//     générique au milieu d'une image.
//
// Avant, chaque appelant choisissait son `intro:` et son `appendsBrandOutro:`.
// La feuille de partage du système passait `intro: nil` sur une story, et la
// feuille d'export comparait un NOM d'affichage au pseudo du lecteur : une
// story sortait habillée comme un réel. Un appelant dit désormais CE QU'IL
// SORT ; l'interlude, la carte et le pseudo du filigrane en découlent.

/// L'auteur d'une story qu'un lecteur emporte, tel que le site d'appel le
/// connaît. `name` reçoit `StoryGroup.username`, qui porte en réalité
/// `APIAuthor.name` (nom d'affichage, sinon pseudo) : le vrai pseudo vient du
/// profil (`StoryExportAuthorIdentity`). `avatarRing` est le contour servi
/// avec le groupe (`StoryGroup.authorRing`) — le repli du contour du profil,
/// comme sur la carte d'identité de la visionneuse.
nonisolated struct StoryExportAuthor: Equatable, Sendable {
    let userId: String?
    let name: String
    var avatarURL: String? = nil
    var avatarRing: ServedProfileDecorItem? = nil
    /// La présence de l'auteur que le serveur a SERVIE (#13997), jamais une présence que le
    /// client aurait décidée : `nil` quand rien n'a été servi (pas ami, ou groupe sans charge).
    var presence: PresenceState? = nil

    init(userId: String?, name: String, avatarURL: String? = nil, avatarRing: ServedProfileDecorItem? = nil,
         presence: PresenceState? = nil) {
        self.userId = userId
        self.name = name
        self.avatarURL = avatarURL
        self.avatarRing = avatarRing
        self.presence = presence
    }

    init(group: StoryGroup) {
        self.init(userId: group.id, name: group.username, avatarURL: group.avatarURL, avatarRing: group.authorRing,
                  presence: group.authorPresence?.state)
    }

    /// L'auteur d'un groupe avec la présence la plus fraîche que l'app détient déjà : la carte
    /// vivante du `PresenceManager` d'abord, la charge servie avec le groupe sinon — la même
    /// résolution que la carte d'identité de la visionneuse. Aucun appel réseau.
    @MainActor
    static func served(from group: StoryGroup) -> StoryExportAuthor {
        var author = StoryExportAuthor(group: group)
        author.presence = PresenceManager.shared
            .servedPresence(for: group.id, fallback: group.authorPresence)?.state
        return author
    }
}

// MARK: - RelationLevelProviding

/// **Le niveau EFFECTIF du lien entre le lecteur et l'auteur, tel que le serveur le SERT**
/// (#13997) — la source du logo de cercle de l'intro. `nil` ⇒ rien n'est servi, donc aucun logo.
///
/// Le point d'accès serveur est `GET /relations/:userId` (#13998) ; `RelationLevelProvider`
/// l'interroge. Le rendu et le câblage ne dépendent que de ce protocole.
nonisolated protocol RelationLevelProviding: Sendable {
    /// Le niveau servi (chaîne brute : `"CLOSE"`, `"BLOOD"`…) du lien avec `userId`.
    func servedLevel(withUserId userId: String) async -> String?
}

/// Le corps `data` de `GET /relations/:userId` (`relationLevelResponseSchema`). `PUBLIC` vaut
/// aussi pour un bloqué ou un inconnu : le serveur ne distingue pas, le client non plus.
nonisolated struct ServedRelationLevel: Decodable, Sendable, Equatable {
    let userId: String
    let effectiveLevel: String
}

/// L'implémentation réelle : une lecture du niveau EFFECTIF servi, par l'`APIClient`. Toute
/// erreur (réseau, 400, 401, 429, 500) rend `nil` — l'intro part alors sans logo, jamais avec
/// un niveau deviné. Le budget de temps reste celui de l'appelant
/// (`StoryExportAuthorIdentity.levelTimeout`).
nonisolated final class RelationLevelProvider: RelationLevelProviding {
    static let shared = RelationLevelProvider()

    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    func servedLevel(withUserId userId: String) async -> String? {
        do {
            let response: APIResponse<ServedRelationLevel> = try await api.request(
                RelationsEndpoint.byUserId(userId: userId),
                method: "GET",
                body: nil,
                queryItems: nil
            )
            guard response.success else { return nil }
            return response.data.effectiveLevel
        } catch {
            return nil
        }
    }
}

/// Celui qui regarde, tel que la décision en a besoin.
nonisolated struct StoryExportViewer: Equatable, Sendable {
    let userId: String?
    let username: String?

    @MainActor
    static var current: StoryExportViewer {
        let user = AuthManager.shared.currentUser
        return StoryExportViewer(userId: user?.id, username: user?.username)
    }
}

/// QUI l'interlude d'une story présente. Jamais le lecteur devant la story
/// d'un autre (#9953) : il ne la signe pas de son visage — c'est l'AUTEUR
/// qu'on peint alors.
nonisolated enum StoryExportIdentity: Equatable, Sendable {
    /// L'utilisateur connecté est l'auteur ; `handle` signe le filigrane.
    case viewer(handle: String?)
    case author(StoryExportAuthor)
}

nonisolated enum StoryExportDressing: Equatable, Sendable {
    /// Interlude d'identité, la story, carte de fin.
    case story(identity: StoryExportIdentity)
    /// L'œuvre, puis la carte de fin de son auteur (#22721). `nil` : auteur
    /// inconnu, la carte de fin reste due et ne peint que le logo.
    case signedWork(identity: StoryExportIdentity?)
    /// L'œuvre seule, tête d'une carte Imager qui la signe déjà ; `author`
    /// signe le filigrane.
    case cardLead(author: String?)

    var appendsBrandOutro: Bool {
        switch self {
        case .story, .signedWork: return true
        case .cardLead: return false
        }
    }

    /// L'habillage d'une STORY. Sans auteur connu (« Mes stories », rail de
    /// l'auteur), l'utilisateur connecté est l'auteur. L'identifiant tranche
    /// quand les deux côtés en ont un ; le pseudo ne sert que de repli, parce
    /// que `author.name` est le plus souvent un nom d'affichage.
    static func forStory(of author: StoryExportAuthor?, viewer: StoryExportViewer) -> StoryExportDressing {
        .story(identity: identity(of: author, viewer: viewer))
    }

    /// L'habillage d'un RÉEL, d'un POST ou d'une scène de post (#22721) : la
    /// carte de fin peint son auteur — l'utilisateur connecté quand c'est son
    /// œuvre. Sans auteur connu, la carte logo seule.
    static func forWork(of author: StoryExportAuthor?, viewer: StoryExportViewer) -> StoryExportDressing {
        .signedWork(identity: author.map { identity(of: $0, viewer: viewer) })
    }

    private static func identity(of author: StoryExportAuthor?, viewer: StoryExportViewer) -> StoryExportIdentity {
        guard let author, !isViewer(author, viewer) else { return .viewer(handle: viewer.username) }
        return .author(author)
    }

    private static func isViewer(_ author: StoryExportAuthor, _ viewer: StoryExportViewer) -> Bool {
        if let authorId = author.userId, let viewerId = viewer.userId { return authorId == viewerId }
        guard let handle = viewer.username else { return false }
        return author.name.caseInsensitiveCompare(handle) == .orderedSame
    }
}

/// Ce que le moteur reçoit, une fois l'habillage résolu.
struct StoryExportDressingPlan: Sendable {
    /// L'identité de l'interlude d'ENTRÉE — `nil` : aucun interlude.
    let intro: StoryExportIntroContent?
    /// L'identité peinte sur la carte de FIN — `nil` : la carte logo seule.
    let outro: StoryExportIntroContent?
    let appendsBrandOutro: Bool
    let watermarkHandle: String?
}

/// Résout un habillage en ce que le moteur attend. La résolution d'identité est
/// BORNÉE (`BoundedAsyncResolution`) : ni l'anneau ni la feuille de partage
/// n'attendent un avatar qui ne revient pas.
@MainActor
struct StoryExportDressingResolver: Sendable {
    typealias ViewerIntro = @MainActor @Sendable () async -> StoryExportIntroContent?
    typealias AuthorIntro = @MainActor @Sendable (StoryExportAuthor) async -> StoryExportIntroContent?

    let viewerIntro: ViewerIntro
    let authorIntro: AuthorIntro
    let timeout: Duration

    init(viewerIntro: ViewerIntro? = nil,
         authorIntro: AuthorIntro? = nil,
         timeout: Duration = BoundedAsyncResolution.defaultTimeout,
         relationLevels: RelationLevelProviding = RelationLevelProvider.shared) {
        self.viewerIntro = viewerIntro ?? StoryExportIntroFactory.currentUser
        let levelledAuthorIntro: AuthorIntro = { @MainActor @Sendable author in
            await StoryExportAuthorIdentity.resolve(author, levels: relationLevels)
        }
        self.authorIntro = authorIntro ?? levelledAuthorIntro
        self.timeout = timeout
    }

    func plan(for dressing: StoryExportDressing) async -> StoryExportDressingPlan {
        switch dressing {
        case .cardLead(let author):
            // Aucun habillage n'est dû : rien à résoudre, et surtout pas la
            // borne de temps avant un bake qu'on sait déjà nu.
            return StoryExportDressingPlan(intro: nil, outro: nil, appendsBrandOutro: false, watermarkHandle: author)
        case .story(let identity):
            let signed = await resolve(identity)
            return StoryExportDressingPlan(intro: signed.content, outro: signed.content,
                                           appendsBrandOutro: true, watermarkHandle: signed.handle)
        case .signedWork(nil):
            return StoryExportDressingPlan(intro: nil, outro: nil, appendsBrandOutro: true, watermarkHandle: nil)
        case .signedWork(let identity?):
            let signed = await resolve(identity)
            return StoryExportDressingPlan(intro: nil, outro: signed.content,
                                           appendsBrandOutro: true, watermarkHandle: signed.handle)
        }
    }

    private func resolve(_ identity: StoryExportIdentity) async
        -> (content: StoryExportIntroContent?, handle: String?) {
        switch identity {
        case .viewer(let handle):
            return (await BoundedAsyncResolution.resolve(viewerIntro, timeout: timeout), handle)
        case .author(let author):
            let authorIntro = self.authorIntro
            let resolved = await BoundedAsyncResolution.resolve(
                { @MainActor @Sendable in await authorIntro(author) }, timeout: timeout)
            // Passé la borne, l'identité reste due : nom, pseudo, teinte de repli.
            let content = resolved ?? StoryExportAuthorIdentity.unresolved(author)
            return (content, content.username)
        }
    }
}

// MARK: - StoryExportAuthorIdentity

/// L'identité de l'AUTEUR d'une story, pour l'interlude d'un export que lance
/// un lecteur. Orchestration app-side : le profil vient du cache nommé
/// `CacheCoordinator.profiles` — celui que l'interstitiel de la visionneuse
/// remplit (`StoryViewModel.resolveGroupIntro`) —, du réseau s'il est vide ;
/// la peinture reste au SDK (`StoryExportIntroFactory.content(for:)`).
enum StoryExportAuthorIdentity {

    /// Borne propre au niveau de lien : une lecture de ce qui est déjà servi, jamais de quoi
    /// retarder l'avatar ni la bannière — passé ce délai, l'intro part sans logo.
    static let levelTimeout: Duration = .seconds(1)

    @MainActor
    static func resolve(_ author: StoryExportAuthor,
                        levels: RelationLevelProviding = RelationLevelProvider.shared) async -> StoryExportIntroContent? {
        async let level = servedLevel(of: author, levels: levels)
        let profile = await profile(of: author)
        return await StoryExportIntroFactory.content(
            for: source(for: author, profile: profile, servedLevel: await level))
    }

    /// Le niveau servi du lien avec l'auteur, BORNÉ comme le reste du préambule. Sans identifiant
    /// d'auteur, le fournisseur n'est même pas interrogé.
    @MainActor
    static func servedLevel(of author: StoryExportAuthor,
                            levels: RelationLevelProviding,
                            timeout: Duration = levelTimeout) async -> String? {
        guard let userId = author.userId else { return nil }
        return await BoundedAsyncResolution.resolve(
            { @MainActor @Sendable in await levels.servedLevel(withUserId: userId) },
            timeout: timeout)
    }

    /// Passé la borne de l'identité, l'intro sobre garde la présence déjà servie ; le niveau,
    /// lui, n'a pas été attendu : pas de logo.
    @MainActor
    static func unresolved(_ author: StoryExportAuthor) -> StoryExportIntroContent {
        StoryExportIntroFactory.unresolvedContent(for: source(for: author, profile: nil))
    }

    /// Profil → identité à peindre. Sans profil, le nom que le site d'appel
    /// tenait sert de nom ET de pseudo. Le contour suit la règle de la carte
    /// d'identité de la visionneuse (`StoryViewModel` : celui du profil, sinon
    /// celui servi avec le groupe).
    ///
    /// La présence est celle que le serveur a SERVIE pour l'auteur, projetée telle quelle
    /// (`.offline` ne peint rien) ; `servedLevel` est le niveau de lien servi, ou `nil`.
    nonisolated static func source(for author: StoryExportAuthor,
                                   profile: MeeshyUser?,
                                   servedLevel: String? = nil) -> StoryExportIntroSource {
        let presence = author.presence.flatMap(StoryExportPresence.init)
        guard let profile else {
            return StoryExportIntroSource(userId: author.userId, displayName: author.name,
                                          username: author.name, avatarURL: author.avatarURL,
                                          avatarRing: author.avatarRing,
                                          presence: presence, servedRelationLevel: servedLevel)
        }
        return StoryExportIntroSource(
            userId: author.userId ?? profile.id,
            displayName: StoryExportIntroFactory.resolveDisplayName(displayName: profile.displayName,
                                                                    firstName: profile.firstName,
                                                                    lastName: profile.lastName,
                                                                    username: profile.username),
            username: profile.username,
            avatarURL: profile.avatar ?? author.avatarURL,
            bannerURL: profile.banner,
            backgroundThumbHash: profile.bannerThumbHash ?? profile.avatarThumbHash,
            avatarRing: profile.profileDecor?.avatarRing ?? author.avatarRing,
            presence: presence,
            servedRelationLevel: servedLevel)
    }

    @MainActor
    private static func profile(of author: StoryExportAuthor) async -> MeeshyUser? {
        guard let userId = author.userId else { return nil }
        switch await CacheCoordinator.shared.profiles.load(for: userId) {
        case .fresh(let users, _), .stale(let users, _):
            if let user = users.first { return user }
        case .expired, .empty:
            break
        }
        guard let fetched = try? await UserService.shared.getProfile(idOrUsername: userId) else { return nil }
        await bestEffort("storyExportDressing.profiles.save", category: .cache) { try await CacheCoordinator.shared.profiles.save([fetched], for: userId) }
        return fetched
    }
}
