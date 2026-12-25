import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Modifier hôte du flux « Enregistrer en local »

/// LE composant unique de sauvegarde locale : quel que soit le type
/// (image, son, vidéo, document), il présente la même sheet de destinations
/// (Photos quand applicable / Fichiers avec choix du dossier / Partager),
/// puis le picker d'export ou la share sheet, et surface l'issue via
/// `FeedbackToastManager` (feedback d'action locale — jamais
/// `NotificationToastManager`).
struct MediaSaveFlowModifier: ViewModifier {
    @ObservedObject var coordinator: MediaSaveCoordinator
    var kernelModel: @MainActor () -> KernelVaultModel = { KernelVaultModel() }
    var keeper: KernelBackgroundKeep = .shared

    private struct StagedFile: Identifiable {
        let url: URL
        var id: String { url.absoluteString }
    }

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                Text(NSLocalizedString("media.save.title", value: "Enregistrer", comment: "Title of the unified save destination sheet")),
                isPresented: Binding(
                    get: { coordinator.pendingRequest != nil },
                    set: { presented in if !presented { coordinator.cancel() } }
                ),
                titleVisibility: .visible
            ) {
                ForEach(coordinator.pendingRequest?.destinations ?? [], id: \.self) { destination in
                    Button {
                        // Capture SYNCHRONE au tap : la fermeture du dialog vide
                        // `pendingRequest` (binding `cancel()`) avant que ce
                        // `Task` async ne tourne. On fige donc la requête ici,
                        // pendant que `pendingRequest` est encore renseignée.
                        let request = coordinator.pendingRequest
                        Task { await coordinator.pick(destination, request: request) }
                    } label: {
                        Label(destination.label, systemImage: destination.sfSymbolName)
                    }
                }
                Button(NSLocalizedString("common.cancel", value: "Annuler", comment: ""), role: .cancel) {
                    coordinator.cancel()
                }
            }
            .sheet(item: Binding(
                get: { coordinator.exportURL.map(StagedFile.init(url:)) },
                set: { staged in if staged == nil { coordinator.reportExportCancelled() } }
            )) { staged in
                DocumentExportPicker(
                    url: staged.url,
                    onExported: { coordinator.reportExportCompleted() },
                    onCancelled: { coordinator.reportExportCancelled() }
                )
                .ignoresSafeArea()
            }
            .sheet(item: Binding(
                get: { coordinator.shareURL.map(StagedFile.init(url:)) },
                set: { staged in if staged == nil { coordinator.shareURL = nil } }
            )) { staged in
                ShareSheet(activityItems: [staged.url])
                    .ignoresSafeArea()
            }
            .modifier(KernelKeepFlowModifier(coordinator: coordinator, model: kernelModel, keeper: keeper))
            .modifier(AlreadyInPhoneFlowModifier(coordinator: coordinator))
            .overlay(alignment: .center) {
                // Préparer un média marqué n'est pas instantané : graver le
                // filigrane dans une vidéo la ré-encode. Sans cet indicateur,
                // l'app resterait muette entre le tap et le toast — l'utilisateur
                // croirait que rien ne s'est passé et retaperait.
                if coordinator.isProcessing {
                    MediaSavePreparingIndicator()
                        .transition(.opacity)
                }
            }
            .animation(.easeInOut(duration: 0.2), value: coordinator.isProcessing)
            .adaptiveOnChange(of: coordinator.lastOutcome) { _, outcome in
                switch outcome {
                case .saved(let destination):
                    FeedbackToastManager.shared.showSuccess(savedMessage(for: destination))
                case .alreadyInPhotoLibrary:
                    break
                case .failed(let message):
                    FeedbackToastManager.shared.showError(message)
                case nil:
                    break
                }
            }
    }

    private func savedMessage(for destination: MediaSaveDestination) -> String {
        switch destination {
        case .photoLibrary:
            return NSLocalizedString("media.save.done.photos", value: "Enregistré dans Photos", comment: "")
        case .files:
            return NSLocalizedString("media.save.done.files", value: "Enregistré dans Fichiers", comment: "")
        case .share:
            return NSLocalizedString("media.save.done.share", value: "Partagé", comment: "")
        }
    }
}

// MARK: - « Ajouter au Kernel »

/// « Ajouter au Kernel » (#22453, #22451) : la feuille G6 tient son propre
/// modèle du coffre — la fermer verrouille le Kernel —, et une publication à
/// plusieurs médias demande d'abord ce qu'on garde.
private struct KernelKeepFlowModifier: ViewModifier {
    @ObservedObject var coordinator: MediaSaveCoordinator
    let model: @MainActor () -> KernelVaultModel
    let keeper: KernelBackgroundKeep
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content
            .sheet(item: $coordinator.kernelBatch) { batch in
                KernelKeepSheet(batch: batch, model: model(), keeper: keeper,
                                isStillAsked: { [weak coordinator] in coordinator?.kernelBatch?.id == batch.id })
                    .preferredColorScheme(colorScheme)
            }
            // G4 (#22451) : une publication à plusieurs médias demande d'abord
            // ce qu'on garde — toute la publication, ou le média affiché.
            .confirmationDialog(
                Text(KernelKeepCopy.choiceTitle),
                isPresented: Binding(
                    get: { coordinator.pendingKernelChoice != nil },
                    set: { presented in if !presented { coordinator.pendingKernelChoice = nil } }
                ),
                titleVisibility: .visible,
                presenting: coordinator.pendingKernelChoice
            ) { keep in
                Button(KernelKeepCopy.wholePublication(count: keep.whole.count)) {
                    Task { await coordinator.keepInKernel(choice: .whole, of: keep) }
                }
                if let position = keep.shownPosition {
                    Button(KernelKeepCopy.shownMedia(position: position, of: keep.whole.count)) {
                        Task { await coordinator.keepInKernel(choice: .shown, of: keep) }
                    }
                }
                Button(NSLocalizedString("common.cancel", value: "Annuler", comment: ""), role: .cancel) {
                    coordinator.pendingKernelChoice = nil
                }
            }
    }
}

// MARK: - Indicateur de préparation

/// Pastille de patience affichée pendant la résolution + le marquage du média.
/// Volontairement passive : l'opération n'est pas annulable (le ré-encodage
/// d'`AVAssetExportSession` a déjà commencé), donc rien de tappable ici — un
/// bouton qui ne fait rien ment plus qu'il n'aide.
private struct MediaSavePreparingIndicator: View {
    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            ProgressView()
                .progressViewStyle(.circular)
                .tint(.white)
            Text(NSLocalizedString("media.save.preparing", value: "Préparation…", comment: "Shown while the media is being resolved and watermarked before saving"))
                .font(.subheadline.weight(.medium))
                .foregroundStyle(MeeshyColors.mediaChromeForeground)
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.mdPlus)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .stroke(Color.white.opacity(MeeshyOpacity.light), lineWidth: 1)
        )
        .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 18, y: 8)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(NSLocalizedString("media.save.preparing", value: "Préparation…", comment: ""))
    }
}

extension View {
    /// Attache le flux unifié « Enregistrer en local » à un écran hôte.
    /// Déclencher via `coordinator.requestSave(MediaSaveRequest(...))`.
    func mediaSaveFlow(_ coordinator: MediaSaveCoordinator) -> some View {
        modifier(MediaSaveFlowModifier(coordinator: coordinator))
    }
}

extension View {
    /// Pose le portillon de sortie des visionneuses d'après les messages
    /// PORTEURS de leurs pièces (#9573). Sans porteur connu — une surface hors
    /// conversation — le portillon de l'hôte reste tel quel.
    @ViewBuilder
    func mediaExitGate(carriers: [Message]) -> some View {
        if carriers.isEmpty {
            self
        } else {
            contentExitGate(MessageExitOffer.mediaExitGate(for: carriers))
        }
    }
}

// MARK: - Wrapper de présentation fullscreen

/// Enveloppe le CONTENU d'une présentation fullscreen (cover/sheet) avec le
/// flux unifié « Enregistrer ». Le coordinateur vit DANS la présentation :
/// le confirmationDialog peut donc s'afficher par-dessus le viewer — un
/// dialog attaché SOUS un fullScreenCover ne se présente pas (SwiftUI iOS 16).
/// Créé uniquement quand le fullscreen s'ouvre — aucun coût par cellule.
struct SavableMediaFullscreen<Content: View>: View {
    let attachment: MessageAttachment
    @ViewBuilder let content: (_ requestSave: @escaping () -> Void) -> Content

    @StateObject private var saveCoordinator = MediaSaveCoordinator()
    /// Le portillon de sortie posé par l'hôte (#9573) — second verrou : le
    /// bouton n'est déjà pas rendu par la visionneuse, la requête ne part pas.
    @Environment(\.contentExitGate) private var exitGate

    var body: some View {
        content(requestSave)
            .mediaSaveFlow(saveCoordinator)
    }

    private func requestSave() {
        saveCoordinator.exitGate = exitGate
        guard exitGate.mayLeave(attachment.id) else { return }
        saveCoordinator.save(MediaSaveRequest(
            kind: attachment.kind,
            origin: .transmitted,
            remoteURLString: attachment.fileUrl.isEmpty ? (attachment.thumbnailUrl ?? "") : attachment.fileUrl,
            suggestedFileName: attachment.originalName.isEmpty ? nil : attachment.originalName,
            attachmentId: attachment.id.isEmpty ? nil : attachment.id,
            thumbnailURLString: attachment.thumbnailUrl
        ))
    }
}

// MARK: - Export picker (Fichiers — l'utilisateur choisit le dossier)

/// `UIDocumentPickerViewController(forExporting:)` en mode COPY : le fichier
/// stagé reste en place (nettoyé par le cycle de vie du dossier temporaire),
/// l'utilisateur choisit librement la destination (iCloud Drive, Sur mon
/// iPhone, providers tiers) — indépendant de `UIFileSharingEnabled`.
private struct DocumentExportPicker: UIViewControllerRepresentable {
    let url: URL
    let onExported: () -> Void
    let onCancelled: () -> Void

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        picker.delegate = context.coordinator
        picker.shouldShowFileExtensions = true
        return picker
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onExported: onExported, onCancelled: onCancelled)
    }

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
        private let onExported: () -> Void
        private let onCancelled: () -> Void

        init(onExported: @escaping () -> Void, onCancelled: @escaping () -> Void) {
            self.onExported = onExported
            self.onCancelled = onCancelled
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            onExported()
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            onCancelled()
        }
    }
}

// Le partage passe par `ShareSheet` (`ConversationMediaViews.swift`), pont
// unique vers `UIActivityViewController` : ce fichier en portait une copie
// strictement identique à un paramètre près.
