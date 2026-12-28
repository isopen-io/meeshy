import MeeshySDK
import SwiftUI
import UniformTypeIdentifiers

/// **« Ajouter au Kernel » d'une pièce en attente, hors de la conversation** (#23134) : l'hôte le DIT par l'environnement,
/// la tuile et la puce le lisent. Un hôte muet n'offre rien : c'est ainsi que la feuille d'un invité
/// (`GuestAttachmentSheet`) reste sans Kernel — le coffre est celui d'un compte.
struct KernelPieceKeep {
    var isOffered = false
    var keep: @MainActor (KernelLocalFile) -> Void = { _ in }

    /// `nil` : l'entrée est absente du menu.
    func action(for file: KernelLocalFile?) -> (() -> Void)? {
        guard isOffered, let file else { return nil }
        return { keep(file) }
    }
}

private struct KernelPieceKeepKey: EnvironmentKey {
    static let defaultValue = KernelPieceKeep()
}

extension EnvironmentValues {
    var kernelPieceKeep: KernelPieceKeep {
        get { self[KernelPieceKeepKey.self] }
        set { self[KernelPieceKeepKey.self] = newValue }
    }
}

/// Ce que les pièces en attente demandent au Kernel : s'offre-t-il ici, et quel coffre leur feuille ouvre.
struct KernelPendingDesk {
    var isOffered: @MainActor () -> Bool = { KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered) }
    var vault: @MainActor () -> KernelVaultModel = { KernelVaultModel() }
}

private struct KernelPendingDeskKey: EnvironmentKey {
    static let defaultValue = KernelPendingDesk()
}

extension EnvironmentValues {
    var kernelPendingDesk: KernelPendingDesk {
        get { self[KernelPendingDeskKey.self] }
        set { self[KernelPendingDeskKey.self] = newValue }
    }
}

/// L'hôte d'une zone de pièces en attente : l'offre, et la feuille G6 qu'elle ouvre. Une fois par hôte.
struct KernelPendingPiecesHost: ViewModifier {
    @Environment(\.kernelPendingDesk) private var desk
    @State private var files: [KernelLocalFile]?

    func body(content: Content) -> some View {
        content
            .environment(\.kernelPieceKeep, KernelPieceKeep(isOffered: desk.isOffered(), keep: { files = [$0] }))
            .modifier(KernelLocalKeepPort(files: $files))
    }
}

/// L'appui long d'une pièce qui n'a pas d'autre menu ; sans offre, la vue reste telle quelle.
struct KernelPieceKeepMenu: ViewModifier {
    let file: KernelLocalFile?
    @Environment(\.kernelPieceKeep) private var pieceKeep

    func body(content: Content) -> some View {
        if let action = pieceKeep.action(for: file) {
            content.contextMenu { KernelKeepMenuButton(action: action) }
        } else {
            content
        }
    }
}

/// Le même geste dans les actions de VoiceOver, posé sur l'élément qui NOMME la pièce.
struct KernelPieceKeepVoice: ViewModifier {
    let file: KernelLocalFile?
    @Environment(\.kernelPieceKeep) private var pieceKeep

    func body(content: Content) -> some View {
        content.modifier(KernelKeepVoice(action: pieceKeep.action(for: file)))
    }
}

/// « Ajouter au Kernel » dans les actions de VoiceOver d'un élément ; `nil` : rien.
struct KernelKeepVoice: ViewModifier {
    let action: (() -> Void)?

    func body(content: Content) -> some View {
        if let action {
            content.accessibilityAction(named: MessageActionVerb.keepInKernel.label, action)
        } else {
            content
        }
    }
}

extension ComposerAttachment {
    /// Le fichier que le Kernel garderait ; `nil` pour un lieu, un sticker, ou une pièce encore en préparation. Un nom
    /// affiché (« Photo ») n'est pas un nom de fichier : la pièce est alors nommée d'après son type et l'heure.
    var kernelFile: KernelLocalFile? {
        guard type != .location, sticker == nil, let url, url.isFileURL else { return nil }
        let isFileName = type == .file || !(name as NSString).pathExtension.isEmpty
        return KernelLocalFile(url: url, name: isFileName ? name : "",
                               mimeType: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType)
    }
}

extension AudioPostStatusCard {
    /// Le son enregistré ou importé ici. Un son emprunté à la bibliothèque est à quelqu'un d'autre : il ne se garde pas.
    static func kernelFile(ofSoundAt url: URL?, mimeType: String, isBorrowed: Bool) -> KernelLocalFile? {
        guard let url, !isBorrowed else { return nil }
        return KernelLocalFile(url: url, name: "", mimeType: mimeType)
    }
}
