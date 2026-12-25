import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// **La sauvegarde automatique, branchée sur le meuble** (#8848). Le contrat
// (quand écrire, quoi reprendre, qui possède le brouillon) vit dans
// `ComposerAutosaveController` ; ce fichier ne fait que lui donner l'état du
// meuble et le lui rendre.

/// Les réglages scalaires du meuble dont un changement doit être sauvegardé.
/// Les médias et la scène se signalent par leurs propres `objectWillChange`.
nonisolated struct ComposerAutosaveSignature: Equatable {
    let text: String
    let background: String?
    let visibility: PostVisibility
    let visibilityUserIds: [String]
    let language: String
    let location: SharedPlace?
    let references: [ComposerReference]
    let format: ComposerFormat
    /// Le choix armé au chevron (#9419) : le choisir est une mutation.
    let publishChoice: ComposerPublishChoice?
    /// « Désactiver les commentaires » (#16541) : le basculer est une mutation.
    let commentsDisabled: Bool
    let allowKeeping: Bool
    /// « Autoriser la reprise du son » (#16595) : le basculer est une mutation.
    let soundExtractionChoice: Bool?
}

extension MeeshyComposerHost {

    var autosaveOpening: ComposerAutosaveOpening {
        ComposerAutosaveOpening.decide(
            isHydrated: hydration != nil,
            resumesDraft: draftId != nil,
            isSeeded: mediaSeed != nil || moodSeed != nil,
            opensOnMood: selectedFormat == .status
        )
    }

    var autosaveSignature: ComposerAutosaveSignature {
        ComposerAutosaveSignature(text: documentText,
                                  background: documentBackground,
                                  visibility: composerVisibility,
                                  visibilityUserIds: composerVisibilityUserIds,
                                  language: documentLanguage,
                                  location: documentLocation,
                                  references: composerReferences,
                                  format: selectedFormat,
                                  publishChoice: authorPublishChoice, commentsDisabled: commentsDisabledChoice, allowKeeping: allowKeepingChoice,
                                  soundExtractionChoice: soundExtractionChoice)
    }

    /// L'état à écrire — `nil` hors du meuble : l'atelier tient son propre
    /// brouillon, et une humeur n'est ni une story, ni un post, ni un réel.
    func autosaveState() -> ComposerAutosaveState? {
        guard mountedSurface == .document, selectedFormat != .status else { return nil }
        return composedAutosaveState()
    }

    /// Ce que le meuble tient, quelle que soit la surface montée : la question
    /// de fermeture y lit la matière (`ComposerCloseGuard`).
    func composedAutosaveState() -> ComposerAutosaveState {
        ComposerAutosaveState(
            format: selectedFormat,
            text: documentText,
            background: documentBackground,
            visibility: composerVisibility.rawValue,
            visibilityUserIds: composerVisibilityUserIds,
            language: documentLanguage,
            location: documentLocation,
            references: composerReferences,
            editingPostId: viewModel.editingPostId,
            slides: viewModel.slides,
            currentSlideIndex: viewModel.currentSlideIndex,
            porters: mediaPorterStore.porters,
            images: viewModel.loadedImages,
            slideImages: viewModel.slideImages,
            videos: viewModel.loadedVideoURLs,
            audios: viewModel.loadedAudioURLs,
            stickerAnimations: viewModel.loadedStickerAnimations,
            adoptedLocalMedia: viewModel.adoptedLocalMedia,
            publishChoice: authorPublishChoice, commentsDisabled: commentsDisabledChoice, allowKeeping: allowKeepingChoice,
            soundExtractionChoice: soundExtractionChoice
        )
    }

    /// Seul le choix de l'AUTEUR voyage dans le brouillon : la bascule
    /// post → réel (#8793) se recalcule depuis la scène relue.
    var authorPublishChoice: ComposerPublishChoice? {
        reelAutoSwitch.authorChose ? formatState.choice : nil
    }

    /// Le compte ET l'environnement courants : un brouillon n'est jamais relu
    /// sous un autre couple que celui qui l'a écrit.
    var autosaveAccount: ComposerAutosaveAccount? {
        ComposerAutosaveAccount(userId: AuthManager.shared.currentUser?.id,
                                serverOrigin: MeeshyConfig.shared.persistedServerOrigin)
    }

    func bindAutosave() {
        bindStoredDraft()
        guard let restored = autosave.bind(account: autosaveAccount, opening: autosaveOpening) else { return }
        guard let state = ComposerAutosaveCodec.state(from: restored) else {
            autosave.abandonRestoredDraft()
            return
        }
        applyAutosaved(state)
    }

    /// Les porteurs d'abord, la scène ensuite : `syncPostMediaIntoSlides`
    /// relit `mediaRoleByURL` au changement de `documentLocalMedia`, et un
    /// média qu'il n'y trouverait pas serait posé une seconde fois.
    func applyAutosaved(_ state: ComposerAutosaveState) {
        mediaPorterStore.porters = state.porters
        viewModel.restoreAutosavedComposition(slides: state.slides,
                                              currentSlideIndex: state.currentSlideIndex,
                                              slideImages: state.slideImages,
                                              images: state.images,
                                              videoURLs: state.videos,
                                              audioURLs: state.audios,
                                              stickerAnimations: state.stickerAnimations)
        documentText = state.text
        documentBackground = state.background
        composerVisibility = PostVisibility(served: state.visibility)
        composerVisibilityUserIds = state.visibilityUserIds
        documentLanguage = state.language
        documentLocation = state.location
        composerReferences = state.references
        // Le format d'OUVERTURE n'est pas rendu : aucun écrivain, et la surface
        // ne bouge pas sous les doigts de l'auteur. Ce qu'il avait ARMÉ (#6502) —
        // format, disposition — revient (#9419) : aucune bascule ne l'écrase.
        if let choix = state.publishChoice { chooseArmedPublish(choix) }
        commentsDisabledChoice = state.commentsDisabled
        allowKeepingChoice = ComposerKeepingPermission.restored(state.allowKeeping)
        soundExtractionChoice = state.soundExtractionChoice
    }

    func scheduleAutosave() {
        autosave.schedule { autosaveState() }
        storedDraft.schedule { storedDraftFrame }
    }

    func flushAutosave() {
        autosave.flushNow { autosaveState() }
        storedDraft.flush { storedDraftFrame }
    }

    /// Appelé par les deux sites où la publication est ACCEPTÉE (socle).
    func discardAutosavedDraft() {
        autosave.discard()
        storedDraft.stopWriting()
    }
    func handOverAutosavedDraft() {
        autosave.handOver(to: ComposerPublicationHandoff.take()) { autosaveState() }
        storedDraft.stopWriting()
    }

    /// Le brouillon de « Mes stories » repris ou l'édition d'une story
    /// (#15629) : la scène du meuble le relit et l'écrit, sans atelier.
    func bindStoredDraft() {
        let garde = ComposerStoredDraftScope.keepsStoredDraft(adoptsDraft: viewModel.isAdoptedDraftSession,
                                                               hydration: hydration)
        guard let repris = storedDraft.bind(viewModel, keeps: garde) else { return }
        let audience = ComposerStoredDraftScope.restoredAudience(repris)
        composerVisibility = audience.visibility
        composerVisibilityUserIds = audience.userIds
        if let langue = repris.originalLanguage { documentLanguage = langue }
    }

    var storedDraftFrame: StoryStoredDraftFrame {
        StoryStoredDraftFrame(visibility: composerVisibility.rawValue,
                              visibilityUserIds: composerVisibilityUserIds,
                              originalLanguage: documentLanguage)
    }

    func withComposerAutosave<Content: View>(_ content: Content) -> some View {
        content
            .onAppear { bindAutosave() }
            .onReceive(viewModel.objectWillChange) { _ in scheduleAutosave() }
            .onReceive(mediaPorterStore.objectWillChange) { _ in scheduleAutosave() }
            .adaptiveOnChange(of: autosaveSignature) { _, _ in scheduleAutosave() }
            // Tuer l'app passe par l'arrière-plan : c'est la dernière fenêtre
            // où l'écriture n'attend pas l'accalmie.
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
                flushAutosave()
                autosave.waitForPendingWrites()
            }
            .onDisappear { flushAutosave() }
            .closesForConversationOpening(.composer, answer: { conversationOpeningYield }, close: {
                flushAutosave()
                onDismiss()
            })
    }

    /// Une conversation qui s'ouvre ne referme le meuble que s'il sait rendre
    /// ce qu'il tient (#10539) : la porte vierge, dont le brouillon s'écrit à la
    /// fermeture et se relit à la réouverture — et le brouillon REPRIS ou
    /// l'édition d'une story, que `ComposerStoredDraftKeeper` écrit au même
    /// `flushAutosave()` (#10543, #15629). Toute autre porte — une graine du
    /// meuble — RETIENT : rien ne se perd, et la conversation s'ouvre quand
    /// l'auteur a fini.
    var conversationOpeningYield: PresentedSurfaceYield {
        ComposerConversationYield.decide(autosaveOpening, keepsStoredDraft: storedDraft.keepsDraft)
    }
}

nonisolated enum ComposerConversationYield {
    static func decide(_ opening: ComposerAutosaveOpening,
                       keepsStoredDraft: Bool = false) -> PresentedSurfaceYield {
        opening == .restores || keepsStoredDraft ? .closes : .retains
    }
}
