// MARK: - Extracted from ConversationView.swift
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le debounce de la recherche dans la conversation, tenu par une RÉFÉRENCE que la vue garde en `@State`.
///
/// Il était rangé en objet associé sur `self` — or `ConversationView` est une struct : chaque accès
/// emballait une copie neuve, le getter rendait toujours nil, et ni la frappe suivante ni la fermeture
/// de la recherche n'annulaient rien. Chaque frappe lançait sa recherche, dans le désordre, et une
/// recherche fermée dans les 400 ms filtrait quand même la conversation, interface de recherche partie.
final class SearchDebounceBox {
    private(set) var task: Task<Void, Never>?

    /// Remplace la recherche en attente, en annulant la précédente.
    func replace(with task: Task<Void, Never>?) {
        self.task?.cancel()
        self.task = task
    }

    func cancel() { replace(with: nil) }

    nonisolated deinit { task?.cancel() }
}

// MARK: - Message Row, Reactions & Search
extension ConversationView {

    /// **Point d'entrée UNIQUE pour demander la suppression d'un message**
    /// (#4043) — les 4 sites qui posaient `overlayState.deleteConfirmMessageId`
    /// directement (bulle, barre de réaction rapide, menu long-press, menu
    /// natif) appellent désormais celui-ci. Un message JAMAIS envoyé
    /// (`.failed`) n'a rien à confirmer — « pour tous » n'a aucun sens
    /// (rien n'a atteint le serveur) et « pour moi » ne présente aucun
    /// risque puisqu'aucune donnée n'est en jeu côté destinataires : la
    /// suppression locale part IMMÉDIATEMENT, sans `confirmationDialog`.
    /// Tout autre message garde la confirmation habituelle.
    func requestDeleteMessage(_ messageId: String) {
        if viewModel.outgoingState(of: messageId)?.isFailed == true {
            Task { await viewModel.deleteMessage(messageId: messageId, mode: .everyone) }
            return
        }
        overlayState.deleteConfirmMessageId = messageId
    }

    func triggerReply(for msg: Message) {
        guard MessageRowOffer.of(msg, authority: menuAuthority).canReply else { return } // #12626 — la loi du menu, sur tous les chemins
        // La citation naît de la fabrique UNIQUE du ViewModel — la même que la
        // bulle optimiste (#4945). Ce geste composait la sienne à la main,
        // pauvre de trois champs : sans miniature ThumbHash, sans durée, en
        // langue d'ORIGINE et sans placeholder pour un message protégé — puis
        // la bulle qui en naissait affichait autre chose. Le message cité est
        // sous le doigt de l'utilisateur : tout ce que la fabrique grave (avatar,
        // faits du média, texte élu par le Prisme, protection) est déjà connu.
        composerState.pendingReplyReference = viewModel.optimisticReplyReference(quoting: msg)
        composerState.pendingReplyPieceId = nil
        requestReplyFocus(openingConversation: false)
    }

    /// **Répondre à UNE pièce** (#9908) — le même geste, mais la citation NOMME
    /// la pièce visée (`citing:`) et l'envoi l'ancre (`attachmentReplyTo`),
    /// comme la réponse du plein écran. Une pièce protégée ne se cite pas :
    /// le menu ne l'offre pas, et ce site ne la nomme pas non plus.
    func triggerReply(for msg: Message, citing piece: MessageAttachment) {
        guard MessageRowOffer.of(msg, authority: menuAuthority).canReply else { return }
        triggerReply(for: msg)
        guard !MessagePieceTarget.isProtected(piece, in: msg) else { return }
        composerState.pendingReplyReference = viewModel.optimisticReplyReference(quoting: msg, citing: piece)
        composerState.pendingReplyPieceId = piece.id
    }

    /// Pose la citation d'une réponse reçue par `ReplyContext` — story, mood,
    /// statut — et lève le clavier comme un geste de réponse (#6003).
    /// `openingConversation` : la conversation vient d'être poussée pour
    /// répondre, et non déjà à l'écran.
    ///
    /// Seule porte d'entrée d'un `ReplyContext` dans le composeur : le contexte
    /// n'y entre que dans le DM de son auteur (`StoryReplyAdmission`, #7883).
    /// Rend `false` sans rien toucher sinon — ni citation, ni clavier, ni
    /// brouillon.
    @discardableResult
    func applyReplyContext(_ context: ReplyContext, openingConversation: Bool) -> Bool {
        guard context.isAdmissible(conversationIsDirect: isDirect, participantUserId: conversation?.participantUserId) else { return false }
        composerState.pendingReplyReference = context.toReplyReference
        requestReplyFocus(openingConversation: openingConversation)
        return true
    }

    /// Ce que l'envoi transmet de la citation en attente, bornée à CETTE
    /// conversation (#7883) — le site unique des chemins texte, média et sticker.
    var outgoingReplyRoute: OutgoingReplyRoute {
        OutgoingReplyRoute(pending: composerState.pendingReplyReference, conversationIsDirect: isDirect, participantUserId: conversation?.participantUserId)
    }

    /// L'ancre de la pièce citée (#9908), ou `nil` quand la réponse vise le
    /// message entier — l'envoi la transmet sous `attachmentReplyTo`.
    var outgoingAttachmentAnchor: QuotedAttachmentSend? {
        MessagePieceTarget.replyAnchor(pending: composerState.pendingReplyReference, pieceId: composerState.pendingReplyPieceId)
    }

    /// Demande le focus du composer par un FRONT bas → haut (#6003).
    ///
    /// `isTyping` ne convient pas : c'est un `@FocusState` lié à aucun champ,
    /// qui ne fait que recevoir le focus de la barre. La barre expose
    /// `focusTrigger`, consommé par un `onChange` puis remis à `false` — d'où
    /// le front : une porte restée levée (composer non monté) ne changerait
    /// plus de valeur, et une affectation faite pendant la passe qui monte le
    /// composer n'est pas vue.
    /// « dis-lui salut » (#16338) : les @mentions des arrivants, puis le focus.
    func greetArrivals(messageId: String) {
        guard let next = ArrivalGreeting.draft(greeting: messageId, in: viewModel.messages,
                                               ownHandle: AuthManager.shared.currentUser?.username,
                                               draft: composerText.text) else { return }
        composerText.text = next
        requestReplyFocus(openingConversation: false)
    }

    func requestReplyFocus(openingConversation: Bool) {
        composerState.focusRequested = false
        let delay = ConversationComposerState.replyFocusDelay(openingConversation: openingConversation)
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            composerState.focusRequested = true
        }
    }

    // Le saut vers un message vit dans `MessageListViewController`
    // (`scrollToMessage(localId:)`, surlignage par `flashCell(at:)`) : les
    // sites vivants passent tous par `scrollState.scrollToMessageId`.

    // MARK: - Search Overlay

    // MARK: - Search Bar (below header)

    var searchBar: some View {
        HStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: "magnifyingglass")
                    .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .medium))
                    .foregroundStyle(theme.textMuted)

                TextField(String(localized: "conversation.view.search.placeholder", defaultValue: "Rechercher dans la conversation...", bundle: .main), text: $headerState.searchQuery)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize))
                    .foregroundStyle(theme.textPrimary)
                    .focused($isSearchFocused)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .submitLabel(.search)
                    .onSubmit { triggerBackendSearch() }
                    .adaptiveOnChange(of: headerState.searchQuery) { _, _ in debounceSearch() }

                if !headerState.searchQuery.isEmpty {
                    Button {
                        headerState.searchQuery = ""
                        Task { await viewModel.endSearch() }
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(MeeshyFont.relative(MeeshyIconSize.md))
                            .foregroundStyle(theme.textMuted)
                    }
                    .accessibilityLabel(String(localized: "conversation.view.search.clear", defaultValue: "Effacer la recherche", bundle: .main))
                }
            }
            .padding(.horizontal, MeeshySpacing.smPlus)
            .padding(.vertical, MeeshySpacing.sm)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                    .fill(MeeshyColors.surfaceFill(isDark: isDark))
            )

            if viewModel.isSearching {
                ProgressView()
                    .tint(Color(hex: accentColor))
                    .scaleEffect(0.8)
            }

            Button {
                dismissSearch()
            } label: {
                Text(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                    .foregroundStyle(Color(hex: accentColor))
            }
            .accessibilityLabel(String(localized: "conversation.view.search.close", defaultValue: "Fermer la recherche", bundle: .main))
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme, tint: Color(hex: accentColor).opacity(MeeshyOpacity.light))
        .shadow(color: .black.opacity(MeeshyOpacity.subtle), radius: 4, y: 2)
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.top, MeeshySpacing.xs)
    }

    // MARK: - Search Results Banner (filtered-conversation mode)

    /// In filtered-conversation search the real conversation behind the bar
    /// already shows ONLY the matching bubbles (term highlighted, via the
    /// MessageStore `.search` window). We no longer blur the conversation nor
    /// list mini-cards — just a slim, non-interactive banner announcing the
    /// match count (or the empty / searching state), and the way further when
    /// the server has more.
    @ViewBuilder
    var searchResultsBanner: some View {
        let state = ConversationSearchBannerState(count: viewModel.searchResults.count, isSearching: viewModel.isSearching, hasMore: viewModel.searchHasMore)
        if let label = searchBannerLabel(state.announcement) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: state.announcement == .nothingFound ? "magnifyingglass" : "text.magnifyingglass")
                    .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                Text(label)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundColor(theme.textSecondary)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xsPlus)
            .meeshyGlass(in: Capsule(), tone: .theme)
            .shadow(color: .black.opacity(MeeshyOpacity.subtle), radius: 3, y: 1)
            .padding(.top, MeeshySpacing.xsPlus)
            .allowsHitTesting(false)
        }
        if state.offersFurther { searchFurtherButton }
    }

    /// Un fil filtré trop court ne défile pas, et une page ratée se redemande : la suite a aussi son bouton.
    private var searchFurtherButton: some View {
        Button {
            Task { await viewModel.loadMoreSearchResults() }
        } label: {
            Text(String(localized: "search.messages.further", defaultValue: "Chercher plus loin", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(Color(hex: accentColor))
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minHeight: 44)
                .contentShape(Capsule())
                .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
        }
        .buttonStyle(MeeshyPointerButtonStyle())
        .padding(.top, MeeshySpacing.xsPlus)
    }

    private func searchBannerLabel(_ announcement: ConversationSearchBannerState.Announcement?) -> String? {
        switch announcement {
        case .searching: String(localized: "conversation.view.search.searching", defaultValue: "Recherche…", bundle: .main)
        case .nothingFound: String(localized: "conversation.view.search.no_results", defaultValue: "Aucun résultat", bundle: .main)
        case .found(let count): String.localizedStringWithFormat(String(localized: "conversation.view.search.results_count", bundle: .main), count)
        case nil: nil
        }
    }

    // MARK: - Search Actions

    /// Ouverture depuis le bouton Recherche de l'aperçu long-press : active la barre de recherche.
    ///
    /// Consommée à l'ouverture ET à chaud : sur iPad, la liste reste à côté de la conversation ouverte,
    /// et choisir « Rechercher » sur CELLE-CI ne recrée pas la vue (même `.id`) — le drapeau, lu par le
    /// seul `.task` initial, restait levé et ouvrait la recherche dans la conversation suivante.
    func consumePendingOpenSearch() async {
        guard router.pendingOpenSearch else { return }
        router.pendingOpenSearch = false
        guard await cancellableSleep(for: .milliseconds(250)) else { return }
        guard !Task.isCancelled else { return }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            headerState.showSearch = true
        }
    }

    func triggerBackendSearch() {
        Task { await viewModel.searchMessages(query: headerState.searchQuery) }
    }

    func debounceSearch() {
        let query = headerState.searchQuery
        searchDebounce.replace(with: Task {
            guard await cancellableSleep(for: .milliseconds(400)) else { return }
            guard !Task.isCancelled else { return }
            if query.count >= 2 {
                await viewModel.searchMessages(query: query)
            } else {
                // Query dropped below the threshold — exit the filter so the
                // full conversation comes back.
                await viewModel.endSearch()
            }
        })
    }

    func dismissSearch() {
        // Cancel any pending debounce so a stale `endSearch` / `searchMessages`
        // can't fire after the search UI has been dismissed.
        searchDebounce.cancel()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            headerState.showSearch = false
            headerState.searchQuery = ""
        }
        isSearchFocused = false
        // Restore the full conversation window + clear search state.
        Task { await viewModel.endSearch() }
    }

    // MARK: - Search Results Blur Overlay (extracted for type-checker)

    @ViewBuilder
    var searchResultsBlurOverlay: some View {
        if headerState.showSearch && headerState.searchQuery.count >= 2 {
            // No full-screen blur: the conversation itself is filtered in-situ
            // (MessageStore `.search` window) and MUST stay visible. We only
            // float a slim results banner; taps fall through to the filtered
            // bubbles everywhere but on « Chercher plus loin », so the user keeps interacting with the conversation.
            VStack(spacing: 0) {
                Color.clear.frame(height: ConversationHeaderClearance.top(for: .searchResults, measuredBand: headerState.bandHeight, isHeaderExpanded: composerState.showOptions))
                    .allowsHitTesting(false)
                searchResultsBanner
                Spacer()
            }
            .zIndex(81)
            .transition(.opacity)
        }
    }

    // MARK: - Quick Reaction Bar

    /// La barre de réaction rapide (`ConversationQuickReactionLayer`). `AnyView`
    /// à la DÉCLARATION : son type entrait dans le mangled name de `bodyContent`
    /// MÊME quand la barre n'est pas affichée. Voir la note d'en-tête de
    /// `ConversationView.bodyContent`.
    func quickReactionBarOverlay(for messageId: String) -> AnyView {
        let arming = overlayState.quickReactionArming
        return AnyView(ConversationQuickReactionLayer(
            isMe: viewModel.messageIndex(for: messageId).map { viewModel.messages[$0].isMe },
            anchor: overlayState.quickReactionAnchorFrame,
            arming: arming,
            metrics: .init(composerHeight: composerHeight, keyboardHeight: keyboardHeight, safeAreaBottom: windowInsets.bottom),
            emojis: EmojiUsageTracker.topEmojis(count: 15, defaults: defaultReactionEmojis),
            isDark: isDark,
            composerText: composerText,
            onReact: { reactFromQuickBar($0, messageId: messageId, arming: arming) },
            onExpandFullPicker: { expandQuickBarToFullPicker(messageId: messageId) },
            onClose: { closeReactionBar() },
            onRequestRoom: { requestThreadRoom($0) }
        ))
    }

    /// Un emoji de la barre. Armée par l'appui long (#25117), elle réagit à la
    /// pièce visée, et la réaction ÉTAIT la réponse : la citation et le clavier
    /// se retirent avec la barre (D2).
    private func reactFromQuickBar(_ emoji: String, messageId: String, arming: QuickReactionArming?) {
        if let pieceId = arming?.pieceId {
            viewModel.toggleAttachmentReaction(attachmentId: pieceId, messageId: messageId, emoji: emoji)
        } else {
            viewModel.toggleReaction(messageId: messageId, emoji: emoji)
        }
        EmojiUsageTracker.recordUsage(emoji: emoji)
        closeReactionBar()
        guard arming != nil else { return }
        composerState.pendingReplyReference = nil
        composerState.pendingReplyPieceId = nil
        MessageMenuKeyboard.dismiss()
    }

    /// « + » : ferme la barre, puis promeut vers la feuille de réaction
    /// complète. Message introuvable (sorti de la fenêtre chargée, supprimé) :
    /// aucun repli — JAMAIS `messages.first`, qui réagirait au mauvais message.
    /// Dans la MÊME passe : la barre est un calque, rien n'a à finir avant (#25984).
    private func expandQuickBarToFullPicker(messageId: String) {
        closeReactionBar()
        guard let msg = viewModel.messageIndex(for: messageId).map({ viewModel.messages[$0] }) else { return }
        overlayState.fullReactionPickerMessage = msg
    }

    func closeReactionBar() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            overlayState.quickReactionMessageId = nil
        }
    }

    // MARK: - Reply Count
    //
    // Il n'y en a plus. `replyCountFor` / `replyCountPill` ont vécu ici sans
    // qu'AUCUN commit du dépôt ne les appelle — vérifié sur toute l'histoire de
    // `apps/ios`. La pastille n'a jamais rendu un pixel, et ses deux clés
    // (`conversation.view.reply.count.{one,many}`) figuraient pourtant en
    // report d'itération depuis 240i comme « défaut i18n : l'arabe est lésé ».
    //
    // Le fil de réponses reste atteignable, et par un seul chemin vivant :
    // appui long → `MessageMoreSheet` → `onThread` → `ThreadView`
    // (`ConversationView.swift`). C'est ce chemin qui porte la fonctionnalité ;
    // la pastille en était un doublon mort-né.
    //
    // La DÉCOUVRABILITÉ de ce chemin (trois gestes avant de voir qu'un message
    // a des réponses) est une vraie question produit — mais c'en est une, pas
    // une dette de traduction. Elle se tranche au simulateur, sous une bulle
    // dont les stickers de réaction débordent déjà de quelques points.
}

/// Ce que dit le bandeau de recherche d'une conversation (#26913) : « aucun résultat » attend que la recherche soit finie.
nonisolated struct ConversationSearchBannerState: Equatable {
    enum Announcement: Equatable { case searching, nothingFound, found(Int) }

    let announcement: Announcement?
    let offersFurther: Bool

    init(count: Int, isSearching: Bool, hasMore: Bool) {
        offersFurther = hasMore && !isSearching
        if count > 0 {
            announcement = .found(count)
        } else if isSearching {
            announcement = .searching
        } else {
            announcement = hasMore ? nil : .nothingFound
        }
    }
}
