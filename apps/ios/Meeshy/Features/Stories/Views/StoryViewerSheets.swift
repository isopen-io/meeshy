import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les feuilles et couvertures que le lecteur de story présente PAR-DESSUS sa
/// propre scène : spectateurs, « Enregistrer » (rendu puis feuille du système),
/// partage unique, lieu plein écran.
///
/// Un `ViewModifier` plutôt qu'une chaîne dans `body` : la présentation est une
/// responsabilité à part, et c'est elle — pas le lecteur — qui lit les deux
/// objets d'environnement qu'elle exige. Une feuille ouvre sa propre hiérarchie
/// de présentation : les `EnvironmentObject` du `fullScreenCover` parent n'y
/// sont PAS hérités automatiquement, d'où leur lecture ICI, là où les feuilles
/// sont déclarées (évite le crash `EnvironmentObject error` qui frappait au
/// tap du bouton de partage d'une story).
struct StoryViewerSheets: ViewModifier {
    @Environment(\.routerCommands) private var router
    /// « Modifier dans le studio » de la feuille Meeshy (#12644) : la même porte
    /// que « Composer » du menu « … » et du rail.
    @Environment(\.meeshyComposeSeedRequest) private var demanderComposer: ((ComposerSeedTarget) -> Void)?
    @EnvironmentObject private var statusViewModel: StatusViewModel

    let currentStory: StoryItem?
    let currentGroup: StoryGroup?
    @Binding var showViewersSheet: Bool
    /// « Enregistrer » du menu « … » (#22722) : vrai de la demande jusqu'à la
    /// fermeture de la feuille du système, ou jusqu'à l'annulation du rendu.
    @Binding var storySaveRequested: Bool
    @Binding var sharedContentWrapper: SharedContentWrapper?
    @Binding var readerFullscreenPlace: StoryReaderPlaceWrapper?
    @Binding var selectedProfileUser: ProfileSheetUser?
    /// Le rendu de « Enregistrer » : son anneau est celui du rail, annulable
    /// (`StoryPhotoSaveService`) — le même job que « Mes stories ».
    @ObservedObject var saveService: StoryPhotoSaveService
    let resumeTimer: () -> Void

    // Deferred profile open from the viewers sheet: set when a viewer row is
    // tapped, consumed in the viewers sheet's `onDismiss` so the profile sheet
    // presents cleanly after the viewers sheet closes (avoids stacking two
    // sheets and reaching the Router across the sheet boundary).
    @State private var pendingViewerProfile: ProfileSheetUser?
    /// Le studio demandé depuis la feuille Meeshy : il s'ouvre une fois la
    /// feuille REFERMÉE — deux présentations ne se chevauchent pas — et la story
    /// reste en pause jusque-là.
    @State private var pendingComposeTarget: ComposerSeedTarget?
    /// La story dont le rendu est en vol pour la feuille du système.
    @State private var savingStoryId: String?
    /// « Ajouter au Kernel » (#22451, G4) : une story est une publication, son
    /// portillon est ouvert comme celui d'« Enregistrer ».
    @StateObject private var kernelKeep = MediaSaveCoordinator(exitGate: .open)

    /// La story reste en pause jusqu'à la fin du geste : feuille refermée,
    /// ou échec dit sans feuille.
    private func keepInKernel(_ offer: StoryKernelOffer) {
        Task {
            await KernelRenderedKeep.keep(offer, coordinator: kernelKeep, service: saveService)
            if kernelKeep.kernelBatch == nil { resumeTimer() }
        }
    }

    /// La graine du studio pour la story COURANTE — `nil` quand la slide ne se
    /// recrée pas, et la feuille n'offre alors pas le studio (loi 4).
    private func composeCurrentStory() -> (() -> Void)? {
        guard demanderComposer != nil, let story = currentStory,
              let cible = ComposerSeedTarget(
                  story: story,
                  // Défaut de COMPOSITION (langue proposée au composer, repli « fr ») — pas une lecture (#11832).
                  preferredLanguages: AuthManager.shared.currentUser?.preferredContentLanguages ?? []
              ) else { return nil }
        return { pendingComposeTarget = cible }
    }

    /// « Enregistrer » (#22722) : la story rendue dans la langue par défaut, avec
    /// son prélude et son générique de fin — puis la feuille du système, tout
    /// de suite, sans feuille intermédiaire.
    private func startSave() {
        guard let story = currentStory else { return endSave() }
        savingStoryId = story.id
        saveService.renderForSharing(story: story, author: currentGroup.map { StoryExportAuthor.served(from: $0) })
        if saveService.progress(for: story.id) == nil, saveService.renderedShare == nil { endSave() }
    }

    private func endSave() {
        savingStoryId = nil
        guard storySaveRequested else { return }
        storySaveRequested = false
        resumeTimer()
    }

    /// « Enregistrer » de la feuille Meeshy (#22723) : la story habillée —
    /// prélude, générique de fin — rangée dans Photos sous l'anneau du rail.
    private func saveCurrentStory() -> (() -> Void)? {
        guard let story = currentStory else { return nil }
        let author = currentGroup.map { StoryExportAuthor.served(from: $0) }
        return { saveService.save(story: story, author: author) }
    }

    func body(content: Content) -> some View {
        content
        .environment(\.storyKernelKeep, { keepInKernel($0) })
        .mediaSaveFlow(kernelKeep)
        .adaptiveOnChange(of: kernelKeep.kernelBatch?.id) { previous, current in
            if previous != nil, current == nil { resumeTimer() }
        }
        .sheet(isPresented: $showViewersSheet, onDismiss: {
            resumeTimer()
            if let pending = pendingViewerProfile {
                pendingViewerProfile = nil
                selectedProfileUser = pending
            }
        }) {
            if let story = currentStory {
                StoryViewersSheet(
                    story: story,
                    accentColor: Color(hex: currentGroup?.avatarColor ?? MeeshyColors.brandPrimaryHex),
                    statusViewModel: statusViewModel,
                    onOpenProfile: { viewer in
                        pendingViewerProfile = ProfileSheetUser(username: viewer.username)
                        showViewersSheet = false
                    }
                )
            }
        }
        .adaptiveOnChange(of: storySaveRequested) { _, requested in
            guard requested else { return }
            startSave()
        }
        .onReceive(saveService.$jobs) { jobs in
            // Rendu annulé à l'anneau, ou échoué (son toast est posé) : la
            // demande retombe sans feuille.
            guard let id = savingStoryId, jobs[id] == nil, saveService.renderedShare == nil else { return }
            endSave()
        }
        .sheet(item: Binding(get: { saveService.renderedShare }, set: { _ in }), onDismiss: {
            saveService.finishSharing()
            endSave()
        }) { rendered in
            ShareSheet(activityItems: [rendered.url])
        }
        .sheet(item: $sharedContentWrapper, onDismiss: {
            guard let cible = pendingComposeTarget, let demanderComposer else { return resumeTimer() }
            pendingComposeTarget = nil
            demanderComposer(cible)
        }) { wrapper in
            if let outgoing = wrapper.outgoing {
                // « Partager » (menu « ⋯ », #14311) : la feuille du SYSTÈME.
                ShareSheet(activityItems: outgoing.activityItems)
            } else {
                ShareSheetView(
                    subject: wrapper.subject,
                    actions: ShareSheetHostActions(
                        onOpenConversation: { router.navigateToConversation($0) },
                        onCompose: composeCurrentStory(),
                        onSave: saveCurrentStory()
                    ),
                    onDismiss: { sharedContentWrapper = nil }
                )
                .presentationDetents([.medium, .large] as Set<PresentationDetent>)
                .presentationDragIndicator(.visible)
            }
        }
        .fullScreenCover(item: $readerFullscreenPlace, onDismiss: { resumeTimer() }) { wrapper in
            // Tap d'une pastille de lieu (Layer 6.6) : la story est déjà en
            // pause (`pauseTimer()` au tap), la carte plein écran offre
            // « Ouvrir dans Plans » / « Itinéraire » — même surface que la
            // bulle de message (`LocationPlaceMapScreen`).
            LocationPlaceMapScreen(
                latitude: wrapper.place.latitude,
                longitude: wrapper.place.longitude,
                placeName: wrapper.place.name,
                address: wrapper.place.address,
                accentColor: currentGroup?.avatarColor ?? MeeshyColors.brandPrimaryHex,
                senderName: currentGroup?.username
            ).closesForConversationOpening(.place)
        }
    }
}

/// L'en-tête DEMANDE « Ajouter au Kernel » ; le lecteur garde. `nil` hors du
/// lecteur : l'entrée n'existe pas.
private struct StoryKernelKeepKey: EnvironmentKey {
    static let defaultValue: ((StoryKernelOffer) -> Void)? = nil
}

extension EnvironmentValues {
    var storyKernelKeep: ((StoryKernelOffer) -> Void)? {
        get { self[StoryKernelKeepKey.self] }
        set { self[StoryKernelKeepKey.self] = newValue }
    }
}
