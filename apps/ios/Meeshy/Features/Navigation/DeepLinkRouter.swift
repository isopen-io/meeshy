import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Deep Link Destination (used by RootView openURL handler)

enum DeepLinkDestination: Equatable {
    case ownProfile
    /// `?face=actions` ouvre la fiche sur une autre face que la Vitrine (le raccourci Talkie, #19732).
    case userProfile(username: String, face: RelationFace = .vitrine)
    /// `draftText` porte le brouillon des surfaces widget / App Shortcut
    /// (`meeshy://quickreply/{id}?text=…`, `meeshy://send?contactId=…&message=…`).
    /// Le consommateur (`Router.handleConversationDeepLink`) le DÉPOSE dans
    /// `DraftStore` avant navigation — il n'est jamais envoyé sans confirmation.
    /// `nil` pour toutes les autres formes de lien conversation.
    case conversation(id: String, draftText: String?)
    /// Invitation / share link (`/join/<id>` or `/l/<id>`). The recipient
    /// resolves it server-side: anonymous → guest session, authenticated →
    /// idempotent `joinAuthenticated`. Kept distinct from `.conversation`
    /// because the identifier is a share-link token, not a conversationId.
    case joinLink(identifier: String)
    /// Tracked share link (`/l/<token>`). Resolved ASYNC via
    /// `GET /tracking-links/:token/resolve` → routed by `targetType`; a click is
    /// recorded so in-app opens are counted. Distinct from `.joinLink` so a reel
    /// share no longer hits the conversation-join flow (404).
    case trackedLink(token: String)
    /// Direct chat share link (`/chat/<id>`). Same resolution path as
    /// `.joinLink` — the gateway accepts either shape.
    case chatLink(identifier: String)
    case magicLink(token: String)
    /// `/auth/verify-email?token=…&email=…` — le lien de l'e-mail « code +
    /// lien » : il vérifie l'adresse et ouvre la session.
    case emailVerificationLink(token: String, email: String)
    /// `/reset-password?via=email#token=…` — le lien de « Mot de passe
    /// oublié ». Pas un lieu de l'app : il présente « Nouveau mot de
    /// passe », connecté ou non, et rien n'attend la connexion.
    case passwordResetLink(token: String)
    case share(text: String?, url: String?)
    case userLinks
    case postDetail(postId: String)
    case storyDetail(postId: String)
    /// Un réel NOMMÉ (`/reel/<id>`, `/reels?seed=<id>`, `meeshy://reel/<id>`) :
    /// il s'ouvre dans le lecteur de réels, comme depuis le fil.
    case reel(postId: String)
    /// Une humeur (`/mood/<id>`, #20211) : elle s'ouvre en plein écran, comme
    /// depuis sa notification.
    case mood(postId: String)
    /// Une communauté (`/communities/<id>`, `meeshy://community/<id>`).
    /// `viaLink` : l'adresse PARTAGÉE de la communauté (`?via=link`, #20330) —
    /// rejoindre depuis elle compte l'entrée comme venue du lien (#20332).
    case community(id: String, viaLink: Bool = false)
    /// `meeshy://conversations/recent` — widget et App Shortcut.
    case recentConversation
    /// `meeshy://conversations/unread` — widgets « Non lus ».
    case unreadConversations
    case hashtag(tag: String)
    /// Lien d'invitation — `/signup/affiliate/<code>` (le lien que la
    /// passerelle grave) ou `/signup?ref=<code>` : un CODE à mémoriser jusqu'à
    /// l'inscription, pas un lieu de l'app.
    case referral(code: String)
    case call(conversationId: String, isVideo: Bool)
    /// Une saison ou une semaine de ligue — `/me/progression/saison/{n}`, `/me/progression/ligue/{lundi}`.
    case game(GameLink)
    /// `meeshy://settings/packs?domaine=<domaine>` : la vitrine unique, filtrée.
    /// `pack=<slug>` met CE pack en avant dans la vitrine — même paramètre que le web.
    case packShop(domain: PackDomain?, pack: String? = nil)
    case external(URL)
}

// MARK: - Deep Link (feat: used for pending deep link state)

enum DeepLink: Equatable {
    case joinLink(identifier: String)
    /// `/l/<token>` — resolved async (TrackedLinkService) then re-routed by targetType.
    case trackedLink(token: String)
    case chatLink(identifier: String)
    case magicLink(token: String)
    case emailVerificationLink(token: String, email: String)
    case conversation(id: String)
    case postDetail(postId: String)
    case storyDetail(postId: String)
    /// Un réel nommé — ouvert par `ReelDoor` dans le lecteur de réels.
    case reel(postId: String)
    /// Une humeur — ouverte en plein écran (`MoodSpotlightView`), la page que
    /// sa notification ouvre (#20211).
    case mood(postId: String)
    case community(id: String, viaLink: Bool = false)
    case recentConversation
    case unreadConversations
    case userProfile(username: String, face: RelationFace = .vitrine)
    case ownProfile
    case userLinks
    case hashtag(tag: String)
    /// Une saison ou une semaine de ligue, ouverte par `Router.openGame(at:)`.
    case game(GameLink)
    /// La vitrine unique des packs, filtrée par domaine.
    case packShop(domain: PackDomain?, pack: String? = nil)
    /// `/l/<token>` dont la cible vit sur le web : lien EXTERNAL, ou type de
    /// cible que ce client ne connaît pas encore. Le consommateur l'OUVRE
    /// (Safari) — il ne la rejoint pas.
    case externalLink(url: URL)
    /// `/l/<token>` que le serveur ne sait pas résoudre (404), ou qu'on n'a pas
    /// pu joindre. Le consommateur en fait un message.
    ///
    /// Cette voie remplace un repli vers `.joinLink(identifier: token)` : le
    /// token d'un `/l/` est un `TrackingLink.token` de six caractères, jamais un
    /// `ConversationShareLink.linkId`. Le pousser dans la voie jointure appelait
    /// `GET /anonymous/link/<token>`, qui répond 404 PAR CONSTRUCTION — et
    /// affichait « Lien introuvable » pour chaque lien externe, chaque lien
    /// désactivé, et chaque story de plus de 24 h (son expiration désactive ses
    /// liens de suivi, cf. `deactivatePostTrackingLinks` côté gateway).
    case unresolvedTrackedLink(token: String)
    /// `meeshy://call?contactId=…&type=…` : une DEMANDE d'appel, que la racine
    /// présente en confirmation. Le lien ne compose jamais lui-même.
    case callRequest(conversationId: String, isVideo: Bool)

    /// **Reçu sans compte, ce lien attend-il la connexion ?**
    ///
    /// Un lien de CONTENU survit à la connexion : `pendingDeepLink` n'est pas
    /// consommé tant que la personne n'a pas de session, et la racine le reprend
    /// à son montage. L'écran de connexion le dit. Une invitation et un lien
    /// magique s'ouvrent SANS compte, un lien externe part dans Safari, et un
    /// lien non résolu n'a rien à promettre.
    var opensAfterSignIn: Bool {
        switch self {
        case .joinLink, .chatLink, .magicLink, .emailVerificationLink, .externalLink, .unresolvedTrackedLink, .callRequest:
            return false
        case .trackedLink, .conversation, .postDetail, .storyDetail, .reel, .mood, .community,
             .recentConversation, .unreadConversations, .userProfile, .ownProfile, .userLinks, .hashtag, .game, .packShop:
            return true
        }
    }
}

/// Une destination ET le `/l/<jeton>` qui l'a produite.
struct TrackedLinkOrigin: Equatable {
    let token: String
    let link: DeepLink
}

// MARK: - Deep Link Router (ObservableObject for join/conversation deep links)

@MainActor
final class DeepLinkRouter: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = DeepLinkRouter()

    @Published var pendingDeepLink: DeepLink?

    /// Lien de partage sur lequel la personne a choisi d'entrer SANS COMPTE,
    /// alors qu'un compte est disponible sur l'appareil.
    ///
    /// Ce canal existe parce que les deux moitiés de la décision ne vivent pas
    /// au même endroit : le choix se prend dans `RootView` (qui seule connaît
    /// la liste des conversations, donc l'appartenance), et la session invitée
    /// est portée par `MeeshyApp` (`activeGuestSession`), au-dessus.
    ///
    /// Distinct de `pendingDeepLink` à dessein : celui-ci décrit une DESTINATION
    /// à résoudre, celui-là une IDENTITÉ déjà choisie. Les confondre ferait
    /// reprendre la résolution à zéro et reposerait la question.
    @Published var requestedGuestJoin: String?

    /// « Entrer dans World Wide » choisi sur l'écran de connexion.
    ///
    /// L'entrée SERVIE par `GET /world` voyage avec le choix : la session
    /// invitée (portée par `MeeshyApp`) s'ouvre sur la clé qu'elle nomme, sans
    /// relire le réseau ni écrire d'identifiant en dur.
    @Published var requestedWorldEntry: WorldEntry?

    /// Le `/l/<jeton>` d'où vient la destination en attente. La
    /// résolution remplace le jeton par sa cible typée ; sans cette trace, un
    /// visiteur sans compte ne pourrait plus apprendre QUI lui a partagé le
    /// contenu. Il ne vaut que pour la destination qu'il a produite : un lien
    /// ouvert ensuite, autrement, ne le reprend pas.
    private(set) var trackedLinkOrigin: TrackedLinkOrigin?

    /// Le jeton (`via`) du lien suivi qui a produit `link`, ou `nil` quand
    /// `link` n'en vient pas.
    func via(for link: DeepLink) -> String? {
        guard let origin = trackedLinkOrigin, origin.link == link else { return nil }
        return origin.token
    }

    /// L'écran de compte que la page d'invitation a demandé, SANS compte :
    /// « Se connecter » ou « Créer un compte ». `LoginView` le
    /// consomme — l'inscription s'y ouvre par sa propre feuille.
    @Published var requestedAccountEntry: InviteLandingChoice?

    /// Le lien sur lequel la personne a choisi de se connecter ou de créer un
    /// compte. Il est REJOUÉ une fois le compte présent : la même page
    /// d'invitation revient, cette fois avec « Rejoindre avec mon compte ».
    /// Sans lui, se connecter depuis une invitation la faisait oublier.
    private(set) var shareLinkAwaitingAccount: String?

    func requestAccount(_ entry: InviteLandingChoice, forShareLink identifier: String) {
        shareLinkAwaitingAccount = identifier
        requestedAccountEntry = entry
    }

    /// À l'arrivée du compte : le lien en attente redevient une destination.
    func replayShareLinkAwaitingAccount() {
        guard let identifier = shareLinkAwaitingAccount else { return }
        shareLinkAwaitingAccount = nil
        pendingDeepLink = .chatLink(identifier: identifier)
    }

    /// Brouillons par conversation. Injecté pour que le dépôt du texte d'un
    /// raccourci (widget « Réponse rapide », App Shortcut « Send Message »)
    /// soit observable en test sans toucher aux `UserDefaults` du simulateur.
    private let drafts: DraftStore
    /// Le code d'invitation mémorisé jusqu'à l'inscription.
    private let referrals: PendingReferralStoreProviding
    private let isAuthenticated: @MainActor () -> Bool
    private let hasResolvedSession: @MainActor () -> Bool
    /// La porte qui amène un contenu en détail le MARQUE de son
    /// entrée : lien de suivi, lien `?via=`, lien venu d'ailleurs, ou rien.
    private let entries: DetailOpenSourceProviding
    /// « Nouveau mot de passe », présenté à la racine de l'app.
    private let passwordReset: PasswordResetLinkPresenter

    init(
        drafts: DraftStore = .shared,
        referrals: PendingReferralStoreProviding = PendingReferralStore.shared,
        isAuthenticated: @escaping @MainActor () -> Bool = { AuthManager.shared.isAuthenticated },
        hasResolvedSession: @escaping @MainActor () -> Bool = { AuthManager.shared.hasResolvedStoredSession },
        entries: DetailOpenSourceProviding = DetailOpenSources.shared,
        passwordReset: PasswordResetLinkPresenter = .shared
    ) {
        self.entries = entries
        self.passwordReset = passwordReset
        self.drafts = drafts
        self.referrals = referrals
        self.isAuthenticated = isAuthenticated
        self.hasResolvedSession = hasResolvedSession
    }

    // MARK: - Tracked link (`/l/<token>`) async resolution

    /// Resolves a `/l/<token>` link to its typed destination OFF the navigation
    /// path: records an in-app click (so app opens are counted like web opens),
    /// asks the gateway `/tracking-links/:token/resolve` for the target, then
    /// re-sets `pendingDeepLink` to the real destination. On failure/offline it
    /// falls back to the legacy join flow (token = linkId) so nothing regresses.
    func resolveTrackedLink(_ token: String, resolver: TrackedLinkResolving = TrackedLinkService.shared) {
        Task { @MainActor in
            // Le comptage du clic part À CÔTÉ de la résolution, jamais devant
            // elle. Enchaînés, la navigation payait DEUX allers-retours : sur un
            // lancement à froid depuis un Universal Link, l'écran restait nu
            // pendant les deux. Le comptage ne décide de rien — son propre
            // contrat le dit (« best-effort, fire-and-forget ») — et rien
            // n'attend son issue.
            Task { await resolver.recordClick(token: token) }
            let resolved = try? await resolver.resolve(token: token)
            // Un lien court d'INVITATION : son adresse d'origine est un
            // `/signup/affiliate/<code>`, qui n'est pas une destination mais un
            // code à retenir — exactement ce que fait le lien direct. Sans cette
            // voie, il tomberait dans « Ce lien n'a pas pu être ouvert ».
            if let code = Self.trackedReferralCode(for: resolved) {
                self.trackedLinkOrigin = nil
                _ = self.captureReferral(code)
                return
            }
            let destination = Self.trackedDestination(for: resolved, token: token)
            if let contentId = Self.contentId(of: destination) {
                self.entries.mark(contentId, entry: .trackingLink)
            }
            self.trackedLinkOrigin = TrackedLinkOrigin(token: token, link: destination)
            self.pendingDeepLink = destination
        }
    }

    /// Le code d'invitation qu'un lien de suivi transporte, quand son adresse
    /// d'origine est un lien d'invitation Meeshy (`/signup/affiliate/<code>`,
    /// `/signup?ref=<code>`). `nil` pour tout autre lien. Une cible typée
    /// (story, réel, post, profil, conversation) prime : elle n'est jamais une
    /// invitation, quelle que soit son adresse.
    static func trackedReferralCode(for resolved: ResolvedTrackedLink?) -> String? {
        guard let resolved else { return nil }
        let kind = (resolved.kind ?? "").lowercased()
        let type = (resolved.targetType ?? "").uppercased()
        guard kind != "conversation", type != "CONVERSATION" else { return nil }
        if let targetId = resolved.targetId, !targetId.isEmpty,
           ["STORY", "PROFILE", "REEL", "POST", "STATUS"].contains(type) { return nil }
        guard let url = resolved.originalUrl.flatMap(URL.init(string:)),
              case .referral(let code) = DeepLinkParser.parse(url) else { return nil }
        return code
    }

    /// Maps a resolved tracked link to a `DeepLink`.
    ///
    /// Ordre de lecture : l'invitation de conversation d'abord (le token EST
    /// alors le `linkId`, seul cas où la voie jointure est la bonne), puis la
    /// cible typée, puis l'`originalUrl` reparsée, puis l'aveu d'échec.
    ///
    /// `isActive == false` n'écarte PAS la cible typée : une story expirée
    /// désactive ses liens de suivi, et son écran de destination porte déjà
    /// l'état « Story indisponible ». Refuser d'ouvrir aurait remplacé une
    /// explication par un cul-de-sac.
    static func trackedDestination(for resolved: ResolvedTrackedLink?, token: String) -> DeepLink {
        guard let resolved else { return .unresolvedTrackedLink(token: token) }

        let kind = (resolved.kind ?? "").lowercased()
        let type = (resolved.targetType ?? "").uppercased()
        if kind == "conversation" || type == "CONVERSATION" {
            return .joinLink(identifier: token)
        }

        if let targetId = resolved.targetId, !targetId.isEmpty {
            switch type {
            case "STORY": return .storyDetail(postId: targetId)
            // `targetId` est un ObjectId d'utilisateur, pas un pseudo — la
            // fabrique du SDK distingue les deux et laisse l'écran résoudre.
            case "PROFILE": return .userProfile(username: targetId)
            case "REEL": return .reel(postId: targetId)
            case "STATUS": return .mood(postId: targetId)
            case "POST": return .postDetail(postId: targetId)
            default: break
            }
        }

        // `originalUrl` porte la vérité quand le type manque, est vide, ou n'est
        // pas connu de CE client (une version antérieure à un nouveau type de
        // cible). Le gateway l'écrit systématiquement : `https://meeshy.me/story/<id>`,
        // `https://meeshy.me/reel/<id>`, ou l'URL brute d'un lien externe.
        if let url = resolved.originalUrl.flatMap(URL.init(string:)) {
            return destination(forOriginalURL: url) ?? .unresolvedTrackedLink(token: token)
        }

        return .unresolvedTrackedLink(token: token)
    }

    /// Reparse l'`originalUrl` d'un lien de suivi avec le MÊME analyseur que les
    /// Universal Links, pour qu'une URL Meeshy atterrisse in-app plutôt que dans
    /// Safari. `nil` quand l'URL n'ouvre rien (schéma non web, forme vide).
    ///
    /// Jamais un lien qui CONNECTE ou réinitialise : la cible d'un lien
    /// suivi est choisie par son créateur, qui y mettrait son propre jeton.
    static func destination(forOriginalURL url: URL) -> DeepLink? {
        switch DeepLinkParser.parse(url) {
        case .magicLink, .emailVerificationLink, .passwordResetLink:
            return nil
        case .external(let target):
            // Seul le web s'ouvre. Un `javascript:` ou un schéma inconnu remonté
            // par un lien de suivi ne doit jamais être passé à `UIApplication`.
            guard let scheme = target.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else { return nil }
            return .externalLink(url: target)
        case let destination:
            return link(for: destination)
        }
    }

    /// **La seule traduction destination analysée → lien à ouvrir.** `nil` pour
    /// ce qui ne s'ouvre pas tel quel : un `/l/<token>` (il se résout d'abord —
    /// depuis une `originalUrl`, le re-résoudre ferait une boucle), un partage
    /// brut, un lien externe (chaque appelant décide s'il l'ouvre).
    static func link(for destination: DeepLinkDestination) -> DeepLink? {
        switch destination {
        case .storyDetail(let id):        return .storyDetail(postId: id)
        case .reel(let id):               return .reel(postId: id)
        case .mood(let id):               return .mood(postId: id)
        case .community(let id, let viaLink): return .community(id: id, viaLink: viaLink)
        case .recentConversation:         return .recentConversation
        case .unreadConversations:        return .unreadConversations
        case .postDetail(let id):         return .postDetail(postId: id)
        case .conversation(let id, _):    return .conversation(id: id)
        case .userProfile(let username, let face): return .userProfile(username: username, face: face)
        case .ownProfile:                 return .ownProfile
        case .userLinks:                  return .userLinks
        case .hashtag(let tag):           return .hashtag(tag: tag)
        case .game(let link):             return .game(link)
        case .packShop(let domain, let pack): return .packShop(domain: domain, pack: pack)
        case .joinLink(let identifier):   return .joinLink(identifier: identifier)
        case .chatLink(let identifier):   return .chatLink(identifier: identifier)
        case .magicLink(let token):       return .magicLink(token: token)
        case .emailVerificationLink(let token, let email): return .emailVerificationLink(token: token, email: email)
        case .trackedLink, .share, .referral, .call, .passwordResetLink, .external: return nil
        }
    }

    // MARK: - Lancement système (lien universel, schéma meeshy://)

    /// **Traduit, n'analyse pas.** L'analyse est celle de
    /// `DeepLinkParser.parse`, la même que le tap in-app : deux `switch` recopiés
    /// feraient diverger les portes au premier format oublié dans l'un d'eux.
    /// Ne restent ici que les trois gestes propres au lancement système :
    /// résoudre un `/l/<token>`, déposer le brouillon d'un raccourci, et ne pas
    /// revendiquer ce qui n'est pas une destination (`/share`, le web externe).
    func handle(url: URL) -> Bool {
        let parsed = DeepLinkParser.parse(url)
        if case .trackedLink = parsed {} else { trackedLinkOrigin = nil }
        switch parsed {
        case .trackedLink(let token):
            resolveTrackedLink(token)
            return true
        case .conversation(let id, let draftText):
            stageDraft(draftText, for: id)
            ConversationOpenTrace.shared.noteTap(conversationId: id)
            // Aucun doigt n'a préparé sa fenêtre : elle se lit pendant la navigation (#24171).
            ConversationOpeningWindowStore.shared.prepare(conversationId: id, encryptionMode: nil)
            pendingDeepLink = .conversation(id: id)
            return true
        case .referral(let code):
            return captureReferral(code)
        case .call(let conversationId, let isVideo):
            // Le lien ne compose JAMAIS : il dépose une demande que la racine
            // (fenêtre principale, session ouverte) présente en confirmation.
            // Sans session, il ouvre l'app sur la connexion et ne garde rien.
            if CallDialReadinessSnapshot.mayQueueDial(
                sessionResolved: hasResolvedSession(),
                authenticated: isAuthenticated()
            ) {
                pendingDeepLink = .callRequest(conversationId: conversationId, isVideo: isVideo)
            }
            return true
        case .passwordResetLink(let token):
            passwordReset.present(token: token)
            return true
        case .share, .external:
            return false
        case let destination:
            guard let link = Self.link(for: destination) else { return false }
            if let contentId = Self.contentId(of: link) {
                entries.mark(contentId, entry: Self.entry(forLaunchURL: url))
            }
            switch link {
            case .postDetail: ContentOpenTrace.shared.noteLink(.post)
            case .storyDetail: ContentOpenTrace.shared.noteLink(.story)
            default: break
            }
            pendingDeepLink = link
            return true
        }
    }

    /// Le contenu qu'un lien amène sur un écran détail (post, story, réel).
    static func contentId(of link: DeepLink) -> String? {
        switch link {
        case .postDetail(let id), .storyDetail(let id), .reel(let id), .mood(let id): return id
        default: return nil
        }
    }

    /// L'entrée d'un contenu ouvert par le système : un lien de partage
    /// Meeshy porte `?via=` ; un lien web sans marque vient d'ailleurs ; le
    /// schéma `meeshy://` (widget, raccourci) n'a pas de référent.
    static func entry(forLaunchURL url: URL) -> ContentEntry {
        if DeepLinkParser.queryValue("via", in: url) != nil { return .sharedLink }
        let scheme = url.scheme?.lowercased()
        return scheme == "https" || scheme == "http" ? .external : .direct
    }

    /// Sans compte, l'invitation MÉMORISE son code et ouvre l'inscription, qui
    /// le fera voyager (`affiliateToken`). Un compte déjà connecté ne se
    /// rattache à personne : rien ne change, et le lien n'est pas revendiqué.
    private func captureReferral(_ code: String) -> Bool {
        guard !isAuthenticated() else { return false }
        referrals.remember(code)
        requestedAccountEntry = .signUp
        return true
    }

    /// Dépose le texte d'un raccourci dans le brouillon de la conversation.
    /// `ConversationView` le relit à l'ouverture (`DraftStore.load` quand le
    /// champ de saisie est vide) : aucune nouvelle voie de pré-remplissage
    /// n'est introduite, c'est le mécanisme existant qui sert.
    ///
    /// La sémantique (jamais écraser un brouillon utilisateur) vit dans
    /// `DraftStore.stageShortcutDraft` — partagée avec la voie in-app
    /// (`Router.handleConversationDeepLink`) pour que les deux entrées
    /// déposent EXACTEMENT pareil.
    private func stageDraft(_ text: String?, for conversationId: String) {
        drafts.stageShortcutDraft(text, for: conversationId)
    }

    // MARK: - Consume

    /// L'écran de connexion est affiché : une demande d'appel en attente est
    /// oubliée — se connecter ne relance rien.
    func discardPendingCallRequest() {
        if case .callRequest = pendingDeepLink { pendingDeepLink = nil }
    }

    @discardableResult
    func consumePendingDeepLink() -> DeepLink? {
        let link = pendingDeepLink
        pendingDeepLink = nil
        return link
    }
}
