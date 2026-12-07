import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

/// **D'où vient ce qu'on garde** (G4, G6) — DÉCLARÉ par le site appelant,
/// jamais déduit de l'origine qui décide de la marque : une scène composée
/// gardée depuis une conversation reste une pièce de conversation.
enum KernelKeepSource: String {
    case conversation
    case publication

    init(incomingSource: String?) {
        self = incomingSource.flatMap(Self.init(rawValue:)) ?? .conversation
    }

    /// La note de pied de la feuille : où reste l'original.
    var footer: String {
        switch self {
        case .conversation:
            String(localized: "kernel.keep.footer", defaultValue: "Chiffré sur ton téléphone avant l'envoi. L'original reste dans la conversation.")
        case .publication:
            String(localized: "kernel.keep.footer.publication", defaultValue: "Chiffré sur ton téléphone avant l'envoi. L'original reste dans la publication.")
        }
    }
}

extension KernelIncoming {
    /// Un média de Meeshy à garder (N15, #22453) : son nom d'origine, son type,
    /// la catégorie qui s'en déduit. Les octets restent en mémoire jusqu'au
    /// chiffrement : rien n'est réécrit sur disque. Sans type MIME ni extension
    /// (l'URL d'une publication), la nature du média range l'élément.
    static func fromConversation(_ data: Data, request: MediaSaveRequest, fileExtension: String,
                                 source: KernelKeepSource, at date: Date) -> KernelIncoming {
        let known = request.mimeType ?? UTType(filenameExtension: fileExtension)?.preferredMIMEType
        let mime = known ?? "application/octet-stream"
        let name = request.suggestedFileName
            ?? KernelIncomingName.libraryItem(mimeType: mime, fileExtension: fileExtension, at: date, taken: [])
        let category = known.map(KernelCategory.inferred(fromMimeType:)) ?? KernelCategory.inferred(fromKind: request.kind)
        return KernelIncoming(data: data, name: name, mimeType: mime, category: category,
                              thumbnail: KernelThumbnail.make(from: data, mimeType: mime),
                              source: source.rawValue)
    }
}

extension KernelCategory {
    static func inferred(fromKind kind: AttachmentKind) -> KernelCategory {
        switch kind {
        case .image: .image
        case .video: .video
        case .audio: .audio
        default: .document
        }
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
                Text(KernelKeepSource(incomingSource: incoming.source).footer)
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
/// scène composée (sans requête), pour un invité, ou quand le Kernel n'est pas
/// disponible.
struct KernelKeepMenuEntry: View {
    let request: MediaSaveRequest?
    let attachment: MessageAttachment?
    let coordinator: MediaSaveCoordinator
    @Environment(\.kernelKeep) private var keep

    static func offers(request: MediaSaveRequest?, attachment: MessageAttachment?, isRegistered: Bool, kernelAvailable: Bool) -> Bool {
        guard request != nil, let attachment, !ComposableAttachment.isProtected(attachment) else { return false }
        return KernelEntryAvailability.offersKeep(kernelAvailable: kernelAvailable, isRegistered: isRegistered)
    }

    var body: some View {
        if let request,
           Self.offers(request: request, attachment: attachment, isRegistered: keep.isRegistered,
                       kernelAvailable: KernelEntryAvailability.isAvailable()),
           coordinator.mayLeave(request.attachmentId) {
            Button {
                HapticFeedback.light()
                Task { await coordinator.keepInKernel(request, source: keep.source) }
            } label: {
                Label(MessageActionVerb.keepInKernel.label, systemImage: MessageActionVerb.keepInKernel.symbol)
            }
            .accessibilityLabel(MessageActionVerb.keepInKernel.label)
        }
    }
}

/// **Qui regarde un plein écran** (#22453) : un compte ou non — un invité n'a
/// pas de Kernel — et d'où viennent ses pièces, pour la note de la feuille.
/// L'hôte le DIT par l'environnement, à l'intérieur de son cover ; un hôte
/// muet n'offre pas « Ajouter au Kernel ».
struct KernelKeepContext: Equatable {
    var isRegistered = false
    var source: KernelKeepSource = .conversation

    @MainActor
    static func publication(isRegistered: Bool = KernelEntryAvailability.accountIsRegistered) -> KernelKeepContext {
        KernelKeepContext(isRegistered: isRegistered, source: .publication)
    }
}

private struct KernelKeepContextKey: EnvironmentKey {
    static let defaultValue = KernelKeepContext()
}

extension EnvironmentValues {
    var kernelKeep: KernelKeepContext {
        get { self[KernelKeepContextKey.self] }
        set { self[KernelKeepContextKey.self] = newValue }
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

    static var tooLarge: String {
        String(localized: "kernel.keep.tooLarge", defaultValue: "Ce fichier est trop volumineux pour le Kernel.")
    }
}
