import SwiftUI
import Combine
import CoreLocation
import MeeshySDK
import MeeshyUI
import os

extension Router {
    // MARK: - Deep Link Handling

    func handleDeepLink(_ url: URL) {
        DeepLinkParser.open(url) { [weak self] destination in
            guard let self else { return }
            switch destination {
            case .ownProfile:
                replaceStack(with: .profile)

            case .userProfile(let username, let face):
                deepLinkProfileUser = ProfileSheetUser(username: username).opening(on: face)

            case .trackedLink(let token):
                // `/l/<token>` resolved async by targetType (records the click).
                DeepLinkRouter.shared.resolveTrackedLink(token)

            case .joinLink(let identifier):
                // In-app taps of an invitation share link. Funnel them through
                // the shared `DeepLinkRouter` pending pipeline so they land on
                // the exact same authenticated join flow as cold-launch
                // Universal Links (RootView/iPadRootView `handleDeepLink` →
                // `joinViaShareLink`). This keeps the join resolution + error
                // handling in a single place rather than duplicating the
                // `ShareLinkService.joinAuthenticated` call here.
                DeepLinkRouter.shared.pendingDeepLink = .joinLink(identifier: identifier)

            case .chatLink(let identifier):
                DeepLinkRouter.shared.pendingDeepLink = .chatLink(identifier: identifier)

            case .conversation(let id, let draftText):
                Task { [weak self] in
                    await self?.handleConversationDeepLink(id, draftText: draftText)
                }

            case .magicLink, .emailVerificationLink, .passwordResetLink:
                // Voie IN-APP (#10874) : un lien d'e-mail touché dans un contenu
                // n'ouvre ni session ni écran de réinitialisation — il part au
                // navigateur intégré. `InAppLinks` l'y envoie déjà ; ce cas en
                // est le second verrou, pour tout appelant qui l'oublierait.
                Self.logger.info("In-app email link sent to the browser")
                EmailLinkBrowser.present(url)

            case .share(let text, let urlString):
                Self.logger.info("Deep link share received")
                handleShareDeepLink(text: text, urlString: urlString)

            case .userLinks:
                replaceStack(with: .links)

            case .postDetail, .storyDetail, .reel, .mood:
                openContent(destination)

            case .community(let id, let viaLink):
                push(.communityDetail(id, viaLink: viaLink))

            case .recentConversation:
                DeepLinkRouter.shared.pendingDeepLink = .recentConversation

            case .unreadConversations:
                DeepLinkRouter.shared.pendingDeepLink = .unreadConversations

            case .hashtag(let tag):
                push(.hashtagResults(tag: tag))

            case .game(let link):
                openGame(at: GameNavigationMap.entry(for: link))

            case .packShop(let domain, let pack):
                openPackShop(domain: domain, pack: pack)

            case .referral, .call, .external:
                break
            }
        }
    }

    /// Un contenu touché dans l'app s'ouvre là où il vit, par la voie du
    /// lancement système quand la racine tient la porte : la story par
    /// `StoryDoor` (#7808), le réel par `ReelDoor` (#7805), l'humeur en plein
    /// écran (#20211), le post dans son détail.
    private func openContent(_ destination: DeepLinkDestination) {
        switch destination {
        case .postDetail(let postId): push(.postDetail(postId))
        case .storyDetail(let postId): DeepLinkRouter.shared.pendingDeepLink = .storyDetail(postId: postId)
        case .reel(let postId): DeepLinkRouter.shared.pendingDeepLink = .reel(postId: postId)
        case .mood(let postId): push(.moodSpotlight(statusId: postId))
        default: break
        }
    }

    /// **La carte d'un contenu ouvre son FLUX** (#21306) : le Feed sur ce post,
    /// les réels sur ce réel (`ReelDoor`, qui continue la file depuis lui), le
    /// groupe de la story (`StoryDoor`), l'humeur en plein écran parmi les autres.
    ///
    /// Touchée sous la légende d'une story ou d'un réel (#19363), la carte vit
    /// dans une surface présentée : le fil et l'humeur passent donc, comme le
    /// réel et la story (refermés par la racine), par le site qui libère
    /// l'écran (#10543) — sinon ils s'ouvraient DERRIÈRE le lecteur.
    func openContentFlow(_ flow: ContentCardFlow) {
        switch flow {
        case .feed(let postId):
            clearPresentedSurfaces { [weak self] _ in self?.pendingFeedFocusPostId = postId }
        case .reels(let postId): DeepLinkRouter.shared.pendingDeepLink = .reel(postId: postId)
        case .stories(let postId): DeepLinkRouter.shared.pendingDeepLink = .storyDetail(postId: postId)
        case .moods(let postId):
            clearPresentedSurfaces { [weak self] _ in self?.push(.moodSpotlight(statusId: postId)) }
        }
    }

    // MARK: - Vitrine des packs (#10632)

    /// Ouvre Réglages puis la vitrine unique, filtrée sur `domain` : le lanceur
    /// porte la demande jusqu'à `SettingsView`, qui présente `PacksSettingsView`.
    func openPackShop(domain: PackDomain?, pack: String? = nil) {
        PackShopLauncher.shared.request(domain: domain, pack: pack)
        replaceStack(with: .settings)
    }

    /// Ouvre Réglages puis « Mes packs » (#16433).
    func openMyPacks() {
        PackShopLauncher.shared.request(domain: nil, page: .mine)
        replaceStack(with: .settings)
    }

    // MARK: - Conversation Deep Link

    /// Ouvre une conversation via deep link et dépose un brouillon si fourni.
    ///
    /// Voie IN-APP : appelée par le handler `openURL` (RootView/iPadRootView)
    /// quand un tap `Link` résout en `.conversation(id, draftText)` via
    /// `DeepLinkParser.parse`. La voie système (cold launch / widget tap) passe
    /// par `DeepLinkRouter.handle` qui dépose le même brouillon de son côté.
    ///
    /// Les surfaces widget / App Shortcut qui pré-remplissent le composer
    /// portent leur texte en query param (`quickreply?text=…`, `send?message=…`) ;
    /// il est déposé dans `DraftStore` AVANT la navigation pour que
    /// `ConversationView` le trouve à l'ouverture. Le dépôt précède aussi le
    /// fetch réseau : si celui-ci échoue, le texte dicté n'est pas perdu — il
    /// attend dans le brouillon la prochaine ouverture manuelle.
    ///
    /// - Parameter conversationId: ID de conversation (MongoDB ObjectId)
    /// - Parameter draftText: Texte optionnel à déposer en brouillon (jamais envoyé)
    private func handleConversationDeepLink(_ conversationId: String, draftText: String? = nil) async {
        if let draftText, !draftText.isEmpty {
            DraftStore.shared.stageShortcutDraft(draftText, for: conversationId)
            Self.logger.info("Deep link staged draft text for conversation \(conversationId)")
        }
        do {
            let currentUserId = AuthManager.shared.currentUser?.id ?? ""
            let apiConversation = try await ConversationService.shared.getById(conversationId)
            let conversation = apiConversation.toConversation(currentUserId: currentUserId)
            navigateToConversation(conversation)
            Self.logger.info("Deep link navigated to conversation \(conversationId)")
        } catch {
            Self.logger.error("Failed to load conversation for deep link: \(error.localizedDescription)")
            FeedbackToastManager.shared.showError(String(localized: "deeplink.conversation.error", defaultValue: "Impossible d'ouvrir la conversation", bundle: .main))
        }
    }

    // MARK: - Share Deep Link

    private func handleShareDeepLink(text: String?, urlString: String?) {
        popToRoot()

        if let urlString, let url = URL(string: urlString) {
            pendingShareContent = .link(url)
        } else if let text, !text.isEmpty {
            pendingShareContent = .text(text)
        } else {
            Self.logger.error("Share deep link received with no content")
        }
    }
}

extension Router {
    /// La racine referme ce qui est présenté avant d'ouvrir un lien (#10543) — sauf un lien de post, que
    /// `push(.postDetail)` ouvre en dégageant lui-même ce qui doit l'être : refermer la feuille d'un post avant
    /// lui faisait attendre son départ (≈ 630 ms mesurés) au lieu de la remplacer sur place (#24213).
    static func rootClearsSurfaces(before link: DeepLink) -> Bool {
        guard case .postDetail = link else { return true }
        return false
    }
}
