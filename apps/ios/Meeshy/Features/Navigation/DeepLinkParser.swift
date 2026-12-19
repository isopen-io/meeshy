import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Deep Link Parser (static utility for URL parsing)

enum DeepLinkParser {

    private static let meeshyHosts: Set<String> = ["meeshy.me", "www.meeshy.me", "app.meeshy.me"]

    /// Un hôte Meeshy : ceux de la production, plus l'hôte web de
    /// l'environnement SÉLECTIONNÉ (`staging.meeshy.me` sur staging) — la
    /// recette voit ce que la production verra. Égalité EXACTE : un
    /// hôte qui ne fait que commencer ou finir comme celui-ci reste étranger.
    static func isMeeshyHost(_ host: String, environmentWebOrigin: String) -> Bool {
        let host = host.lowercased()
        if meeshyHosts.contains(host) { return true }
        guard let environmentHost = URL(string: environmentWebOrigin)?.host?.lowercased() else { return false }
        return host == environmentHost || host == "www.\(environmentHost)"
    }

    /// Segments accepted as the "post" keyword in any deep link shape. The
    /// short alias `p` mirrors the long form `post` so handwritten/dictated
    /// `meeshy://p/<id>` or `meeshy://feeds/p/<id>` URLs resolve to the
    /// same destination as the canonical `meeshy://post/<id>` /
    /// `meeshy://feeds/post/<id>` (and their web Universal Link siblings).
    private static let postSegments: Set<String> = ["post", "p"]

    /// `true` when `segment` is a valid alias for the "post" keyword
    /// (long-form `post` or short-form `p`). Single source of truth so
    /// `DeepLinkRouter` and the parser stay in lockstep — adding a new
    /// alias requires extending only `postSegments`.
    static func isPostSegment(_ segment: String) -> Bool {
        postSegments.contains(segment)
    }

    /// Segments accepted as the "story" keyword. Stories share the post
    /// identifier namespace (a story is a `Post` with `type: STORY` in the
    /// schema), so the deep link only needs to carry the postId — the
    /// dispatch side decides whether to surface the story viewer or fall
    /// back to PostDetailView when the story has expired / isn't in the
    /// local tray. Plural `stories` and short `s` accepted as aliases.
    private static let storySegments: Set<String> = ["story", "stories", "s"]

    /// `true` when `segment` is a valid alias for the "story" keyword.
    static func isStorySegment(_ segment: String) -> Bool {
        storySegments.contains(segment)
    }

    /// Segments accepted as the "user profile" keyword. Canonical `u` is
    /// claimed by AASA today; `users` (plural) is accepted for symmetry
    /// with the gateway REST surface (`/api/v1/users/...`) and to align
    /// with how third-party tools commonly write user URLs.
    private static let userSegments: Set<String> = ["u", "users"]

    /// La face sur laquelle s'ouvre un profil (`?face=actions`) ; inconnue ou absente, c'est la Vitrine.
    static let faceQueryKey = "face"

    static func profileFace(in url: URL) -> RelationFace {
        queryValue(faceQueryKey, in: url).flatMap(RelationFace.init(rawValue:)) ?? .vitrine
    }

    /// `true` when `segment` is a valid alias for the user-profile keyword.
    static func isUserSegment(_ segment: String) -> Bool {
        userSegments.contains(segment)
    }

    /// Value of a query item, trimmed, or `nil` when absent/blank.
    ///
    /// Shared by the parser and `DeepLinkRouter` so the two read the SAME
    /// query key the same way — the widget and App Shortcut surfaces carry
    /// their payload in the query string, not in the path.
    static func queryValue(_ name: String, in url: URL) -> String? {
        let raw = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?
            .first(where: { $0.name == name })?
            .value
        let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines)
        return (trimmed?.isEmpty == false) ? trimmed : nil
    }

    /// Un lien d'e-mail porte son secret dans le FRAGMENT
    /// (`…?via=email#token=…&email=…`) : le navigateur ne l'envoie jamais au
    /// serveur, aucun journal d'accès ne le garde. Le fragment prime ; la
    /// requête reste lue pour les e-mails partis avant, jusqu'à leur expiration.
    static func linkSecret(_ name: String, in url: URL) -> String? {
        let raw = url.fragment.flatMap { fragment -> String? in
            var carrier = URLComponents()
            carrier.percentEncodedQuery = fragment
            return carrier.queryItems?.first(where: { $0.name == name })?.value
        }
        let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines)
        return (trimmed?.isEmpty == false) ? trimmed : queryValue(name, in: url)
    }

    /// Parse any URL into a deep link destination.
    ///
    /// Universal Links (https://meeshy.me/...):
    /// - `/me`                                   -> own profile
    /// - `/links`                                -> user links hub
    /// - `/u/{username}` or `/users/{username}`  -> user profile
    /// - `/@{username}`                          -> user profile (adresse courte)
    /// - `/c/{id}`                               -> conversation
    /// - `/feeds/post/{id}` or `/feeds/p/{id}`   -> post detail
    /// - `/post/{id}` or `/p/{id}`               -> post detail (short)
    /// - `/story/{id}`, `/stories/{id}`, `/s/{id}` -> story detail
    /// - `/mood/{id}`                            -> post detail (a mood)
    /// - `/share?text=...&url=...`               -> share content
    /// - `/auth/magic-link?token=...`            -> passwordless auth (https ONLY)
    ///
    /// Custom scheme (meeshy://...):
    /// - `meeshy://me`, `meeshy://links`
    /// - `meeshy://u/{username}`, `meeshy://users/{username}`
    /// - `meeshy://c/{id}`
    /// - `meeshy://contact/{conversationId}`            (widget Favoris)
    /// - `meeshy://quickreply/{conversationId}?text=…`  (widget Réponse rapide)
    /// - `meeshy://send?contactId=…&message=…`          (App Shortcut Siri)
    /// - `meeshy://post/{id}`, `meeshy://p/{id}`
    /// - `meeshy://feeds/post/{id}`, `meeshy://feeds/p/{id}`
    /// - `meeshy://story/{id}`, `meeshy://stories/{id}`, `meeshy://s/{id}`
    /// - `meeshy://share?text=...&url=...`
    ///
    /// Never under `meeshy://`: a link that CONNECTS
    /// (magic-link, verify-email) or resets a password. Any page or app opens
    /// that scheme, and would hand the app a third party's token.
    ///
    /// Everything else -> `.external` (caller opens in Safari).
    static func parse(_ url: URL, environmentWebOrigin: String = MeeshyConfig.shared.webOrigin) -> DeepLinkDestination {
        if url.scheme?.lowercased() == "meeshy" {
            return parseCustomScheme(url)
        }

        if let host = url.host, isMeeshyHost(host, environmentWebOrigin: environmentWebOrigin) {
            return parseMeeshyWeb(url)
        }

        return .external(url)
    }

    /// Handle the parsed destination: navigate in-app or open Safari.
    static func open(_ url: URL, navigate: (DeepLinkDestination) -> Void) {
        let destination = parse(url)
        switch destination {
        case .external(let externalURL):
            Task { @MainActor in UIApplication.shared.open(externalURL) }
        default:
            navigate(destination)
        }
    }

    /// `true` when the URL is a Meeshy route the app knows how to handle.
    /// Used by `AppDelegate.application(_:continue:)` to decide whether to
    /// claim a Universal Link (return `true`) or let iOS fall back to
    /// Safari (return `false`). A `.external` parse result means the URL
    /// is not for us — never claim it.
    static func isMeeshyDeepLink(_ url: URL) -> Bool {
        if case .external = parse(url) {
            return false
        }
        return true
    }

    // MARK: - Private

    // meeshy://me -> host="me", path="" ; meeshy://u/atabeth -> host="u",
    // path="/atabeth" ; meeshy://@atabeth -> user="", host="atabeth" (la fiche). Le host est normalisé en minuscules : `meeshy://Join/X`
    // (majuscule posée par un clavier) route comme `meeshy://join/X`.
    private static func parseCustomScheme(_ url: URL) -> DeepLinkDestination {
        let path = segments(of: url)
        if url.user != nil, path.isEmpty, let handle = url.host {
            return shortProfileHandle("@" + handle, alone: true)
                .map { .userProfile(username: $0, face: profileFace(in: url)) } ?? .external(url)
        }
        let host = (url.host ?? "").lowercased()
        let components = host.isEmpty ? path : [host] + path
        return destination(for: components, url: url, customScheme: true) ?? .external(url)
    }

    // Un chemin meeshy.me inconnu (ex. /settings) part dans Safari. Un chemin
    // de lien à jeton d'e-mail ne se lit QUE sur sa forme exacte :
    // toute variante part, elle aussi, dans Safari.
    private static func parseMeeshyWeb(_ url: URL) -> DeepLinkDestination {
        if EmailLinkSecret.carriesSecret(url) {
            return emailLink(url) ?? .external(url)
        }
        return destination(for: segments(of: url), url: url, customScheme: false) ?? .external(url)
    }

    /// Segments de chemin sans vide ni `/` : `//join/X` et `/./join/X` ont la
    /// forme de `/join/X`.
    private static func segments(of url: URL) -> [String] {
        url.pathComponents.filter { !$0.isEmpty && $0 != "/" }
    }

    /// Le segment `index`, s'il nomme quelque chose. Un identifiant vide ou
    /// blanc (`/join/%20`, `/c//`) n'ouvre RIEN : il échouerait côté serveur en
    /// 404 opaque, et le refuser tôt laisse le système rendre le lien à Safari.
    private static func identifier(_ components: [String], _ index: Int) -> String? {
        guard components.indices.contains(index) else { return nil }
        let trimmed = components[index].trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// `/auth/magic-link?token=…` ou `/auth/magic-link/<token>` ;
    /// `/auth/verify-email?token=…&email=…` ; `/reset-password` et
    /// `/auth/reset-password` ; les alias `/auth/email-link/…`
    /// — et le secret dans le fragment (`?via=email#token=…`).
    /// La forme se juge par `EmailLinkSecret.exactForm` ; un jeton ou
    /// une adresse vide n'ouvre rien.
    ///
    /// Jamais par `meeshy://` : n'importe quelle page ou app ouvre ce
    /// schéma, et y présenterait le jeton d'un TIERS. Seul le lien universel
    /// https, que l'AASA réserve à notre domaine, porte un lien d'e-mail.
    private static func emailLink(_ url: URL) -> DeepLinkDestination? {
        switch EmailLinkSecret.exactForm(url) {
        case .magicLink(let pathToken)?:
            return (pathToken ?? linkSecret("token", in: url)).map { .magicLink(token: $0) }
        case .verifyEmail?:
            guard let token = linkSecret("token", in: url),
                  let email = linkSecret("email", in: url) else { return nil }
            return .emailVerificationLink(token: token, email: email)
        case .resetPassword?:
            return linkSecret("token", in: url).map { .passwordResetLink(token: $0) }
        case nil:
            return nil
        }
    }

    /// **La seule table des formes de lien Meeshy**, pour le web et le
    /// schéma `meeshy://`. Les surfaces propres aux widgets et aux App
    /// Shortcuts (`contact`, `quickreply`, `send`, `conversations`) ne sont
    /// lues que sous `meeshy://` — l'AASA ne les revendique pas sur le web.
    private static func destination(for components: [String], url: URL,
                                     customScheme: Bool) -> DeepLinkDestination? {
        guard let head = components.first else { return nil }
        let id = identifier(components, 1)
        switch head {
        // `/me/progression/saison|ligue[/…]` est le Jeu ; le reste de `/me` reste le profil.
        case "me": return GameLinkParser.link(from: components).map { .game($0) } ?? .ownProfile
        case "links": return .userLinks
        case "share": return parseShareQuery(url)
        // Les liens d'e-mail ne passent pas par cette table (`emailLink`).
        case "signup": return referralCode(components: components, url: url).map { .referral(code: $0) }
        case "hashtag": return id.map { .hashtag(tag: $0) }
        // Invitation de conversation — `/join/<id>` (canonique).
        case "join": return id.map { .joinLink(identifier: $0) }
        // Lien de suivi — `/l/<token>` (post, réel, story, invitation), résolu
        // en asynchrone par `targetType`, jamais présumé être une jointure.
        case "l": return id.map { .trackedLink(token: $0) }
        // Lien de discussion partagé — `/chat/<id>`.
        case "chat": return id.map { .chatLink(identifier: $0) }
        case "c", "conversation": return id.map { .conversation(id: $0, draftText: nil) }
        // Réel — `/reel/<id>`, l'adresse que la passerelle grave dans chaque
        // partage de réel ; `/reels?seed=<id>`, la porte du Flux web.
        case "reel": return id.map { .reel(postId: $0) }
        case "reels": return reelsSeed(components: components, url: url).map { .reel(postId: $0) }
        // Humeur — `/mood/<id>` (#19332), l'adresse que le partage suivi grave
        // pour un STATUS : son plein écran, comme sa cible typée suivie (#20211).
        case "mood": return id.map { .mood(postId: $0) }
        // Communauté — `/communities/<id>` ; `/communities/new` est l'écran de
        // création du web, pas une communauté.
        case "community", "communities":
            let viaLink = queryValue("via", in: url) == "link"
            return id.flatMap(communityIdentifier).map { .community(id: $0, viaLink: viaLink) }
        // `/feeds/post/<id>` — l'URL de partage canonique d'un post ;
        // `/feeds/p/<id>` en est l'alias court.
        case "feeds":
            guard let keyword = id, isPostSegment(keyword) else { return nil }
            return identifier(components, 2).map { .postDetail(postId: $0) }
        // Ligne du widget Favoris : l'identifiant est celui d'une CONVERSATION
        // (`WidgetDataManager.publishFavoriteContacts` écrit `conv.id`).
        case "contact" where customScheme: return id.map { .conversation(id: $0, draftText: nil) }
        // Widget Réponse rapide : le texte voyage dans la destination, pour être
        // DÉPOSÉ en brouillon — jamais envoyé sans confirmation.
        case "quickreply" where customScheme:
            return id.map { .conversation(id: $0, draftText: queryValue("text", in: url)) }
        // App Shortcut « Send Message » : `contactId` est un identifiant de
        // conversation (même clé App Group que le widget), `message` la dictée.
        case "send" where customScheme:
            return queryValue("contactId", in: url).map { .conversation(id: $0, draftText: queryValue("message", in: url)) }
        // Widgets « Non lus » / « Récentes » et App Shortcut.
        case "conversations" where customScheme: return id.flatMap(conversationListEntry)
        // La vitrine unique, filtrée par domaine.
        case "settings" where customScheme && components.count == 2 && components[1] == "packs":
            return .packShop(domain: PackDomain(queryValue: queryValue("domaine", in: url)),
                             pack: PackFocusSlug.normalized(queryValue("pack", in: url)))
        case "call" where customScheme && components.count == 1:
            return queryValue("contactId", in: url).map { .call(conversationId: $0, isVideo: queryValue("type", in: url) == "video") }
        default: break
        }
        // Post (`post`, `p`), story (`story`, `stories`, `s`), profil (`u`, `users`).
        if isPostSegment(head) { return id.map { .postDetail(postId: $0) } }
        if isStorySegment(head) { return id.map { .storyDetail(postId: $0) } }
        if isUserSegment(head) { return id.map { .userProfile(username: $0, face: profileFace(in: url)) } }
        return shortProfileHandle(head, alone: components.count == 1).map { .userProfile(username: $0, face: profileFace(in: url)) }
    }

    /// L'adresse courte d'une fiche, `meeshy.me/@pseudo` (#18871) : celle du billet de la face Liens et de son QR.
    private static func shortProfileHandle(_ head: String, alone: Bool) -> String? {
        guard alone, head.hasPrefix("@") else { return nil }
        let handle = String(head.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
        return handle.isEmpty ? nil : handle
    }

    /// Les clés d'adresse qui portent un code d'invitation, dans l'ordre du web
    /// (`REFERRAL_SEARCH_KEYS`, `apps/web/src/lib/view/referral-code.ts`).
    static let referralQueryKeys = ["ref", "parrain", "affiliate"]

    /// Le code d'un lien d'invitation : `/signup/affiliate/<code>`, ou
    /// `/signup?ref=<code>`. `nil` sans code bien formé (`ReferralCode`).
    static func referralCode(components: [String], url: URL) -> String? {
        switch components.count {
        case 3 where components[1] == "affiliate":
            return ReferralCode.normalized(components[2])
        case 1:
            let raw = referralQueryKeys.lazy.compactMap { queryValue($0, in: url) }.first
            return raw.flatMap(ReferralCode.normalized)
        default:
            return nil
        }
    }

    /// Un identifiant de communauté, jamais le segment réservé `new` (création).
    static func communityIdentifier(_ segment: String) -> String? {
        let id = segment.trimmingCharacters(in: .whitespacesAndNewlines)
        return id.isEmpty || id == "new" ? nil : id
    }

    /// `recent` / `unread` sous `meeshy://conversations/`.
    static func conversationListEntry(_ segment: String) -> DeepLinkDestination? {
        switch segment {
        case "recent": return .recentConversation
        case "unread": return .unreadConversations
        default: return nil
        }
    }

    /// `/reels?seed=<id>` — `nil` sans graine non vide : la liste nue des réels
    /// n'est pas une destination nommée.
    static func reelsSeed(components: [String], url: URL) -> String? {
        guard components == ["reels"],
              let seed = queryValue("seed", in: url)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !seed.isEmpty else { return nil }
        return seed
    }

    // MARK: - Share Query Parser

    private static func parseShareQuery(_ url: URL) -> DeepLinkDestination {
        let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        let text = queryItems?.first(where: { $0.name == "text" })?.value
        let urlString = queryItems?.first(where: { $0.name == "url" })?.value
        return .share(text: text, url: urlString)
    }
}
