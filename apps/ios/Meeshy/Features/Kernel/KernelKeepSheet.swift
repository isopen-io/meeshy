import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

/// **D'où vient ce qu'on garde** (G4, G6) — DÉCLARÉ par le site appelant,
/// jamais déduit de l'origine qui décide de la marque : une scène composée
/// gardée depuis une conversation reste une pièce de conversation.
nonisolated enum KernelKeepSource: String {
    case conversation
    case publication
    /// La photothèque de l'appareil : la Galerie du panneau (G5).
    case gallery = "camera-roll"
    /// Un fichier de l'appareil (#23117) : une pièce de la zone d'envoi (rendue
    /// par l'app Fichiers ou la photothèque) ou un fichier déjà passé par Meeshy.
    case files
}

nonisolated extension KernelIncoming {
    /// Un média de Meeshy à garder (N15, #22453) : son nom d'origine, son type,
    /// la catégorie qui s'en déduit. Les octets restent en mémoire jusqu'au
    /// chiffrement : rien n'est réécrit sur disque. Le type MIME se SCELLE dans
    /// le manifeste et le lecteur aiguille sur lui : sans type déclaré ni
    /// extension (l'URL d'une publication), les octets le disent, puis la
    /// nature du média — jamais « application/octet-stream » pour un média.
    @MainActor
    static func fromConversation(_ data: Data, request: MediaSaveRequest, fileExtension: String,
                                 source: KernelKeepSource, at date: Date) -> KernelIncoming {
        fromConversation(data, kind: request.kind, declaredMimeType: request.mimeType, suggestedName: request.suggestedFileName,
                         fileExtension: fileExtension, source: source, at: date)
    }

    /// La même chose depuis les seuls champs de la requête : la préparation se fait hors du fil principal (#25159).
    static func fromConversation(_ data: Data, kind: AttachmentKind, declaredMimeType: String?, suggestedName: String?,
                                 fileExtension: String, source: KernelKeepSource, at date: Date) -> KernelIncoming {
        keeping(data, kind: kind, declaredMimeType: declaredMimeType, suggestedName: suggestedName,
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

    /// Le texte ou le lien d'un partage entrant (#26192) : un document texte, que la visionneuse du Kernel ouvre.
    static func fromSharedText(_ text: String, at date: Date) -> KernelIncoming {
        keeping(Data(text.utf8), kind: .other, declaredMimeType: "text/plain", suggestedName: KernelIncomingName.text(text),
                fileExtension: "txt", source: .files, at: date)
    }

    private static func keeping(_ data: Data, kind: AttachmentKind, declaredMimeType: String?, suggestedName: String?,
                                fileExtension: String, source: KernelKeepSource, at date: Date) -> KernelIncoming {
        let declared = declaredMimeType ?? UTType(filenameExtension: fileExtension)?.preferredMIMEType
        let resolved = declared ?? KernelMimeSniffer.mimeType(of: data, kind: kind) ?? KernelMimeSniffer.fallback(for: kind)
        let mime = resolved ?? "application/octet-stream"
        let ext = fileExtension.isEmpty ? (UTType(mimeType: mime)?.preferredFilenameExtension ?? "") : fileExtension
        let name = suggestedName.flatMap { KernelIncomingName.chosen($0, mimeType: mime) }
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

/// Un fichier de l'appareil à garder dans le Kernel : son adresse, le nom qu'il porte, son type s'il est connu, et ce que
/// l'écran qui le montre sait de son origine.
nonisolated struct KernelLocalFile: Equatable, Sendable {
    let url: URL
    let name: String
    let mimeType: String?
    var provenance: KernelProvenance? = nil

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
                     viewerIsRegistered: Bool, kernelAvailable: Bool, isFromPublication: Bool = false) -> KernelLocalFile? {
        // D'une publication, le Kernel garde le lien, jamais une copie (#26059) : son signet se prend sur la publication.
        guard !isFromPublication, offers(type: type, file: url, viewerIsRegistered: viewerIsRegistered, kernelAvailable: kernelAvailable),
              let url else { return nil }
        return KernelLocalFile(url: url, name: originalName.isEmpty ? url.lastPathComponent : originalName, mimeType: mimeType)
    }
}

nonisolated extension AttachmentKind {
    /// La nature d'un média d'après son type MIME, pour le Kernel : image, vidéo, son, sinon un autre fichier.
    static func kernelKind(ofMimeType mime: String) -> AttachmentKind {
        if mime.hasPrefix("image/") { return .image }
        if mime.hasPrefix("video/") { return .video }
        if mime.hasPrefix("audio/") { return .audio }
        return .other
    }
}

nonisolated extension KernelCategory {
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
/// code (N9). Le code validé, la feuille se FERME et la garde continue en
/// arrière-plan (#23671, `KernelBackgroundKeep`) : aucun bouton à attendre, un
/// toast vert dit où c'est rangé. La fermer avant, c'est SORTIR du Kernel : clés
/// effacées, session révoquée.
struct KernelKeepSheet: View {
    @State private var items: [KernelIncoming]
    let message: KernelKeptParcel?
    @State private var previewed: KernelKeepPreview.Subject?
    private let isRetry: Bool
    private let accounts: AnyPublisher<String?, Never>
    private let keeper: KernelBackgroundKeep
    /// Le compte du geste. Un autre ne voit ni ne garde ce lot : la feuille se ferme au premier compte annoncé.
    private let owner: String?
    @StateObject private var model: KernelVaultModel
    /// Remis à la garde en arrière-plan : le modèle et ses clés sont à elle, la fermeture ne les touche plus.
    @State private var handedOff = false
    /// Le message a déjà été oublié ou rendu : la fermeture n'y revient pas.
    @State private var isSettled = false
    /// La feuille s'en va : un code tenu par le pavé ne part plus.
    @State private var isClosing = false
    /// La hauteur que le coffre, le code et la liste se partagent.
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var available: CGSize = .zero
    /// Ce que le pavé prend hors de ses touches : la liste commence juste dessous (#26100).
    @State private var padChrome: CGFloat?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    /// Monté par UIKit (« Réessayer ») : la feuille se ferme par son présentateur, pas par l'environnement.
    private let onClose: (() -> Void)?
    /// L'hôte demande-t-il encore cette feuille ? Présentée pendant qu'une autre se ferme, elle disparaît un instant puis
    /// revient ; couverte par un appel, aussi. Seul l'hôte sait que ce n'est pas une fermeture.
    private let isStillAsked: @MainActor () -> Bool
    /// La session finit et l'hôte referme lui-même : ce qu'on gardait s'oublie ici sans que personne y ait renoncé.
    private let isSessionOver: @MainActor () -> Bool

    init(batch: KernelKeepBatch, model: @escaping @autoclosure () -> KernelVaultModel = KernelVaultModel(),
         accounts: AnyPublisher<String?, Never> = KernelBackgroundKeep.activeAccounts(),
         keeper: KernelBackgroundKeep = .shared, onClose: (() -> Void)? = nil,
         isStillAsked: @escaping @MainActor () -> Bool = { false },
         isSessionOver: @escaping @MainActor () -> Bool = { false }) {
        self.keeper = keeper
        owner = batch.owner
        isRetry = batch.isRetry
        self.accounts = accounts
        _model = StateObject(wrappedValue: model())
        _items = State(initialValue: batch.items)
        message = batch.message
        self.onClose = onClose
        self.isStillAsked = isStillAsked
        self.isSessionOver = isSessionOver
    }

    /// La garde en arrière-plan tient-elle ENCORE ce modèle ? Seulement alors ses clés lui appartiennent :
    /// la garde finie, la fermeture et l'arrière-plan sortent de nouveau du Kernel.
    private var keptInBackground: Bool { keeper.holds(model) }

    private var stage: KernelKeepStage {
        KernelKeepStage.resolve(isOpen: model.isOpen, settingUp: model.setupInProgress,
                                pending: items.map(\.category), readable: model.isReadable)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Group {
                    switch handedOff ? .keep : stage {
                    case .vault:
                        KernelRootView(model: model, onLeave: { close() }, hostOwnsExit: true)
                    case .categoryCode(let category):
                        KernelUnlockView(model: model, info: model.lockInfo, category: category, onCancel: { close() })
                    case .keep:
                        // Le code est accepté et la garde commence : la feuille se ferme sur le coffre entrouvert, sans attendre.
                        KernelVaultDoorView(door: .ajar, side: KernelVaultDoorLayout.largest)
                    }
                }
                .environment(\.kernelHoldsKept, model.servesMessages)
                .environment(\.kernelUnlockIsForKeeping, true)
                .environment(\.kernelUnlockIsAbandoned) { isClosing }
                .environment(\.kernelUnlockChromeMeasured) { padChrome = $0 }
                // La place restante au pavé, le coffre fermé au-dessus ; la liste reste juste dessous.
                .frame(maxWidth: .infinity, maxHeight: tallestStage)
                // VoiceOver dit ce qui s'ajoute avant de demander le code.
                KernelKeepList(lines: KernelKeepLine.lines(items: items, message: message),
                               note: note, noteKind: message == nil ? .info : .security,
                               available: available, chrome: padChrome, isAccessibilitySize: typeSize.isAccessibilitySize,
                               canRemove: canRemove, onPreview: preview, onRemove: remove)
                    .dynamicTypeSize(...Self.besideTheKeypad)
                    .accessibilitySortPriority(1)
                    // Sous le voile du sélecteur d'apps, même les couleurs des vignettes s'effacent.
                    .opacity(KernelPrivacyShield.blurs(phase: scenePhase, captured: false) ? 0 : 1)
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .onGeometryChange(for: CGSize.self) { $0.size } action: { available = $0 }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.bottom, MeeshySpacing.sm)
            .navigationTitle(MessageActionVerb.keepInKernel.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "kernel.close", defaultValue: "Fermer")) { close() }
                }
            }
        }
        .sheet(item: $previewed) { KernelKeepPreview(subject: $0) }
        .adaptiveOnChange(of: scenePhase) { _, phase in
            guard !keptInBackground else { return }
            let wasOpen = model.isOpen
            model.scenePhaseChanged(phase)
            if phase == .background, KernelKeepStage.closesInBackground(holdsMessage: message != nil, wasOpen: wasOpen, isRetry: isRetry) { forgetAndClose(saysDoubt: true) }
        }
        .onReceive(accounts) { account in
            // Un autre compte, ou plus aucun : ce qu'on gardait n'est pas à lui (#26073).
            guard account != owner, !handedOff else { return }
            forgetAndClose(saysDoubt: false)
        }
        .task(id: stage) { handOffWhenOpen() }
        .modifier(KernelPrivacyShield())
        .onAppear { keeper.takeBack(message, items) }
        .onDisappear {
            guard !keptInBackground else { return }
            if isStillAsked(), !isClosing { stepAside() } else { leave() }
        }
    }

    /// Cachée mais encore demandée : le Kernel se referme, ce qu'on gardait reste. Un doute se met à l'abri, au cas où la
    /// feuille ne reviendrait pas (l'écran qui la portait démonté).
    private func stepAside() {
        model.leave()
        if !handedOff, !isSettled { keeper.hold(message, items) }
    }

    /// Remis à la garde, le brouillon est à elle ; sinon la feuille qui se ferme y renonce, sauf s'il est peut-être déjà
    /// gardé : il retourne attendre, et l'app le redit.
    private func leave() {
        if isSessionOver() { return forgetAndClose(saysDoubt: false) }
        if handedOff || isSettled { return _ = model.leave() }
        isSettled = true
        guard let message else {
            model.leave()
            // Présentée par la garde elle-même : la fermer renonce à ce partage. Sinon, c'est l'hôte qui le solde.
            if onClose != nil, !items.areInDoubt, keeper.owner() == owner { items.forEach(keeper.released) }
            return keeper.giveBack(items, to: owner)
        }
        guard message.draft.mayBeKept else { return _ = model.leave(abandoning: message) }
        model.leave()
        keeper.giveBack(message, to: owner)
    }

    /// L'app est quittée, ou le compte change : le brouillon s'oublie. Un doute se dit, jamais à un autre compte.
    private func forgetAndClose(saysDoubt: Bool) {
        defer { close() }
        if handedOff || isSettled { return _ = model.leave() }
        isSettled = true
        if let message {
            model.leave(abandoning: message) { [keeper] outcome in if saysDoubt { keeper.gaveUp(outcome, on: message) } }
        } else {
            model.leave()
            if saysDoubt { keeper.gaveUp(items) }
        }
    }

    /// Un code en cours de vérification, ou une garde qui commence, fige la liste : ce qui se garde est ce qui se lit, et
    /// retirer le dernier élément ne coupe pas une ouverture.
    private var canRemove: Bool { !handedOff && !isSettled && !model.isWorking }

    private func preview(_ line: KernelKeepLine) {
        if let message {
            previewed = message.reading.map { .message(message, $0) }
        } else {
            previewed = items.first { $0.id.uuidString == line.id }.map { .media($0) }
        }
    }

    /// Retirer n'efface jamais l'original. Le dernier retiré, il n'y a plus rien à garder : la feuille se ferme comme par
    /// « Fermer », sans un mot.
    private func remove(_ line: KernelKeepLine) {
        guard canRemove else { return }
        guard message == nil, items.count > 1 else {
            leave()
            return close()
        }
        guard let place = items.firstIndex(where: { $0.id.uuidString == line.id }) else { return }
        // Peut-être déjà gardé par un essai coupé : le retirer ne tait pas ce doute.
        let removed = items.remove(at: place)
        keeper.released(removed)
        keeper.gaveUp([removed])
        UIAccessibility.post(notification: .announcement, argument: KernelKeepCopy.mediaCount(items.count))
    }

    private var note: String? {
        guard let message else { return items.contains(where: \.isPieceOnly) ? KernelKeptCopy.pieceOnly : nil }
        guard message.subject == .message else { return KernelBookmarkCopy.linkOnly }
        // Le dossier d'un fichier du message a son propre code : gardé dans un message, c'est celui du Kernel qui l'ouvre.
        return !model.isApart(.conversations) && message.categories.contains { model.mode(of: $0) == .ownCode } ? KernelKeptCopy.opensWithKernelCode : nil
    }

    private var tallestStage: CGFloat {
        guard let padChrome, available.width > 0 else { return .infinity }
        return KernelKeepListLayout.tallestStage(width: available.width, chrome: padChrome, isAccessibilitySize: typeSize.isAccessibilitySize)
    }

    /// Autour du pavé, le texte grandit jusque-là : plus grand, il pousserait les touches hors de l'écran.
    private static let besideTheKeypad = DynamicTypeSize.xxxLarge

    /// Le Kernel ouvert et tout lisible : la garde part en arrière-plan avec le modèle, une fois, et la feuille se ferme.
    private func handOffWhenOpen() {
        guard !isSettled, keeper.owner() == owner, KernelKeepStage.handsOff(stage, alreadyHandedOff: handedOff) else { return }
        handedOff = true
        if let message {
            keeper.keep(message, with: model)
        } else {
            keeper.keep(items, from: 0, with: model)
        }
        close()
    }

    private func close() {
        isClosing = true
        if let onClose { onClose() } else { dismiss() }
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

    /// L'arrière-plan ferme la feuille d'un second essai, et celle d'un message dont il referme le Kernel. Une première
    /// feuille encore au pavé reste : le Kernel n'y a jamais été ouvert.
    static func closesInBackground(holdsMessage: Bool, wasOpen: Bool, isRetry: Bool) -> Bool { isRetry || (holdsMessage && wasOpen) }

    /// La garde part en arrière-plan quand tout est lisible, et une seule fois : un nouveau rendu ne la double pas.
    static func handsOff(_ stage: KernelKeepStage, alreadyHandedOff: Bool) -> Bool {
        stage == .keep && !alreadyHandedOff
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
        if keep.offers(request, attachment, kernelAvailable: KernelEntryAvailability.isAvailable()),
           coordinator.mayLeave(request?.attachmentId ?? attachment?.id) {
            Button {
                Task { await keep.keep(request, through: coordinator) }
            } label: {
                Label(MessageActionVerb.keepInKernel.label, systemImage: MessageActionVerb.keepInKernel.symbol)
            }
            .accessibilityLabel(MessageActionVerb.keepInKernel.label)
        }
    }
}

/// **« Ajouter au Kernel » dans la fiche plein écran d'un document** (#22602) : la fiche ne connaît qu'une action ; l'app
/// porte le verdict du « ⋯ », la copie, et la feuille du code posée SUR la fiche.
struct KernelKeepableDocument: View {
    let sheet: DocumentFullSheet
    let provenance: KernelProvenance?
    var context = KernelKeepContext(isRegistered: KernelEntryAvailability.accountIsRegistered)
    var kernelAvailable = KernelEntryAvailability.isAvailable()
    @StateObject private var coordinator = MediaSaveCoordinator()
    @Environment(\.contentExitGate) private var exitGate

    var body: some View {
        ArrivingDocument(sheet: sheet.offering(action)).mediaSaveFlow(coordinator).environment(\.composerPanelTint, Color(hex: sheet.accentColor))
    }

    /// Ce qui se garde de ce document ; `nil` : rien ne s'offre.
    var request: MediaSaveRequest? {
        let request = MessageExitTransport.pieceRequest(for: sheet.attachment).from(provenance?.author, at: provenance?.date)
        guard !sheet.attachment.fileUrl.isEmpty,
              context.offers(request, sheet.attachment, kernelAvailable: kernelAvailable) else { return nil }
        return request
    }

    private var action: DocumentHostAction? {
        guard let request else { return nil }
        return DocumentHostAction(title: MessageActionVerb.keepInKernel.label,
                                  systemImage: MessageActionVerb.keepInKernel.symbol) {
            coordinator.exitGate = exitGate
            Task { await context.keep(request, through: coordinator) }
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
    /// La publication montrée : elle se garde par son lien (#26059), jamais par les fichiers de ses pages. `nil` : la page
    /// n'appartient à aucune publication qui se garde, un média de commentaire par exemple.
    var mark: KernelPublicationMark?
    /// Les pages qui n'offrent rien au Kernel : les médias joints aux commentaires (`PostGalleryLot.commentPieces`).
    var withheld: Set<String> = []

    @MainActor
    static func publication(isRegistered: Bool = KernelEntryAvailability.accountIsRegistered) -> KernelKeepContext {
        KernelKeepContext(isRegistered: isRegistered, source: .publication)
    }

    /// **« Ajouter au Kernel » pour la pièce montrée** : une pièce de conversation se copie, une publication ne laisse que
    /// son lien, et seulement à un serveur qui sait le garder.
    func offers(_ request: MediaSaveRequest?, _ attachment: MessageAttachment?, kernelAvailable: Bool,
                keepsLinks: Bool = KernelKeptAvailability.shared.verdict() == .served) -> Bool {
        guard source == .publication else {
            return KernelKeepMenuEntry.offers(request: request, attachment: attachment, withheld: withheld,
                                              isRegistered: isRegistered, kernelAvailable: kernelAvailable)
        }
        guard let attachment, !withheld.contains(attachment.id), mark != nil, keepsLinks else { return false }
        return KernelEntryAvailability.offersKeep(kernelAvailable: kernelAvailable, isRegistered: isRegistered)
    }

    @MainActor
    func keep(_ request: MediaSaveRequest?, through coordinator: MediaSaveCoordinator) async {
        if source == .publication {
            guard let mark else { return }
            await coordinator.keepInKernel(mark)
        } else if let request {
            await coordinator.keepInKernel(request, source: source)
        }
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
    @Environment(\.kernelPendingDesk) private var desk

    func body(content: Content) -> some View {
        content
            .modifier(MediaSaveFlowModifier(coordinator: coordinator, kernelModel: desk.vault))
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
        FeedbackToast(message: kept(in: category), type: .success, actionLabel: open, placement: .aboveBar)
    }

    static func keptToast(count: Int) -> FeedbackToast {
        FeedbackToast(message: kept(count: count), type: .success, actionLabel: open, placement: .aboveBar)
    }

    /// Sans la feuille, qui le disait avant le code, le toast est seul à dire que le message n'est pas gardé (#26551).
    static func sayingPieceOnly(after toast: FeedbackToast) -> FeedbackToast {
        FeedbackToast(message: "\(toast.message). \(KernelKeptCopy.pieceOnly)", type: .success, actionLabel: toast.actionLabel,
                      placement: toast.placement)
    }

    /// La fin d'un lot : ce qu'il a rangé, et combien étaient déjà là (#26486).
    static func keptToast(_ kept: [KernelCategory], already: Int) -> FeedbackToast {
        guard let first = kept.first else {
            return FeedbackToast(message: KernelKeptCopy.alreadyKept, type: .success, actionLabel: open, placement: .aboveBar)
        }
        let toast = kept.count == 1 ? keptToast(in: first) : keptToast(count: kept.count)
        guard already > 0 else { return toast }
        return FeedbackToast(message: "\(toast.message)\n\(alreadyKept(count: already))", type: .success, actionLabel: open, placement: .aboveBar)
    }

    static func alreadyKept(count: Int) -> String {
        String(localized: "kernel.keep.already.count", defaultValue: "Déjà dans ton Kernel : \(count)")
    }

    static func filedIn(_ category: KernelCategory) -> String {
        String(localized: "kernel.keep.filedIn", defaultValue: "Se range dans \(KernelCategoryLabel.title(category)).")
    }

    static var tooLarge: String {
        String(localized: "kernel.keep.tooLarge", defaultValue: "Ce fichier est trop volumineux pour le Kernel.")
    }
}
