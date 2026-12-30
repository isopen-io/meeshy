import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

extension ConversationListView {
    // MARK: - Handle Story View
    func handleStoryView(_ conversation: Conversation) {
        // Lookup par userId uniquement — l'ancien fallback par display name
        // (`$0.username == conversation.name`) ouvrait la story d'un homonyme
        // ou cassait dès que l'utilisateur renommait son profil.
        guard conversation.type == .direct,
              let userId = conversation.participantUserId,
              storyViewModel.hasStories(forUserId: userId) else { return }
        onStoryViewRequest?(userId, false)
    }

    // MARK: - Handle Mood Badge Tap (opens status bubble)
    func handleMoodBadgeTap(_ conversation: Conversation, at anchor: CGPoint) {
        guard conversation.type == .direct,
              let userId = conversation.participantUserId,
              let status = statusViewModel.statusForUser(userId: userId) else { return }
        StatusBubbleController.shared.show(entry: status, anchor: anchor)
    }

    func conversationRow(for conversation: Conversation, rowWidth: CGFloat, passContext: ConversationRowPassContext) -> some View {
        let community = ConversationRowItem.community(of: conversation, lookup: userCommunityLookup, all: userCommunities)

        var row = ConversationRowItem(
            conversation: conversation,
            renderFingerprint: conversation.renderFingerprint,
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
            preferredContentLanguages: passContext.displayedLanguages(in: conversation.id),
            previewFingerprint: conversationViewModel.previewLoader.fingerprint(for: conversation.id),
            previewLoader: conversationViewModel.previewLoader,
            leadingActions: swipeActions.leadingSwipeActions(for: conversation),
            trailingActions: swipeActions.trailingSwipeActions(for: conversation),
            onViewStory: { handleStoryView(conversation) },
            onViewProfile: { handleProfileView(conversation) },
            onViewConversationInfo: { presentInfo(of: conversation) },
            onMoodBadgeTap: { anchor in handleMoodBadgeTap(conversation, at: anchor) },
            onCreateShareLink: canCreateShareLink(for: conversation) ? { sheetTargets.inviteSheet = conversation } : nil,
            onTap: { openConversation(conversation) },
            onLoadPreview: { await conversationViewModel.loadPreviewMessages(for: conversation.id, intent: $0) },
            enableAutoPreviewLoad: passContext.autoPreviewIds.contains(conversation.id),
            onLongPress: { sourceFrame in
                Task { await conversationViewModel.loadPreviewMessages(for: conversation.id, refresh: true) }
                // Montage au REPOS invisible (progression 1, opacité 0), puis
                // `runContextMenuEmergence` pose la carte SUR la ligne pressée et l'étend jusqu'à sa place.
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
                    conversationViewModel.moveToSection(conversationId: conversation.id, sectionId: sectionId)
                },
                onFilterByTag: { tag in
                    conversationViewModel.activeTagFilter = tag
                },
                onRemoveTag: { tag in
                    // Même mutation que la feuille d'infos (optimiste + rollback).
                    ConversationOptionsViewModel(conversation: conversation).removeTag(tag.name)
                },
                onShowParticipants: {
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

    var swipeActions: ConversationSwipeActions {
        ConversationSwipeActions(
            viewModel: conversationViewModel, currentUser: AuthManager.shared.currentUser,
            offersKernel: conversationViewModel.shelves.scope.showsProtected && ConversationKernelMove.isOffered,
            keepInKernel: { ConversationKernelMove.begin($0, mode: $lockSheetMode, sheet: $sheetTargets.lockSheet) { conversationViewModel.shelves.scope.showsProtected } }
        )
    }
    func triggerLoadMoreIfNeeded(conversation: Conversation) {
        let all = conversationViewModel.conversations
        // Always-on infinite scroll: trigger `loadMore` as soon as the
        // user scrolls within 5 rows of the loaded tail. The 1000-
        // conversation gate that lived here assumed `fullSync()`
        // always succeeded for accounts below the cap, so `loadMore`
        // was reserved for power users. In practice, partial sync
        // failures stranded users at 50/88+ with no way to scroll
        // beyond the loaded chunk. `loadMore()` itself short-circuits
        // when `hasMore == false`, so calling it on every onAppear
        // past the threshold is safe.
        guard let idx = all.firstIndex(where: { $0.id == conversation.id }) else { return }
        let threshold = max(0, all.count - 5)
        if idx >= threshold {
            Task { await conversationViewModel.loadMore() }
        }
    }
}
