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
    /// La photothèque de l'appareil : la Galerie du panneau (G5).
    case gallery = "camera-roll"
    /// Un fichier de l'appareil (#23117) : une pièce de la zone d'envoi (rendue
    /// par l'app Fichiers ou la photothèque) ou un fichier déjà passé par Meeshy.
    case files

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
        case .gallery:
            String(localized: "kernel.keep.footer.gallery", defaultValue: "Chiffré sur ton téléphone avant l'envoi. L'original reste dans ta photothèque.")
        case .files:
            String(localized: "kernel.keep.footer.files", defaultValue: "Chiffré sur ton téléphone avant l'envoi. L'original reste là où tu l'as pris.")
        }
    }
}

extension KernelIncoming {
    /// Un média de Meeshy à garder (N15, #22453) : son nom d'origine, son type,
    /// la catégorie qui s'en déduit. Les octets restent en mémoire jusqu'au
    /// chiffrement : rien n'est réécrit sur disque. Le type MIME se SCELLE dans
    /// le manifeste et le lecteur aiguille sur lui : sans type déclaré ni
    /// extension (l'URL d'une publication), les octets le disent, puis la
    /// nature du média — jamais « application/octet-stream » pour un média.
    static func fromConversation(_ data: Data, request: MediaSaveRequest, fileExtension: String,
                                 source: KernelKeepSource, at date: Date) -> KernelIncoming {
        keeping(data, kind: request.kind, declaredMimeType: request.mimeType, suggestedName: request.suggestedFileName,
                fileExtension: fileExtension, source: source, at: date)
    }

    /// Un média de la Galerie du panneau (G5, #22800), lu par PhotoKit : une
    /// photo en octets d'origine, une vidéo par sa copie temporaire.
    static func fromGallery(_ data: Data, kind: AttachmentKind, fileExtension: String, at date: Date) -> KernelIncoming {
        keeping(data, kind: kind, declaredMimeType: nil, suggestedName: nil, fileExtension: fileExtension, source: .gallery, at: date)
    }

    /// Un fichier de l'appareil (#23117) : son nom d'origine, son type déclaré, sinon celui de son extension,
    /// sinon celui que ses octets disent. Il se range dans la catégorie de son type, sans question.
    static func fromLocalFile(_ data: Data, file: KernelLocalFile, at date: Date) -> KernelIncoming {
        let ext = (file.name as NSString).pathExtension
        let declared = KernelLocalFile.telling(file.mimeType) ?? UTType(filenameExtension: ext)?.preferredMIMEType
        let mime = declared ?? KernelMimeSniffer.mimeType(of: data, kind: .other)
        return keeping(data, kind: mime.map(AttachmentKind.kernelKind(ofMimeType:)) ?? .other, declaredMimeType: mime,
                       suggestedName: file.name.isEmpty ? nil : file.name, fileExtension: ext, source: .files, at: date)
    }

    private static func keeping(_ data: Data, kind: AttachmentKind, declaredMimeType: String?, suggestedName: String?,
                                fileExtension: String, source: KernelKeepSource, at date: Date) -> KernelIncoming {
        let declared = declaredMimeType ?? UTType(filenameExtension: fileExtension)?.preferredMIMEType
        let resolved = declared ?? KernelMimeSniffer.mimeType(of: data, kind: kind) ?? KernelMimeSniffer.fallback(for: kind)
        let mime = resolved ?? "application/octet-stream"
        let ext = fileExtension.isEmpty ? (UTType(mimeType: mime)?.preferredFilenameExtension ?? "") : fileExtension
        let name = suggestedName
            ?? KernelIncomingName.libraryItem(mimeType: mime, fileExtension: ext, at: date, taken: [])
        let category = resolved.map(KernelCategory.inferred(fromMimeType:)) ?? KernelCategory.inferred(fromKind: kind)
        return KernelIncoming(data: data, name: name, mimeType: mime, category: category,
                              thumbnail: KernelThumbnail.make(from: data, mimeType: mime),
                              source: source.rawValue)
    }
}

/// Le type que les OCTETS déclarent par leur signature, quand ni la requête ni
/// l'URL n'en portent.
nonisolated enum KernelMimeSniffer {
    static func mimeType(of data: Data, kind: AttachmentKind) -> String? {
        let head = [UInt8](data.prefix(16))
        func has(_ signature: [UInt8], at offset: Int = 0) -> Bool {
            head.count >= offset + signature.count && Array(head[offset..<(offset + signature.count)]) == signature
        }
        func hasText(_ text: String, at offset: Int = 0) -> Bool { has(Array(text.utf8), at: offset) }
        if has([0xFF, 0xD8, 0xFF]) { return "image/jpeg" }
        if has([0x89, 0x50, 0x4E, 0x47]) { return "image/png" }
        if hasText("GIF8") { return "image/gif" }
        if hasText("RIFF"), hasText("WEBP", at: 8) { return "image/webp" }
        if hasText("RIFF"), hasText("WAVE", at: 8) { return "audio/wav" }
        if hasText("%PDF") { return "application/pdf" }
        if hasText("OggS") { return "audio/ogg" }
        if hasText("ID3") || has([0xFF, 0xFB]) { return "audio/mpeg" }
        if has([0x1A, 0x45, 0xDF, 0xA3]) { return "video/webm" }
        guard hasText("ftyp", at: 4) else { return nil }
        return isoMediaType(brand: head.count >= 12 ? String(decoding: head[8..<12], as: UTF8.self) : "", kind: kind)
    }

    /// Ce que la nature du média dit quand les octets se taisent.
    static func fallback(for kind: AttachmentKind) -> String? {
        switch kind {
        case .video: "video/mp4"
        case .image: "image/jpeg"
        case .audio: "audio/mp4"
        default: nil
        }
    }

    /// La famille ISO (ftyp) couvre vidéo, audio et HEIF : la marque tranche,
    /// la nature du média départage une marque générique.
    private static func isoMediaType(brand: String, kind: AttachmentKind) -> String {
        switch brand {
        case "heic", "heix", "heim", "heis", "mif1", "msf1": return "image/heic"
        case "avif", "avis": return "image/avif"
        case "M4A ", "M4B ": return "audio/mp4"
        case "qt  ": return "video/quicktime"
        default: return kind == .audio ? "audio/mp4" : "video/mp4"
        }
    }
}

/// Un fichier de l'appareil à garder dans le Kernel : son adresse, le nom qu'il porte, son type s'il est connu.
nonisolated struct KernelLocalFile: Equatable, Sendable {
    let url: URL
    let name: String
    let mimeType: String?

    /// Un type qui dit quelque chose : vide et `application/octet-stream` ne disent rien (l'extension, puis les
    /// octets, tranchent alors).
    static func telling(_ mimeType: String?) -> String? {
        guard let mimeType, !mimeType.isEmpty, mimeType != "application/octet-stream" else { return nil }
        return mimeType
    }
}

/// « Ajouter au Kernel » d'une pièce en attente (#23117) : un fichier sur l'appareil, pas un lieu, pour un
/// lecteur INSCRIT selon l'autorité du fil (jamais le seul compte de l'appareil) et un Kernel servi.
nonisolated enum KernelPendingKeep {
    static func offers(type: MessageAttachment.AttachmentType, file: URL?, viewerIsRegistered: Bool, kernelAvailable: Bool) -> Bool {
        type != .location && file != nil
            && KernelEntryAvailability.offersKeep(kernelAvailable: kernelAvailable, isRegistered: viewerIsRegistered)
    }

    /// Le fichier à garder, sous son nom d'origine, sinon celui de son fichier ; `nil` quand l'offre est absente.
    static func file(type: MessageAttachment.AttachmentType, at url: URL?, originalName: String, mimeType: String?,
                     viewerIsRegistered: Bool, kernelAvailable: Bool) -> KernelLocalFile? {
        guard offers(type: type, file: url, viewerIsRegistered: viewerIsRegistered, kernelAvailable: kernelAvailable),
              let url else { return nil }
        return KernelLocalFile(url: url, name: originalName.isEmpty ? url.lastPathComponent : originalName, mimeType: mimeType)
    }
}

extension AttachmentKind {
    /// La nature d'un média d'après son type MIME, pour le Kernel : image, vidéo, son, sinon un autre fichier.
    static func kernelKind(ofMimeType mime: String) -> AttachmentKind {
        if mime.hasPrefix("image/") { return .image }
        if mime.hasPrefix("video/") { return .video }
        if mime.hasPrefix("audio/") { return .audio }
        return .other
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

/// G6 — la feuille « Ajouter au Kernel » : chaque média se range selon son type,
/// sans question (retour porteur § 19, décision 17 du panneau) ; le pavé
/// du code si le Kernel est fermé, celui de la catégorie si elle a son propre
/// code (N9), puis le média est gardé SANS autre toucher. Un échec se dit et
/// « Réessayer » reprend au suivant. La fermer, c'est SORTIR du Kernel : clés
/// effacées, session révoquée.
struct KernelKeepSheet: View {
    @State private var items: [KernelIncoming]
    /// Combien sont déjà gardés : un nouvel essai reprend au suivant.
    @State private var kept = 0
    @StateObject private var model = KernelVaultModel()
    /// L'essai appartient au lanceur, jamais à l'identité d'une tâche de vue :
    /// un nouveau rendu ne l'annule pas.
    @StateObject private var launcher = KernelKeepLauncher()
    @State private var failure: String?
    @State private var isKeeping = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    init(batch: KernelKeepBatch) {
        _items = State(initialValue: batch.items)
    }

    private var stage: KernelKeepStage {
        KernelKeepStage.resolve(isOpen: model.isOpen, settingUp: model.setupInProgress,
                                pending: items.dropFirst(kept).map(\.category), readable: model.isReadable)
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                header
                Text(items.count == 1 ? KernelKeepCopy.filedIn(items[0].category) : KernelKeepCopy.filedByType)
                    .font(.footnote).foregroundStyle(.secondary)
                switch stage {
                case .vault:
                    KernelRootView(model: model, onLeave: { dismiss() })
                        .environment(\.kernelUnlockIsForKeeping, true)
                case .categoryCode(let category):
                    KernelUnlockView(model: model, info: model.lockInfo, category: category, onCancel: { dismiss() })
                case .keep:
                    keepButton
                }
                Spacer(minLength: 0)
                Text(KernelKeepSource(incomingSource: items.first?.source).footer)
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
        .task(id: stage) { launcher.autoStart(when: stage) { await keep() } }
        .modifier(KernelPrivacyShield())
        .onDisappear {
            if let interrupted = KernelKeepCopy.closedWhileKeeping(isKeeping: isKeeping, kept: kept, of: items.count) {
                FeedbackToastManager.shared.showError(interrupted)
            }
            launcher.stop()
            model.leave()
        }
    }

    private var header: some View {
        HStack(spacing: MeeshySpacing.md) {
            HStack(spacing: -MeeshySpacing.lg) {
                ForEach(items.prefix(3)) { thumbnail(of: $0) }
            }
            .accessibilityHidden(true)
            Text(items.count == 1 ? (items.first?.name ?? "") : KernelKeepCopy.mediaCount(items.count))
                .font(.subheadline.weight(.medium)).lineLimit(2)
        }
    }

    private func thumbnail(of item: KernelIncoming) -> some View {
        Group {
            if let thumb = item.thumbnail.flatMap(UIImage.init(data:)) {
                Image(uiImage: thumb).resizable().scaledToFill()
            } else {
                Image(systemName: KernelCategoryLabel.icon(item.category)).font(.title2).foregroundStyle(MeeshyColors.indigo400)
            }
        }
        .frame(width: 56, height: 56)
        .background(.thinMaterial)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
    }

    /// Gardé sans autre toucher ; le bouton n'est un geste qu'après un échec.
    private var keepButton: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            MeeshyButton(failure == nil ? KernelKeepCopy.keeping : KernelKeepCopy.retry, systemImage: MessageActionVerb.keepInKernel.symbol, width: .fill, isPending: isKeeping || model.isWorking) {
                launcher.retry { await keep() }
            }
            .accessibilityIdentifier("kernel.keep.confirm")
            if let failure {
                Text(failure).font(.footnote).foregroundStyle(MeeshyColors.error)
            }
        }
    }

    /// Gardé : la feuille se ferme et le toast dit où, avec « Ouvrir ». Refusé :
    /// la feuille reste, l'échec se dit, et un nouvel essai reprend au média
    /// suivant — il ne double rien.
    private func keep() async {
        guard !isKeeping else { return }
        isKeeping = true
        defer { isKeeping = false }
        failure = nil
        model.lastError = nil
        kept = await KernelKeepRun.resume(items, from: kept) { await model.add($0) }
        guard kept == items.count else {
            HapticFeedback.error()
            failure = KernelKeepCopy.failure(KernelKeepCopy.reason(lastError: model.lastError), kept: kept, of: items.count)
            return
        }
        HapticFeedback.success()
        FeedbackToastManager.shared.showSuccess(
            items.count == 1 ? KernelKeepCopy.keptToast(in: items[0].category) : KernelKeepCopy.keptToast(count: items.count),
            tapAction: { KernelOpenPresenter.shared.open() })
        dismiss()
    }
}

/// **Ce que la feuille G6 montre** : le Kernel à ouvrir (ou son assistant), le
/// code d'une catégorie qui a le sien (N9), ou la garde.
nonisolated enum KernelKeepStage: Hashable {
    case vault
    case categoryCode(KernelCategory)
    case keep

    /// « Garder » ne remplace le Kernel qu'une fois l'assistant fini : créé
    /// depuis cette feuille, le coffre passe à `.open` AVANT que les codes de
    /// dossier soient posés, et démonter l'assistant à cet instant annulerait
    /// leur pose (#22450). Puis la première catégorie illisible de ce qui
    /// reste à garder demande son code.
    static func resolve(isOpen: Bool, settingUp: Bool, pending: [KernelCategory],
                        readable: (KernelCategory) -> Bool) -> KernelKeepStage {
        guard isOpen, !settingUp else { return .vault }
        return pending.first { !readable($0) }.map(KernelKeepStage.categoryCode) ?? .keep
    }
}

/// **L'essai de garde, possédé hors de la vue** : la tâche d'un `.task(id:)`
/// meurt dès que son identifiant change, et garder change ce qu'elle observe
/// — l'essai s'annulait lui-même au premier saut d'acteur. Le lanceur garde
/// la tâche : un nouveau rendu ne la touche pas, seule la fermeture la coupe.
@MainActor
final class KernelKeepLauncher: ObservableObject {
    nonisolated deinit {}
    @Published private(set) var attempted = false
    private var running: Task<Void, Never>?
    /// L'essai en vol : une tâche coupée par `stop()` qui finit APRÈS un
    /// nouvel essai ne libère pas la place de celui-ci.
    private var runningToken: UUID?

    /// Le Kernel s'ouvre et tout est lisible ⇒ on garde, une fois. Un échec
    /// ne se relance pas tout seul : il attend « Réessayer ».
    func autoStart(when stage: KernelKeepStage, _ run: @escaping @MainActor () async -> Void) {
        guard stage == .keep, !attempted else { return }
        start(run)
    }

    func retry(_ run: @escaping @MainActor () async -> Void) {
        start(run)
    }

    func stop() {
        running?.cancel()
        running = nil
        runningToken = nil
    }

    func finished() async {
        await running?.value
    }

    private func start(_ run: @escaping @MainActor () async -> Void) {
        guard running == nil else { return }
        attempted = true
        let token = UUID()
        runningToken = token
        running = Task { [weak self] in
            await run()
            guard let self, self.runningToken == token else { return }
            self.running = nil
            self.runningToken = nil
        }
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

    static func offers(request: MediaSaveRequest?, attachment: MessageAttachment?, withheld: Set<String> = [],
                       isRegistered: Bool, kernelAvailable: Bool) -> Bool {
        guard request != nil, let attachment, !withheld.contains(attachment.id),
              !ComposableAttachment.isProtected(attachment) else { return false }
        return KernelEntryAvailability.offersKeep(kernelAvailable: kernelAvailable, isRegistered: isRegistered)
    }

    var body: some View {
        if let request,
           Self.offers(request: request, attachment: attachment, withheld: keep.withheld, isRegistered: keep.isRegistered,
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
    /// Les pages dont l'hôte sait que les fichiers bruts ne vont pas au Kernel
    /// de ce spectateur : les médias de la scène d'un autre (`PostGalleryLot.kernelWithheld`).
    var withheld: Set<String> = []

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

/// **La feuille G6 des fichiers de l'appareil** (#23117) : un hôte pose les fichiers à garder, la porte les remet à
/// SON coordinateur (ouvert : ces pièces sont déjà les siennes) et monte la feuille. Une porte par hôte.
struct KernelLocalKeepPort: ViewModifier {
    @Binding var files: [KernelLocalFile]?
    @StateObject private var coordinator = MediaSaveCoordinator(exitGate: .open)

    func body(content: Content) -> some View {
        content
            .mediaSaveFlow(coordinator)
            .adaptiveOnChange(of: files) { _, pending in
                guard let pending else { return }
                files = nil
                Task { await coordinator.keepInKernel(localFiles: pending) }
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

    static var open: String {
        String(localized: "kernel.keep.open", defaultValue: "Ouvrir")
    }

    static func keptToast(in category: KernelCategory) -> FeedbackToast {
        FeedbackToast(message: kept(in: category), type: .success, actionLabel: open)
    }

    static func keptToast(count: Int) -> FeedbackToast {
        FeedbackToast(message: kept(count: count), type: .success, actionLabel: open)
    }

    static func filedIn(_ category: KernelCategory) -> String {
        String(localized: "kernel.keep.filedIn", defaultValue: "Se range dans \(KernelCategoryLabel.title(category)).")
    }

    static var keeping: String {
        String(localized: "kernel.add.save", defaultValue: "Chiffrer et garder")
    }

    static var retry: String {
        String(localized: "common.retry", defaultValue: "Réessayer", bundle: .main)
    }

    static var tooLarge: String {
        String(localized: "kernel.keep.tooLarge", defaultValue: "Ce fichier est trop volumineux pour le Kernel.")
    }
}
