import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

extension ConversationListView {
    func conversationRow(for conversation: Conversation, rowWidth: CGFloat, passContext: ConversationRowPassContext) -> some View {
        let community = ConversationRowItem.community(of: conversation, lookup: userCommunityLookup, all: userCommunities)

        var row = ConversationRowItem(
            conversation: conversation,
            community: community,
            rowWidth: rowWidth,
            isDragging: draggingConversationId == conversation.id,
            presenceState: presenceManager.presenceState(for: conversation.participantUserId ?? ""),
            isPeerHere: peerIsHere(in: conversation),
            isDark: theme.mode.isDark,
            storyRingState: storyRingState(for: conversation),
            moodStatus: conversationMoodStatus(for: conversation),
            typingUsername: conversationViewModel.typingUsernames[conversation.id],
            isSelected: selectedConversationId == conversation.id,
            draftSummary: conversationViewModel.draftSummaries[conversation.id],
            // B1 (Prisme Linguistique) — resolved once at row creation
            // time. Re-evaluates when AuthManager publishes a new currentUser
            // because the parent body re-runs on @Published changes.
            preferredContentLanguages: passContext.preferredContentLanguages,
            previewFingerprint: conversationViewModel.previewLoader.fingerprint(for: conversation.id),
            previewLoader: conversationViewModel.previewLoader,
            leadingActions: swipeActions.leadingSwipeActions(for: conversation),
            trailingActions: swipeActions.trailingSwipeActions(for: conversation),
            onViewStory: { handleStoryView(conversation) },
            onViewProfile: { handleProfileView(conversation) },
            onViewConversationInfo: { presentInfo(of: conversation) },
            onMoodBadgeTap: { anchor in handleMoodBadgeTap(conversation, at: anchor) },
            onCreateShareLink: canCreateShareLink(for: conversation) ? {
                sheetTargets.inviteSheet = conversation
            } : nil,
            onTap: { openConversation(conversation) },
            onLoadPreview: { await conversationViewModel.loadPreviewMessages(for: conversation.id, intent: $0) },
            enableAutoPreviewLoad: passContext.autoPreviewIds.contains(conversation.id),
            onLongPress: { sourceFrame in
                Task { await conversationViewModel.loadPreviewMessages(for: conversation.id, refresh: true) }
                // Montage au REPOS invisible (progression 1, opacité 0), puis
                // `runContextMenuEmergence` pose la carte SUR la ligne pressée
                // et l'étend jusqu'à sa place.
                // Annule une purge de fermeture encore en vol, sinon elle
                // effacerait ce menu fraîchement ouvert (~0.26 s plus tard).
                contextMenuDismissSettle.cancel()
                let wasMounted = sheetTargets.contextMenu != nil
                contextMenuAppeared = false
                contextMenuSourceFrame = sourceFrame.height > 0 ? sourceFrame : nil
                previewMorphProgress = 1
                dragOffsetY = 0
                dragOffsetX = 0
                chipModeLatched = false
                sheetTargets.contextMenu = conversation
                if wasMounted {
                    // Réouverture rapide : l'overlay est encore monté, donc
                    // `.onAppear` ne re-fire pas — sans relance ici le menu
                    // resterait invisible (contextMenuAppeared bloqué à false).
                    runContextMenuEmergence()
                }
            },
            // iOS 26+ : items du menu contextuel NATIF (Liquid Glass),
            // résolus UNE fois ici (valeur stable boxée — voir le doc de
            // `nativeContextMenu` dans ConversationRowItem : le builder
            // re-exécuté à chaque body pass crashait au lancement).
            nativeContextMenu: { nativeContextMenuView(for: conversation) },
            // Magasins PAR RÉFÉRENCE (jamais `focusElection.electedId` lu
            // ici : la garde `FocusCardElectionTests
            // .test_electedState_neverLivesInTheListBody` l'interdit, et
            // c'est ce qui empêche la liste entière de se ré-évaluer à chaque
            // élection).
            focusElection: focusElection,
            sceneActivity: sceneActivity,
            magnification: LentilleMagnification(
                isAnonymous: ConversationListReaderAnonymity.isAnonymous(currentUser: AuthManager.shared.currentUser),
                categories: conversationViewModel.userCategories,
                activeTagFilter: conversationViewModel.activeTagFilter,
                onMoveToSection: { sectionId in
                    HapticFeedback.light()
                    conversationViewModel.moveToSection(conversationId: conversation.id, sectionId: sectionId)
                },
                onFilterByTag: { tag in
                    HapticFeedback.light()
                    conversationViewModel.activeTagFilter = tag
                },
                onRemoveTag: { tag in
                    HapticFeedback.light()
                    // Même mutation que la feuille d'infos (optimiste + rollback).
                    ConversationOptionsViewModel(conversation: conversation).removeTag(tag.name)
                },
                onShowParticipants: {
                    HapticFeedback.light()
                    presentInfo(of: conversation)
                }
            )
        )
        row.onDragBegan = { token in beginConversationDrag(conversation.id, token: token) }
        row.deviceText = conversationViewModel.endToEndTexts.text(for: conversation.id)
        return row
        .equatable()
        .meeshyPointerInteractive(shape: .roundedRect(cornerRadius: MeeshyRadius.lg))
        .overlay { KeyboardCursorRing(isActive: keyboardCursor == conversation.id, accentColor: conversation.accentColor) }
    }
    // MARK: - Handle Story View
    private func handleStoryView(_ conversation: Conversation) {
        // Lookup par userId uniquement — l'ancien fallback par display name
        // (`$0.username == conversation.name`) ouvrait la story d'un homonyme
        // ou cassait dès que l'utilisateur renommait son profil.
        guard conversation.type == .direct,
              let userId = conversation.participantUserId,
              storyViewModel.hasStories(forUserId: userId) else { return }
        onStoryViewRequest?(userId, false)
    }

    // MARK: - Handle Mood Badge Tap (opens status bubble)
    private func handleMoodBadgeTap(_ conversation: Conversation, at anchor: CGPoint) {
        guard conversation.type == .direct,
              let userId = conversation.participantUserId,
              let status = statusViewModel.statusForUser(userId: userId) else { return }
        StatusBubbleController.shared.show(entry: status, anchor: anchor)
    }

    // MARK: - Handle Drop
    /// Drop du drag NATIF (`.onDrag`, chemin iOS 26) sur un header de
    /// section. L'id de la conversation voyage dans le NSItemProvider (pas
    /// d'état de drag à poser/purger : un drag annulé ne laisse rien
    /// derrière). Décision via `ChipDropResolver` — MÊME sémantique que le
    /// drop de la chip du morph custom : « Épingles » épingle (jamais de
    /// dés-épinglage par drop), « other » → sectionId vide, no-op même
    /// section.
    /// Le glisser d'une conversation commence : toutes les catégories se replient — la cible se vise d'un coup
    /// d'œil —, et celle d'origine se marque.
    private func beginConversationDrag(_ conversationId: String, token: UUID) {
        DispatchQueue.main.async {
            pendingDrag = PendingConversationDrag(
                token: token,
                originSectionId: conversationViewModel.groupedConversations
                    .first { $0.conversations.contains { $0.id == conversationId } }?.section.id
            )
        }
    }

    /// Le doigt bouge au-dessus de la liste : on replie tout et on marque l'origine.
    func collapseForConversationDrag() {
        guard let pendingDrag, sectionsBeforeDrag == nil else { return }
        sectionsBeforeDrag = expandedSections
        dragOriginSectionId = pendingDrag.originSectionId
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { expandedSections = [] }
    }

    /// Dépôt ou annulation : les catégories dépliées avant le glisser le redeviennent, plus celles qu'on aurait
    /// dépliées pendant, plus la catégorie qui vient de recevoir la conversation. Sans persistance — le repli du
    /// glisser n'est pas un choix de l'utilisateur. Une fin portant le jeton d'un AUTRE glisser est ignorée.
    func endConversationDrag(token: UUID? = nil, expanding target: String? = nil) {
        if let token, token != pendingDrag?.token { return }
        pendingDrag = nil
        guard let before = sectionsBeforeDrag else {
            dragOriginSectionId = nil
            return
        }
        sectionsBeforeDrag = nil
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            var restored = before.union(expandedSections)
            if let target, !target.isEmpty { restored.insert(target) }
            expandedSections = restored
            dragOriginSectionId = nil
            dropTargetSection = nil
        }
    }

    func handleDrop(to sectionId: String, providers: [NSItemProvider]) -> Bool {
        defer { endConversationDrag(expanding: sectionId) }
        guard ConversationSectionDropHandler.resolve(providers, onto: sectionId, viewModel: conversationViewModel) else { return false }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { dropTargetSection = nil }
        return true
    }

    /// La barre de recherche revient (#11036) : au montage, liste vidée, filtre changé, fil quitté.
    func revealSearchBar() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { isScrollingDown = false }
    }

    // MARK: - Communities

    /// La bande suit « mes communautés » (`MyCommunities`, #18935) : un geste
    /// sur une fiche — rejoindre, quitter, créer — s'y voit au retour.
    func applyCommunities(_ mapped: [MeeshyCommunity]) {
        userCommunities = mapped
        userCommunityLookup = Dictionary(mapped.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
}
