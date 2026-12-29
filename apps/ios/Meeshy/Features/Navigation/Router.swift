import SwiftUI
import Combine
import CoreLocation
import MeeshySDK
import MeeshyUI
import os

@MainActor
final class Router: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    private(set) lazy var commands = RouterCommands(router: self)
    @Published var path: [Route] = [] {
        didSet {
            AnalyticsManager.shared.trackRoute(path.last)
        }
    }
    @Published var deepLinkProfileUser: ProfileSheetUser? {
        didSet { if refusesProfiles, deepLinkProfileUser != nil { deepLinkProfileUser = nil } }
    }

    /// Le routeur du fil d'un INVITÉ sans compte (#10205, directive porteur du
    /// 2026-10-11) : « il ne faut pas permettre d'afficher les profils
    /// utilisateurs […] sauf [aux] membres de Meeshy ». Le refus vit ICI, au
    /// seul canal par lequel toute fiche passe — avatar d'une bulle, citation,
    /// avis d'arrivée, Rivière, plein écran audio — plutôt qu'à chacune de ces
    /// portes, qu'une porte ajoutée demain aurait oublié de garder.
    let refusesProfiles: Bool

    /// Ce qui est présenté par-dessus la navigation (#10539).
    private let surfaces: PresentedSurfaceRegistryProviding

    /// Le verrou PIN des conversations, interrogé à la porte (#11386).
    private let locks: ConversationLockGating

    /// Ouvre le Kernel, derrière son code, pour le chat rangé qu'on demande : ouvert, il remet la demande (#26777, #26802).
    private let opensInKernel: @MainActor (KernelChatRequest) -> Void

    /// L'ouverture retenue par le verrou, que la racine présente avec la
    /// feuille du PIN (`ConversationLockGateLayer`). `nil` : aucune.
    @Published private(set) var pendingLockedOpening: LockedConversationOpening?

    /// La fenêtre de ce routeur (#10543) : la racine la pose dans
    /// l'environnement, et une ouverture ne referme que les surfaces qui s'y
    /// sont présentées — pas celles de l'autre fenêtre d'un iPad.
    let surfaceScope = PresentedSurfaceScope()

    init(refusesProfiles: Bool = false,
         surfaces: PresentedSurfaceRegistryProviding = PresentedSurfaceRegistry.shared,
         locks: ConversationLockGating = ConversationLockManager.shared,
         opensInKernel: @escaping @MainActor (KernelChatRequest) -> Void = { KernelOpenPresenter.shared.open(on: .chats, for: $0) },
         surfaceHandoff: Duration = .milliseconds(400)) {
        self.refusesProfiles = refusesProfiles
        self.surfaces = surfaces
        self.locks = locks
        self.opensInKernel = opensInKernel
        self.surfaceHandoff = surfaceHandoff
    }

    /// La fiche d'un participant SANS COMPTE, à ouvrir.
    ///
    /// Séparée de `deepLinkProfileUser` parce que ce n'est pas la même chose :
    /// celle-là présente un COMPTE (bio, bannière, voix, langues) et se demande
    /// par `User.id`. Un visiteur entré par lien n'a rien de tout cela — son
    /// identité vit dans UNE conversation et se demande par le couple
    /// `(conversationId, participantId)`. Les faire transiter par le même canal
    /// obligeait à donner un `userId` à qui n'en a pas.
    @Published var participantProfileTarget: ParticipantProfileTarget? {
        didSet { if refusesProfiles, participantProfileTarget != nil { participantProfileTarget = nil } }
    }

    /// La carte d'une personne présentée en plein écran (#20540). `nil` : aucune. Seul `presentPersonMap` la pose.
    @Published var presentedPersonMap: PersonMapTarget?

    /// La carte unifiée présentée en plein écran (#21326) : le bouton carte de Chats. `nil` : aucune. Seul
    /// `presentUnifiedMap` la pose ; elle et la carte d'une personne ne se superposent jamais.
    @Published var presentedUnifiedMap: UnifiedMapOpening?

    /// Le post dont le détail est présenté en feuille (#16676). `nil` : aucun.
    /// Seul `push(.postDetail)` le pose ; la racine iPhone le présente.
    @Published var presentedPost: PostDetailSheetTarget? {
        didSet {
            guard oldValue?.id != presentedPost?.id else { return }
            AnalyticsManager.shared.trackRoute(presentedPost.map { Route.postDetail($0.postId) } ?? path.last)
        }
    }

    /// La présentation qui attend qu'une surface ait fini de partir : une
    /// feuille, une story ou une page ne se pose pas pendant qu'une autre se
    /// referme (#16676, #18443). Une seule attend : la dernière demande gagne.
    private var presentationAwaitingSurfaces: (@MainActor () -> Void)?

    /// Les surfaces encore en train de partir (`noteSurfacesLeaving`).
    private var leavingSurfaces = 0

    /// Le temps qu'une surface met à se refermer avant que la présentation en
    /// attente monte à sa place.
    private let surfaceHandoff: Duration

    /// Ce que le lien profond de partage remet à l'écran de partage unique (#10947).
    @Published var pendingShareContent: ShareSubject? = nil

    /// Reply context awaiting consumption by the next ConversationView that
    /// appears (on tap of a story's reply button). Cleared when the conversation
    /// view applies it. Lives on Router so any view can set it (StoryViewerContainer
    /// is presented from multiple parents — RootView, iPadRootView, ConversationView,
    /// FeedOverlay) without each parent maintaining its own copy.
    @Published var pendingReplyContext: ReplyContext? {
        didSet { if pendingReplyContext != nil { replyContextVersion &+= 1 } }
    }

    /// Incrémenté à chaque pose d'un `pendingReplyContext`. Permet à une
    /// `ConversationView` DÉJÀ visible (réponse à un mood affiché dans sa propre
    /// barre directe) d'appliquer le contexte sans dépendre d'un `onAppear` qui
    /// ne se redéclenche pas quand on « navigue » vers la conversation courante.
    @Published var replyContextVersion: Int = 0

    /// iPad two-column mode: when set, route requests are forwarded here
    /// instead of being pushed onto the NavigationStack path.
    var onRouteRequested: ((Route) -> Bool)?

    /// iPad two-column mode: called when pop/popToRoot is requested.
    var onPopRequested: (() -> Void)?

    /// iPad en deux colonnes : la conversation posée dans la colonne de détail, qui n'entre jamais dans `path`.
    var detailConversationId: (() -> String?)?

    static let logger = MeeshyLog.logger(.router)

    var currentRoute: Route? { path.last }

    /// Conversation id at the top of the navigation stack, if the active
    /// route is `.conversation(...)`. Used by the floating mini audio
    /// player to hide itself when the user is already inside the
    /// conversation that's driving playback. Returns `nil` for any other
    /// route — settings, profile, communities, etc. — so the bar stays
    /// visible there. Does not cross iPad two-column boundaries: on iPad
    /// the active conversation is owned by `iPadRootView.activeConversation`
    /// instead of `Router.path`.
    var currentConversationId: String? {
        if case let .conversation(conv) = path.last {
            return conv.id
        }
        return nil
    }

    var sceneTitle: String {
        currentRoute?.displayTitle ?? String(localized: "route.title.conversations", defaultValue: "Conversations", bundle: .main)
    }

    var isHubRoute: Bool {
        currentRoute?.isHub ?? true
    }

    var isDeepRoute: Bool {
        !path.isEmpty && !isHubRoute
    }

    /// Une conversation poussée — liste, pastille de synchronisation,
    /// recherche, communauté — passe par le site qui libère l'écran (#10543) :
    /// rien de présenté, elle s'empile sur-le-champ, comme avant.
    func push(_ route: Route) {
        // iPad deux colonnes : le détail vit dans le panneau de droite, à côté
        // de la liste — il ne remplace pas l'écran, rien n'y change.
        if presentsPostDetailAsSheet, let post = PostDetailSheetTarget(route) {
            presentPost(post)
            return
        }
        guard case .conversation(let conversation) = route else {
            place(route)
            return
        }
        clearPresentedSurfaces(for: conversation.id) { [weak self] beneathClosingSurface in
            self?.admitConversation(conversation) { [weak self] in
                Self.pose(beneathClosingSurface: beneathClosingSurface) { self?.place(route) }
            }
        }
    }

    private func place(_ route: Route) {
        if currentRoute == route { return }

        // iPad intercept: if the callback handles the route, skip NavigationStack push
        if let onRouteRequested, onRouteRequested(route) {
            return
        }

        // Une page ouverte DEPUIS la feuille d'un post (hashtag, profil, lieu)
        // se pose dessous, et c'est la feuille qui part qui la révèle.
        closePresentedPost()

        if route.isHub, let idx = path.lastIndex(where: { $0 == route }) {
            path.removeSubrange((idx + 1)...)
            return
        }

        path.append(route)
    }

    // MARK: - Détail d'un post en feuille (#16676)

    /// La feuille monte sur-le-champ quand rien n'est présenté ; sinon story,
    /// réel, fiche de profil ou feuille d'un autre post partent d'ABORD, et
    /// elle monte une fois leur départ fini — jamais deux présentations qui se
    /// croisent, ce qui ferait tomber la seconde en silence.
    private func presentPost(_ post: PostDetailSheetTarget) {
        guard replacesPostInPlace else {
            present(afterPresentedSurfacesLeave: { [weak self] in self?.presentedPost = post })
            return
        }
        presentationAwaitingSurfaces = nil
        surfaces.clearForConversation(in: surfaceScope) { [weak self] _ in self?.presentedPost = post }
    }

    /// Un post ouvert depuis la feuille d'un post en REMPLACE le contenu sur place (#24213) : une seule
    /// feuille, donc rien ne se croise, sans attendre son départ. Toute autre feuille racine passe d'abord.
    private var replacesPostInPlace: Bool {
        presentedPost != nil && deepLinkProfileUser == nil && participantProfileTarget == nil
            && presentedPersonMap == nil && presentedUnifiedMap == nil && leavingSurfaces == 0
    }

    // MARK: - Présenter une fois la surface partie (#18443)

    /// Referme story, réel, fiche ou feuille en cours, puis présente `present`
    /// une fois leur départ fini — sur-le-champ quand rien n'est présenté. Le
    /// profil d'un auteur touché dans un réel, la page d'une notification ou
    /// le post d'un lien ne tombent plus en silence sous la surface qui part.
    /// Une demande suivante, ou toute route posée entre-temps, la remplace.
    func present(afterPresentedSurfacesLeave present: @escaping @MainActor () -> Void) {
        clearPresentedSurfaces { [weak self] _ in
            self?.presentationAwaitingSurfaces = present
            self?.runPresentationAwaitingSurfaces()
        }
    }

    /// La fiche d'un profil demandée par-dessus une surface — l'auteur d'un
    /// réel, l'expéditeur d'une notification : elle monte une fois la surface
    /// partie, jamais dessous.
    func presentProfileSheet(_ user: ProfileSheetUser) {
        ContentOpenTrace.shared.noteLink(.profile)
        present(afterPresentedSurfacesLeave: { [weak self] in self?.deepLinkProfileUser = user })
    }

    /// La carte d'une personne demandée par une notification — « Lina est tout près » (#20540) : elle monte une fois
    /// la surface partie, jamais dessous.
    func presentPersonMap(_ target: PersonMapTarget) {
        present(afterPresentedSurfacesLeave: { [weak self] in self?.presentedPersonMap = target })
    }

    /// La carte unifiée demandée par-dessus une surface (#21326) : elle monte une fois la surface partie.
    func presentUnifiedMap(_ opening: UnifiedMapOpening) {
        ContentOpenTrace.shared.noteLink(.map)
        present(afterPresentedSurfacesLeave: { [weak self] in self?.presentedUnifiedMap = opening })
    }

    /// Le compte des départs en cours : chaque `clearPresentedSurfaces` qui a
    /// refermé quelque chose ouvre une fenêtre, que la feuille du post attend.
    /// Un lien profond referme d'ABORD puis pousse le post : sans ce compte, la
    /// seconde levée ne voit plus rien à fermer et la feuille monterait pendant
    /// que la story descend encore.
    ///
    /// Le délai vaut pour UNE surface. Deux feuilles empilées partent l'une après l'autre (#26059) : montée entre les
    /// deux, la feuille du post était démontée puis remontée. On attend donc aussi que chacune ait dit son départ.
    private func noteSurfacesLeaving() {
        leavingSurfaces += 1
        let delay = surfaceHandoff
        Task { @MainActor [weak self] in
            _ = await cancellableSleep(for: delay)
            let limit = ContinuousClock.now + delay * Self.departurePatience
            while let self, surfaces.isLeaving(in: surfaceScope), ContinuousClock.now < limit {
                guard await cancellableSleep(for: .milliseconds(20)) else { break }
            }
            guard let self else { return }
            surfaces.forgetDepartures(in: surfaceScope)
            leavingSurfaces -= 1
            runPresentationAwaitingSurfaces()
        }
    }

    /// Rend la main quand plus rien ne part de l'écran, ou que l'appelant est annulé.
    func presentedSurfacesHaveLeft() async {
        while leavingSurfaces > 0 {
            guard await cancellableSleep(for: .milliseconds(20)) else { return }
        }
    }

    /// Une surface qui ne dit jamais son départ ne retient pas la suite plus longtemps : tant de fois le délai d'une seule.
    private static let departurePatience = 4

    /// Remise à nil AVANT l'exécution : une présentation qui pose elle-même une
    /// route ne s'annule pas par son propre `place`.
    private func runPresentationAwaitingSurfaces() {
        guard leavingSurfaces == 0, let present = presentationAwaitingSurfaces else { return }
        presentationAwaitingSurfaces = nil
        present()
    }

    /// Le détail d'un post s'ouvre en feuille partout, sauf dans les deux
    /// colonnes de l'iPad où il occupe le panneau de droite.
    var presentsPostDetailAsSheet: Bool { onRouteRequested == nil }

    /// Referme la feuille du post, et oublie la présentation qui attendait de monter.
    func closePresentedPost() {
        presentationAwaitingSurfaces = nil
        if presentedPost != nil { presentedPost = nil }
    }

    /// « Fermer » du détail d'un post : la feuille part ; hors feuille (le
    /// panneau de l'iPad), l'écran se retire de la pile comme avant.
    func closePostDetail() {
        guard presentedPost != nil else {
            pop()
            return
        }
        closePresentedPost()
    }

    func pop() {
        if path.isEmpty {
            onPopRequested?()
            return
        }
        path.removeLast()
    }

    func popToRoot() {
        if path.isEmpty {
            onPopRequested?()
            return
        }
        path.removeAll()
    }

    @Published var pendingHighlightMessageId: String?

    /// Conversation à laquelle `pendingHighlightMessageId` s'applique. Sans ce
    /// scoping, un highlight posé pour la conversation A pouvait être consommé
    /// par la prochaine conversation B ouverte (scroll/fetch vers un message
    /// étranger). `nil` = non scopé (compat entrées legacy).
    @Published var pendingHighlightConversationId: String?

    /// Quand true, la prochaine `ConversationView` ouverte active directement sa
    /// vue recherche (bouton Recherche de l'aperçu long-press). Consommé + remis
    /// à false par `ConversationView` à l'ouverture.
    @Published var pendingOpenSearch: Bool = false

    /// « Envoyer un fichier » depuis la fiche d'un autre (#21910) : la directe avec CETTE personne, une fois montée,
    /// présente son sélecteur de fichiers. Scopée par interlocuteur — une autre conversation ne la consomme pas —,
    /// et consommée une seule fois (`ProfileFilePickerIntent`).
    @Published var pendingFilePicker: ProfileFilePickerRequest?

    /// La porte du composeur que la prochaine conversation ouverte doit ouvrir (caméra, pièces jointes),
    /// demandée depuis une ligne d'ami. Ramassée UNE fois, par la conversation qu'elle vise
    /// (`consumePendingComposerDoor(for:)`).
    @Published var pendingComposerDoor: ConversationComposerDoorRequest?

    /// Ramasse la porte demandée pour CETTE conversation, une fois. Une demande pour une autre
    /// conversation reste en place.
    func consumePendingComposerDoor(for conversationId: String) -> ConversationComposerDoor? {
        guard let request = pendingComposerDoor, request.conversationId == conversationId else { return nil }
        pendingComposerDoor = nil
        return request.door
    }

    /// Demande d'ouverture du COMPOSEUR de post du flux depuis ailleurs (accès
    /// rapides de la liste de conversations, tableau de bord — 2026-08-21).
    /// Même patron que `pendingOpenSearch`.
    ///
    /// **Le drapeau se LÈVE ici et se RAMASSE par `consumePendingFeedComposer()`,
    /// jamais autrement** : les deux racines ne montent pas le même flux —
    /// `RootView` (iPhone) monte `ThemedFeedOverlay`, `iPadRootView` monte
    /// `FeedView` — et chacune possède son propre drapeau de composeur. Tant que
    /// la seule lectrice était l'enveloppe iPhone, « Publier un post » levait sur
    /// iPad un drapeau que personne ne lisait : le bouton se peignait, vibrait,
    /// et n'ouvrait rien (2026-09-08).
    @Published var pendingOpenFeedComposer: Bool = false

    /// Le palier à CÉLÉBRER avant d'ouvrir le tableau de bord (#5809), posé par
    /// le tap d'une notification de succès, de série ou de niveau.
    ///
    /// `nil` est un état LÉGITIME : une charge qui ne dit pas quel palier a été
    /// franchi n'en fait pas inventer un — le tap ouvre alors le tableau de
    /// bord comme avant, sans célébration.
    @Published var pendingEngagementReveal: EngagementReveal?

    /// Ramasse le palier à célébrer, UNE fois.
    ///
    /// La remise à plat vit ICI, à son site unique : les deux racines montent
    /// des hôtes différents, et une remise à zéro laissée à chacune finit par
    /// diverger — une racine oublie, et son bouton cesse d'agir sans que rien
    /// ne rougisse.
    func consumePendingEngagementReveal() -> EngagementReveal? {
        guard let palier = pendingEngagementReveal else { return nil }
        pendingEngagementReveal = nil
        return palier
    }

    /// UNE ENTRÉE EXTÉRIEURE du jeu (notification, bandeau du joueur, vitrine du profil — #9564, carte de
    /// navigation) : la pile reçoit le CHEMIN COMPLET jusqu'à l'écran visé — Progression, puis la fiche, puis la
    /// sous-page — en UNE mutation, donc une seule transition : « retour » remonte la chaîne, jamais ailleurs. Déjà
    /// dans le jeu, on repart de SA première page au lieu d'en empiler une seconde. Sur iPad, chaque étape passe par le
    /// panneau, qui empile les pages du jeu au-dessus de Progression.
    func openGame(at target: Route) {
        let chain = GameNavigationMap.chain(to: target)
        if onRouteRequested != nil {
            chain.forEach { push($0) }
            return
        }
        let base = path.lastIndex(of: .progression).map { Array(path[...$0]) } ?? (path + [.progression])
        path = base + chain.drop { $0 == .progression }
    }

    /// Ramasse la demande de composeur de flux, UNE fois.
    ///
    /// La remise à plat vit ICI, à son site unique : laissée à chaque hôte, elle
    /// se réécrit à chaque racine et une racine finit par oublier — c'est
    /// exactement ainsi que l'iPad s'est retrouvé sans lecteur.
    func consumePendingFeedComposer() -> Bool {
        guard pendingOpenFeedComposer else { return false }
        pendingOpenFeedComposer = false
        return true
    }

    /// Le post sur lequel le Feed doit s'ouvrir (#21306) : la carte d'un post
    /// touchée dans une conversation ouvre le fil POSITIONNÉ, jamais le détail.
    /// Même patron que `pendingOpenFeedComposer` : levé ici, ramassé UNE fois
    /// par le fil de la racine (`ThemedFeedOverlay` sur iPhone, `FeedView` sur iPad).
    @Published var pendingFeedFocusPostId: String?

    func consumePendingFeedFocus() -> String? {
        guard let postId = pendingFeedFocusPostId else { return nil }
        pendingFeedFocusPostId = nil
        return postId
    }

    /// I-075 — override ÉPHÉMÈRE, JAMAIS persistant, posé jadis par l'item
    /// « Focal (bêta) » du menu d'appui long de la liste (ex-drapeau caché `focalDevPreview`).
    /// Consommé + remis à `nil` par le site d'appel de
    /// `ConversationView(forcedReadingMode:)` à l'ouverture — MÊME patron que
    /// `pendingReplyContext`/`pendingOpenSearch` ci-dessus : une propriété
    /// `Router` en mémoire, JAMAIS `UserDefaults`, JAMAIS la préférence
    /// collante (`ReadingModePreferenceStore`). Allumer `reading_modes`
    /// globalement laisserait le mode AUTO de l'orchestrateur re-décider la
    /// vue de TOUTES LES AUTRES conversations — ce que ce chantier interdit
    /// explicitement (§0 workshop, design imposé point 1). Type
    /// `ReadingModeOrchestrator.ConversationReadingMode` — le type RENDU, pas
    /// `ReadingModePreference` (les mots du menu) : cette propriété force une
    /// DÉCISION, elle n'exprime pas un choix utilisateur mémorisable.
    @Published var pendingForcedReadingMode: ReadingModeOrchestrator.ConversationReadingMode?

    /// L'ouverture de `conversationId` vise-t-elle un message (#8133) ? Lu par
    /// le site qui construit `ConversationView` : un saut atterrit sur le FIL,
    /// jamais sur le Résumé vivant. Un surlignage non scopé vaut pour toute
    /// conversation, comme dans `consumePendingHighlightMessage`.
    func landsOnMessage(in conversationId: String) -> Bool {
        guard let messageId = pendingHighlightMessageId, !messageId.isEmpty else { return false }
        return pendingHighlightConversationId.map { $0 == conversationId } ?? true
    }

    /// **LE site qui libère l'écran devant une conversation** (#10539) — et
    /// devant le post, le réel ou la story qu'une notification ouvre (#10543).
    ///
    /// Story, réel, galerie, plein écran d'une conversation, feuille, fiche de
    /// profil : tout ce qui s'est déclaré dans CETTE fenêtre se referme, puis
    /// `open` pose la cible. Aucun appelant ne referme lui-même — toast, push,
    /// lien profond, réponse et `push(.conversation)` passent tous ici.
    /// `beneathClosingSurface` : une surface part, la cible se pose dessous
    /// SANS animation et c'est la fermeture qui la révèle — une seule
    /// transition à l'écran, jamais deux qui se croisent.
    ///
    /// La feuille du code d'une AUTRE conversation part aussi : restée devant, elle cacherait ce qu'on vient de demander, et
    /// son code ouvrirait encore la première (#26802). Celle de `conversationId` reste, sa demande la remplace sur place.
    ///
    /// L'appel, lui, vit dans sa propre fenêtre et ne se déclare pas : il reste.
    func clearPresentedSurfaces(for conversationId: String? = nil,
                                thenOpen open: @escaping @MainActor (_ beneathClosingSurface: Bool) -> Void) {
        surfaces.clearForConversation(in: surfaceScope) { [weak self] closedSurfaces in
            guard let self else { return }
            let closesProfile = deepLinkProfileUser != nil || participantProfileTarget != nil
            if deepLinkProfileUser != nil { deepLinkProfileUser = nil }
            if participantProfileTarget != nil { participantProfileTarget = nil }
            let closesPost = presentedPost != nil
            closePresentedPost()
            let closesMap = presentedPersonMap != nil || presentedUnifiedMap != nil
            if presentedPersonMap != nil { presentedPersonMap = nil }
            if presentedUnifiedMap != nil { presentedUnifiedMap = nil }
            let closesCode = pendingLockedOpening.map { $0.conversation.id != conversationId } ?? false
            if closesCode { pendingLockedOpening = nil }
            let closes = closedSurfaces || closesProfile || closesPost || closesMap || closesCode
            if closes { noteSurfacesLeaving() }
            open(closes)
        }
    }

    func navigateToConversation(_ conversation: Conversation, highlightMessageId: String? = nil) {
        clearPresentedSurfaces(for: conversation.id) { [weak self] beneathClosingSurface in
            self?.admitConversation(conversation) { [weak self] in
                self?.showConversation(conversation, highlightMessageId: highlightMessageId,
                                       beneathClosingSurface: beneathClosingSurface)
            }
        }
    }

    // MARK: - Verrou PIN (#11386)

    /// **LA porte du verrou PIN.** Toute ouverture de conversation la traverse :
    /// `navigateToConversation` (widget, notification, lien profond, Siri,
    /// contacts, transfert, réponse à une story, « Aller au message »),
    /// `push(.conversation)` (recherche, liste), `replaceStack` et, sur iPad,
    /// `iPadRootView.openConversation`. Le verrou n'était vérifié que dans la
    /// liste : tout autre chemin ouvrait le fil sans le PIN.
    ///
    /// Une conversation déjà dans la pile, ou déjà à l'écran (`alreadyShowing`,
    /// la colonne de détail de l'iPad), a déjà passé la porte : un saut vers
    /// elle ne redemande rien. Sinon le verrou répond ; retenue, l'ouverture
    /// attend son code (`withhold`).
    func admitConversation(_ conversation: Conversation,
                           alreadyShowing: Bool = false,
                           then open: @escaping @MainActor () -> Void) {
        guard alreadyShowing || isStacked(conversation.id) || locks.admitsOpening(conversation.id) else {
            return withhold(conversation, then: open)
        }
        open()
    }

    /// Le code se demande une fois l'écran libéré : posé sur une surface qui part, il partirait avec elle, et la
    /// notification touchée ne mènerait nulle part (#26802).
    private func withhold(_ conversation: Conversation, then open: @escaping @MainActor () -> Void) {
        let intent = setIntentAside(for: conversation.id)
        presentationAwaitingSurfaces = { [weak self] in self?.askCode(for: conversation, resuming: intent, then: open) }
        runPresentationAwaitingSurfaces()
    }

    /// Protégée : la feuille de son code. Rangée dans le Kernel : le code du Kernel, qui remet la demande une fois ouvert.
    /// Elle repasse alors par la porte — le Kernel l'a admise ; ou il n'existe plus, et elle redemande son propre code.
    /// La fenêtre a changé de racine entre-temps : la nouvelle ouvre le chat, l'admission du Kernel ne reste pas en l'air.
    private func askCode(for conversation: Conversation, resuming intent: WithheldConversationIntent,
                         then open: @escaping @MainActor () -> Void) {
        guard locks.opensThroughKernel(conversation.id) else {
            pendingLockedOpening = LockedConversationOpening(conversation: conversation) { [weak self] in
                self?.resume(intent)
                open()
            }
            return
        }
        opensInKernel(KernelChatRequest(conversationId: conversation.id) { [weak self] in
            guard let self else { return NotificationCenter.default.post(name: .meeshyNavigateToConversation, object: conversation.id) }
            clearPresentedSurfaces(for: conversation.id) { [weak self] beneathKernel in
                self?.resume(intent)
                self?.admitConversation(conversation) { Self.pose(beneathClosingSurface: beneathKernel, open) }
            }
        })
    }

    private func setIntentAside(for conversationId: String) -> WithheldConversationIntent {
        var intent = WithheldConversationIntent(reply: pendingReplyContext, filePicker: pendingFilePicker)
        pendingReplyContext = nil
        pendingFilePicker = nil
        intent.composerDoor = consumePendingComposerDoor(for: conversationId)
            .map { ConversationComposerDoorRequest(conversationId: conversationId, door: $0) }
        if landsOnMessage(in: conversationId), let messageId = pendingHighlightMessageId {
            intent.highlight = (messageId, pendingHighlightConversationId)
            pendingHighlightMessageId = nil
            pendingHighlightConversationId = nil
        }
        return intent
    }

    private func resume(_ intent: WithheldConversationIntent) {
        if let reply = intent.reply { pendingReplyContext = reply }
        if let filePicker = intent.filePicker { pendingFilePicker = filePicker }
        if let composerDoor = intent.composerDoor { pendingComposerDoor = composerDoor }
        if let highlight = intent.highlight {
            pendingHighlightMessageId = highlight.messageId
            pendingHighlightConversationId = highlight.conversationId
        }
    }

    /// Le PIN est donné : l'ouverture retenue reprend — à condition que le
    /// verrou l'admette ENCORE. La feuille ne peut pas forcer la porte.
    func resumeLockedOpening() {
        guard let opening = pendingLockedOpening else { return }
        pendingLockedOpening = nil
        guard locks.admitsOpening(opening.conversation.id) else { return }
        opening.open()
    }

    /// PIN abandonné : l'ouverture part, et avec elle ce que l'appelant avait
    /// armé pour elle (`WithheldConversationIntent`).
    func abandonLockedOpening() {
        guard pendingLockedOpening != nil else { return }
        pendingLockedOpening = nil
    }

    func isStacked(_ conversationId: String) -> Bool {
        path.contains { route in
            guard case .conversation(let stacked) = route else { return false }
            return stacked.id == conversationId
        }
    }

    /// Ouverte dans la pile, ou dans la colonne de détail de l'iPad.
    func isShown(_ conversationId: String) -> Bool {
        isStacked(conversationId) || detailConversationId?() == conversationId
    }

    private func showConversation(_ conversation: Conversation, highlightMessageId: String?,
                                  beneathClosingSurface: Bool) {
        pendingHighlightMessageId = highlightMessageId
        pendingHighlightConversationId = highlightMessageId == nil ? nil : conversation.id

        // iPad deux colonnes : la route est remise d'UN geste à `onRouteRequested`, qui pose la
        // conversation dans la colonne de détail. L'ancien `popToRoot()` + `push` différé y remettait
        // d'abord `activeConversation` à nil : 50 ms de fil d'actualité et de liste, leurs chargements
        // relancés, et la conversation déjà ouverte démontée au lieu d'atterrir en place.
        if onRouteRequested != nil {
            place(.conversation(conversation))
            return
        }

        // iPhone : remplace la pile en UNE seule mutation de `path`.
        // L'ancien `popToRoot()` + `push()` differe de 0.05s produisait deux
        // mutations rapprochees → "NavigationRequestObserver tried to update
        // multiple times per frame". `NavigationStack(path:)` recoit
        // desormais une transition atomique.
        Self.pose(beneathClosingSurface: beneathClosingSurface) { path = [.conversation(conversation)] }
    }

    /// Sous une surface qui part, la cible se pose sans animation : c'est la fermeture qui la révèle.
    private static func pose(beneathClosingSurface: Bool, _ open: @MainActor () -> Void) {
        guard beneathClosingSurface else { return open() }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { open() }
    }

    /// Replaces the whole nav stack with a single route. On iPhone this is ONE
    /// `path` mutation (no `popToRoot()` + delayed `push()`, which fired two
    /// mutations in quick succession → "NavigationRequestObserver tried to update
    /// multiple times per frame", #16). iPad two-column forwards via the callback,
    /// unchanged. Also lands on the target directly instead of flashing root.
    func replaceStack(with route: Route) {
        if onRouteRequested != nil {
            // iPad : la route REMPLACE le panneau, comme le même lien venu de
            // l'extérieur. `popToRoot()` y retire un niveau — le panneau, ou à
            // défaut la conversation ouverte, qu'un lien interne fermait.
            push(route)
            return
        }
        guard case .conversation(let conversation) = route else {
            closePresentedPost()
            path = [route]
            return
        }
        admitConversation(conversation) { [weak self] in self?.path = [route] }
    }

    // MARK: - Profile

    /// La fiche d'une personne vue dans une conversation — avatar d'une bulle,
    /// participant actif de l'en-tête, pastille de frappe : un seul chemin.
    ///
    /// Le discriminant est l'existence d'un COMPTE. `deepLinkProfileUser`
    /// présente un compte (bio, bannière, voix, langues), demandé par
    /// `User.id` ; un visiteur entré par lien n'en a aucun, et son identité
    /// vit dans la conversation, demandée par `(conversationId, participantId)`.
    func openProfile(_ user: ProfileSheetUser, inConversation conversationId: String?) {
        ContentOpenTrace.shared.noteLink(.profile)
        if user.isAnonymous, let participantId = user.participantId, let conversationId {
            participantProfileTarget = ParticipantProfileTarget(
                conversationId: conversationId,
                participantId: participantId
            )
            return
        }
        deepLinkProfileUser = user
    }
}

extension Notification.Name {
    /// Demande de navigation vers une conversation par id, émise par des vues
    /// qui n'ont pas accès aux helpers de résolution des root views (ex :
    /// StarredMessagesView). `object` = conversationId (String). Observée par
    /// RootView (iPhone) et iPadRootView — sans observateur, le tap étoilé
    /// était un no-op silencieux.
    static let meeshyNavigateToConversation = Notification.Name("navigateToConversationById")
}
