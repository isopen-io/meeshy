import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

extension KernelIncoming {
    /// Un média de Meeshy à garder (N15, #22453) : son nom d'origine, son type,
    /// la catégorie qui s'en déduit. Les octets restent en mémoire jusqu'au
    /// chiffrement : rien n'est réécrit sur disque.
    static func fromConversation(_ data: Data, request: MediaSaveRequest, fileExtension: String, at date: Date) -> KernelIncoming {
        let mime = request.mimeType
            ?? UTType(filenameExtension: fileExtension)?.preferredMIMEType
            ?? "application/octet-stream"
        let name = request.suggestedFileName
            ?? KernelIncomingName.libraryItem(mimeType: mime, fileExtension: fileExtension, at: date, taken: [])
        return KernelIncoming(data: data, name: name, mimeType: mime, category: KernelCategory.inferred(fromMimeType: mime),
                              thumbnail: KernelThumbnail.make(from: data, mimeType: mime),
                              source: request.origin == .composed ? "publication" : "conversation")
    }
}

/// G6 — la feuille « Ajouter au Kernel » : la catégorie déduite et modifiable,
/// le pavé du code si le Kernel est fermé, puis « Chiffrer et garder ». La
/// fermer, c'est SORTIR du Kernel : clés effacées, session révoquée.
struct KernelKeepSheet: View {
    @State var incoming: KernelIncoming
    @StateObject private var model = KernelVaultModel()
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                header
                categories
                if model.isOpen {
                    keepButton
                } else {
                    KernelRootView(model: model, onLeave: { dismiss() })
                }
                Spacer(minLength: 0)
                Text(String(localized: "kernel.keep.footer", defaultValue: "Chiffré sur ton téléphone avant l'envoi. L'original reste dans la conversation."))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(MeeshySpacing.xl)
            .navigationTitle(MessageActionVerb.keepInKernel.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                }
            }
        }
        .adaptiveOnChange(of: scenePhase) { _, phase in model.scenePhaseChanged(phase) }
        .modifier(KernelPrivacyShield())
        .onDisappear { model.leave() }
    }

    private var header: some View {
        HStack(spacing: MeeshySpacing.md) {
            Group {
                if let thumb = incoming.thumbnail.flatMap(UIImage.init(data:)) {
                    Image(uiImage: thumb).resizable().scaledToFill()
                } else {
                    Image(systemName: KernelCategoryLabel.icon(incoming.category)).font(.title2).foregroundStyle(MeeshyColors.indigo400)
                }
            }
            .frame(width: 56, height: 56)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
            .accessibilityHidden(true)
            Text(incoming.name).font(.subheadline.weight(.medium)).lineLimit(2)
        }
    }

    private var categories: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "kernel.keep.fileIn", defaultValue: "Ranger dans")).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            Picker(String(localized: "kernel.keep.fileIn", defaultValue: "Ranger dans"), selection: $incoming.category) {
                ForEach(KernelCategory.allCases) { Text(KernelCategoryLabel.title($0)).tag($0) }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("kernel.keep.category")
        }
    }

    private var keepButton: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            MeeshyButton(String(localized: "kernel.add.save", defaultValue: "Chiffrer et garder"), systemImage: MessageActionVerb.keepInKernel.symbol, width: .fill, isPending: model.isWorking) {
                Task { await keep() }
            }
            .accessibilityIdentifier("kernel.keep.confirm")
            if let failure {
                Text(failure).font(.footnote).foregroundStyle(MeeshyColors.error)
            }
        }
    }

    /// Gardé : la feuille se ferme et le toast dit où. Refusé : la feuille
    /// reste, l'échec se dit, on peut réessayer.
    private func keep() async {
        failure = nil
        let category = incoming.category
        guard await model.add(incoming) else {
            HapticFeedback.error()
            failure = model.lastError ?? KernelVaultModel.message(for: KernelServiceError.unavailable)
            return
        }
        HapticFeedback.success()
        FeedbackToastManager.shared.showSuccess(KernelKeepCopy.kept(in: category))
        dismiss()
    }
}

/// **« Ajouter au Kernel » dans un « ⋯ » de plein écran** (#22453) — sous
/// « Enregistrer », par le même portillon ; absent sur une pièce protégée, une
/// scène composée (sans requête) ou quand le Kernel n'est pas disponible.
struct KernelKeepMenuEntry: View {
    let request: MediaSaveRequest?
    let attachment: MessageAttachment?
    let coordinator: MediaSaveCoordinator

    static func offers(request: MediaSaveRequest?, attachment: MessageAttachment?, kernelAvailable: Bool) -> Bool {
        guard request != nil, let attachment, !ComposableAttachment.isProtected(attachment) else { return false }
        return kernelAvailable
    }

    var body: some View {
        if let request, Self.offers(request: request, attachment: attachment, kernelAvailable: KernelEntryAvailability.offersKeep()),
           coordinator.mayLeave(request.attachmentId) {
            Button {
                HapticFeedback.light()
                Task { await coordinator.keepInKernel(request) }
            } label: {
                Label(MessageActionVerb.keepInKernel.label, systemImage: MessageActionVerb.keepInKernel.symbol)
            }
            .accessibilityLabel(MessageActionVerb.keepInKernel.label)
        }
    }
}

/// « Ajouter au Kernel » d'un menu de publication (G4) : absent sans action.
struct KernelKeepMenuButton: View {
    let action: (() -> Void)?

    var body: some View {
        if let action {
            Button(action: action) {
                Label(MessageActionVerb.keepInKernel.label, systemImage: MessageActionVerb.keepInKernel.symbol)
            }
            .accessibilityLabel(MessageActionVerb.keepInKernel.label)
        }
    }
}

enum KernelKeepCopy {
    static func kept(in category: KernelCategory) -> String {
        String(localized: "kernel.keep.done", defaultValue: "Gardé dans \(KernelCategoryLabel.title(category))")
    }
}
