import SwiftUI
import MeeshySDK
import MeeshyUI
import os

extension MyStoriesView {
    // MARK: - Onglet « Publiées »

    @ViewBuilder
    var publishedTab: some View {
        if MyStoriesTabResolver.shouldShowEmptyState(
            tab: .published,
            hasPublishedStories: !activeStories.isEmpty,
            hasDrafts: !draftsViewModel.drafts.isEmpty,
            hasActiveUpload: !viewModel.activeUploads.isEmpty,
            hasFailedItems: !publishService.failedItems.isEmpty,
            hasArchivedStories: !archivedStories.isEmpty
        ) {
            EmptyStateView(
                icon: "rectangle.stack.badge.xmark",
                title: String(localized: "story.mine.empty.title", defaultValue: "Aucune story envoyée")
            )
        } else {
            publishedGrid
        }
    }

    /// Grille verticale, triée par date de publication décroissante.
    ///
    /// `LazyVGrid` n'offre PAS de `swipeActions` : la suppression passe par le
    /// menu « … » et par une action d'accessibilité explicite, sinon le chemin
    /// VoiceOver du balayage disparaîtrait sans remplaçant.
    private var publishedGrid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: MeeshySpacing.md)], spacing: MeeshySpacing.md) {
                ForEach(activeStories) { story in
                    MyStoryCard(
                        model: publishedCardModel(for: story),
                        now: Date(),
                        accentColor: accentColor,
                        isDark: isDark,
                        onOpen: { handleRowTap(story) },
                        onGlyph: { glyph in handlePublishedGlyph(glyph, for: story) },
                        moreMenu: AnyView(actionMenu(for: story)),
                        isSelecting: isSelecting,
                        isSelected: selectedStoryIDs.contains(story.id)
                    )
                    .accessibilityAction(named: String(localized: "common.delete", defaultValue: "Supprimer")) {
                        deleteCandidate = story
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xxl)
        }
    }

    private func publishedCardModel(for story: StoryItem) -> MyStoryCardModel {
        MyStoryCardModelRules.published(
            story,
            saveProgress: saveService.progress(for: story.id),
            saveIsCancellable: saveService.isCancellable(storyId: story.id))
    }

    private func handlePublishedGlyph(_ glyph: MyStoryGlyph, for story: StoryItem) {
        switch glyph {
        case .viewsAndReactions, .reactions: viewersStory = story
        case .comments:                      openComments(for: story)
        case .more, .publish:                break
        }
    }

    // MARK: - Onglet « File » (C7a — sorti de « Brouillons »)

    /// Uploads actifs + échecs de publication. Reste de la matière RÉSEAU
    /// (rien de local, contrairement à « Brouillons ») ; visible seulement
    /// quand `hasQueueWork`, donc pas d'état vide à câbler ici.
    @ViewBuilder
    var queueTab: some View {
        if MyStoriesTabResolver.shouldShowEmptyState(
            tab: .queue,
            hasPublishedStories: !activeStories.isEmpty,
            hasDrafts: !draftsViewModel.drafts.isEmpty,
            hasActiveUpload: !viewModel.activeUploads.isEmpty || !waitingStories.isEmpty,
            hasFailedItems: !publishService.failedItems.isEmpty,
            hasArchivedStories: !archivedStories.isEmpty
        ) {
            EmptyStateView(
                icon: "arrow.triangle.2.circlepath",
                title: String(localized: "story.mine.queue.empty.title", defaultValue: "Rien en file")
            )
        } else {
            queueContent
        }
    }

    private var queueContent: some View {
        ScrollView {
            VStack(spacing: MeeshySpacing.md) {
                // C5 — TOUTES les publications en cours/en attente sont
                // listées, pas seulement celle mise en avant sur l'avatar :
                // c'est la surface où l'on gère la file.
                ForEach(viewModel.activeUploads) { upload in
                    ActiveUploadRow(
                        upload: upload,
                        progress: viewModel.uploadProgress,
                        onRetry: { viewModel.retryUpload(id: upload.id) },
                        onCancel: { viewModel.cancelUpload(id: upload.id) }
                    )
                    .padding(.horizontal, MeeshySpacing.lg)
                }
                ForEach(waitingStories) { item in
                    WaitingStoryRow(item: item, onCancel: { cancelWaitingStory(item) })
                        .padding(.horizontal, MeeshySpacing.lg)
                }
                if !publishService.failedItems.isEmpty {
                    // Les échecs vivent ici : un onglet « Publiées » ne peut
                    // pas contenir du non-publié.
                    sectionHeader(String(localized: "story.mine.failed.header",
                                         defaultValue: "Échecs de publication"))
                    ForEach(publishService.failedItems) { item in
                        FailedStoryRow(
                            item: item,
                            isResuming: isResumingFailedItem,
                            onResume: { resumeFailedItem(item) },
                            onRetry: { retryFailedItem(item) }
                        )
                            .padding(.horizontal, MeeshySpacing.lg)
                            .contextMenu {
                                Button { resumeFailedItem(item) } label: {
                                    Label(Self.resumeActionTitle, systemImage: "square.and.pencil")
                                }
                                Button(role: .destructive) { failedDeleteCandidate = item } label: {
                                    Label(String(localized: "common.delete", defaultValue: "Supprimer"),
                                          systemImage: "trash")
                                }
                            }
                            .accessibilityAction(named: Self.resumeActionTitle) {
                                resumeFailedItem(item)
                            }
                            .accessibilityAction(named: String(localized: "common.delete", defaultValue: "Supprimer")) {
                                failedDeleteCandidate = item
                            }
                    }
                }
            }
            .padding(.bottom, MeeshySpacing.xxl)
        }
    }

    // MARK: - Onglet « Brouillons »

    @ViewBuilder
    var draftsTab: some View {
        if MyStoriesTabResolver.shouldShowEmptyState(
            tab: .drafts,
            hasPublishedStories: !activeStories.isEmpty,
            hasDrafts: !draftsViewModel.drafts.isEmpty,
            hasActiveUpload: !viewModel.activeUploads.isEmpty,
            hasFailedItems: !publishService.failedItems.isEmpty,
            hasArchivedStories: !archivedStories.isEmpty
        ) {
            EmptyStateView(
                icon: "square.and.pencil",
                title: String(localized: "story.mine.drafts.empty.title", defaultValue: "Aucun brouillon")
            )
        } else {
            draftsContent
        }
    }

    private var draftsContent: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: MeeshySpacing.md)], spacing: MeeshySpacing.md) {
                ForEach(draftsViewModel.drafts) { draft in
                    MyStoryCard(
                        model: draftCardModel(for: draft),
                        now: Date(),
                        accentColor: accentColor,
                        isDark: isDark,
                        onOpen: { onResumeDraft(draft.id) },
                        onGlyph: { glyph in handleDraftGlyph(glyph, for: draft) },
                        moreMenu: AnyView(draftMenu(for: draft)))
                    .accessibilityAction(named: String(localized: "common.delete", defaultValue: "Supprimer")) {
                        draftDeleteCandidate = draft
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xxl)
        }
    }

    // MARK: - Onglet « Archive » (C7a — sorti de « Publiées »)

    /// Stories publiées déjà expirées : le même rendu de carte que
    /// « Publiées » (`publishedCardModel`), simplement filtré sur
    /// `isExpired()` plutôt que mélangé aux stories actives.
    @ViewBuilder
    var archiveTab: some View {
        if MyStoriesTabResolver.shouldShowEmptyState(
            tab: .archive,
            hasPublishedStories: !activeStories.isEmpty,
            hasDrafts: !draftsViewModel.drafts.isEmpty,
            hasActiveUpload: !viewModel.activeUploads.isEmpty,
            hasFailedItems: !publishService.failedItems.isEmpty,
            hasArchivedStories: !archivedStories.isEmpty
        ) {
            EmptyStateView(
                icon: "clock.arrow.circlepath",
                title: String(localized: "story.mine.archive.empty.title", defaultValue: "Aucune archive")
            )
        } else {
            archiveGrid
        }
    }

    private var archiveGrid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: MeeshySpacing.md)], spacing: MeeshySpacing.md) {
                ForEach(archivedStories) { story in
                    MyStoryCard(
                        model: publishedCardModel(for: story),
                        now: Date(),
                        accentColor: accentColor,
                        isDark: isDark,
                        onOpen: { handleRowTap(story) },
                        onGlyph: { glyph in handlePublishedGlyph(glyph, for: story) },
                        moreMenu: AnyView(actionMenu(for: story)),
                        isSelecting: isSelecting,
                        isSelected: selectedStoryIDs.contains(story.id)
                    )
                    .accessibilityAction(named: String(localized: "common.delete", defaultValue: "Supprimer")) {
                        deleteCandidate = story
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xxl)
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        HStack {
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(Color.secondary)
            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    private func draftCardModel(for draft: StoryDraftSummary) -> MyStoryCardModel {
        MyStoryCardModelRules.draft(
            draft,
            saveProgress: saveService.progress(for: draft.id),
            saveIsCancellable: saveService.isCancellable(storyId: draft.id))
    }

    private func handleDraftGlyph(_ glyph: MyStoryGlyph, for draft: StoryDraftSummary) {
        switch glyph {
        case .publish: onResumeDraft(draft.id)
        default:       break
        }
    }

    @ViewBuilder
    private func draftMenu(for draft: StoryDraftSummary) -> some View {
        ForEach(MyStoryCardPresentation.moreActions(for: .draft), id: \.self) { action in
            switch action {
            case .edit:
                Button {
                    onResumeDraft(draft.id)
                } label: {
                    Label(String(localized: "common.edit", defaultValue: "Modifier"), systemImage: "pencil")
                }
            case .delete:
                Button(role: .destructive) {
                    draftDeleteCandidate = draft
                } label: {
                    Label(String(localized: "common.delete", defaultValue: "Supprimer"), systemImage: "trash")
                }
            case .schedule, .share, .viewers:
                EmptyView()
            }
        }
    }
}
