import MeeshySDK
import MeeshyUI
import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// N10 — la visionneuse des documents : PDF, texte, et la liste d'un zip. Photos, vidéos et sons s'ouvrent dans
/// `KernelGalleryView`. Rien n'est écrit en clair sur le disque. En mode choisir (#23117), c'est
/// l'aperçu : « Envoyer » part sans confirmation (#23822) et remet le contenu
/// déjà déchiffré, que l'envoi ne relit pas.
struct KernelViewerView: View {
    @ObservedObject var model: KernelVaultModel
    let entry: KernelEntry
    var onSend: ((Data?) -> Void)? = nil
    @State private var data: Data?
    @State private var failed = false
    @State private var attempt = 0
    @State private var progress: Double?
    @State private var waits = false
    @State private var exporting: KernelExport?
    @State private var confirmsDelete = false
    @State private var refusal: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let data { KernelContentView(data: data, manifest: entry.manifest) }
                else if failed || waits { transfer }
                else { Color.clear }
            }
            .modifier(KernelDepositMention(isDeposit: entry.row.isDeposit))
            .navigationTitle(entry.manifest.shownName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                }
                if let onSend {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(KernelHomeCopy.send) { onSend(data) }
                    }
                } else {
                    ToolbarItemGroup(placement: .bottomBar) { actions }
                }
            }
        }
        .modifier(KernelExportFlow(asked: $exporting))
        .alert(KernelHomeCopy.deleteQuestion(1), isPresented: $confirmsDelete) {
            Button(KernelHomeCopy.delete, role: .destructive) { Task { await delete() } }
            Button(KernelHomeCopy.cancel, role: .cancel) {}
        }
        .modifier(KernelRefusalAlert(message: $refusal))
        .task(id: attempt) { await load() }
        .task {
            guard await cancellableSleep(for: KernelViewerCopy.patience) else { return }
            waits = true
        }
        .onDisappear { data = nil }
        .modifier(KernelPrivacyShield())
    }

    /// Gérer (#22775) : exporter une copie, pour qui en a le droit (#26949), ou supprimer pour de bon. En mode choisir, « Envoyer » est la seule action.
    @ViewBuilder private var actions: some View {
        if model.allowsExport {
            Button(KernelExportCopy.export, systemImage: "square.and.arrow.up") { exporting = KernelExport([entry], from: model, data: data) }
        }
        Spacer()
        if !entry.isUnderWay {
            Button(KernelHomeCopy.delete, systemImage: "trash", role: .destructive) { confirmsDelete = true }
                .tint(MeeshyColors.error)
        }
    }

    /// Supprimé, la visionneuse se ferme ; refusé, elle reste et dit pourquoi.
    private func delete() async {
        guard await model.deletes(entry) else { return refusal = model.lastError }
        dismiss()
    }

    /// La lecture se lit sur UN contrôle du kit (règle 9) : l'anneau qui avance, puis ↻ qui la rejoue, la taille
    /// scellée au manifeste en légende. Un seul visage monté ; l'échec garde sa phrase sous lui.
    /// Sous l'anneau, ce qu'il fait, puis ce qui est reçu sur le total (#26952).
    private var transfer: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyMediaTransferControl(state: failed ? .failed : .downloading(progress: progress), isPlayable: false,
                                       size: .s48,
                                       onRetry: { attempt += 1 })
                .accessibilityIdentifier("kernel.viewer.transfer")
            KernelReceivedText(failed: failed, progress: progress, plainSize: entry.manifest.plainSize)
                .foregroundStyle(.secondary)
        }
        .padding(MeeshySpacing.xl)
    }

    /// Le déchiffrement du contenu ; ↻ le rejoue en changeant `attempt`.
    private func load() async {
        failed = false
        progress = nil
        do {
            let content = try await model.content(of: entry) { progress = $0 }
            data = content
            await model.readMissing(of: entry, from: content)
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
            UIAccessibility.post(notification: .announcement, argument: KernelViewerCopy.failed)
            model.handle(error)
        }
    }
}

enum KernelViewerCopy {
    /// En deçà, une ouverture ne montre aucune attente.
    static let patience: Duration = .milliseconds(300)

    /// Ce que fait l'anneau : la pièce n'est pas sur l'iPhone, elle arrive.
    static var downloading: String { String(localized: "common.downloading", defaultValue: "Téléchargement…", bundle: .main) }

    /// Reçu sur total ; rien n'est encore annoncé : zéro.
    static func received(_ progress: Double?, of plainSize: Int) -> String {
        let share = min(max(progress ?? 0, 0), 1)
        return [Int64(Double(plainSize) * share), Int64(plainSize)].map { MediaFormat.bytes($0) }.joined(separator: " / ")
    }

    static var failed: String {
        String(localized: "kernel.viewer.error", defaultValue: "Impossible d'ouvrir ce fichier")
    }

    static var emptyZip: String {
        String(localized: "kernel.viewer.zip.empty", defaultValue: "Ce zip est vide")
    }

    static func cutZip(_ shown: Int) -> String {
        String(localized: "kernel.viewer.zip.cut", defaultValue: "Seuls les \(shown) premiers fichiers sont affichés.")
    }
}

/// Ce que fait l'anneau, puis ce qui est reçu sur le total.
struct KernelReceivedText: View {
    let failed: Bool
    let progress: Double?
    let plainSize: Int

    var body: some View {
        VStack(spacing: MeeshySpacing.xs) {
            Text(failed ? KernelViewerCopy.failed : KernelViewerCopy.downloading)
                .font(.footnote.weight(.semibold))
            if !failed {
                Text(KernelViewerCopy.received(progress, of: plainSize))
                    .font(.footnote.monospacedDigit())
            }
        }
        .multilineTextAlignment(.center)
    }
}

struct KernelContentView: View {
    let data: Data
    let manifest: KernelManifest

    var body: some View {
        let mime = manifest.mimeType
        if mime.hasPrefix("image/"), let image = UIImage(data: data) {
            KernelZoomablePicture(image: image)
        } else if mime == "application/pdf" {
            KernelPDFView(data: data)
        } else if mime.hasPrefix("audio/") {
            KernelSoundPlayer(data: data, manifest: manifest)
        } else if mime.hasPrefix("video/") {
            KernelHeldVideoPlayer(data: data, mimeType: mime)
        } else if mime.hasPrefix("text/"), let text = String(data: data, encoding: .utf8) {
            ScrollView { Text(text).font(.body.monospaced()).padding() }
        } else if KernelZipListing.mimeTypes.contains(mime), let listing = KernelZipListing(data), !listing.names.isEmpty || !listing.isCut {
            KernelZipContent(listing: listing)
        } else {
            MeeshyStateBlock(kind: .empty, title: String(localized: "kernel.viewer.noPreview", defaultValue: "Aperçu indisponible pour ce type de fichier"),
                             art: .none, size: .compact)
        }
    }
}

/// Une photo qui se pince, se déplace et s'agrandit d'un double toucher dès qu'elle paraît, sous la même loi que les galeries.
struct KernelZoomablePicture: View {
    let image: UIImage
    @State private var zoom = MediaZoomState()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFit()
            .scaleEffect(zoom.scale)
            .offset(zoom.offset)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
            .clipped()
            .gesture(MagnificationGesture()
                .onChanged { zoom = zoom.pinching($0) }
                .onEnded { _ in meeshyWithMotion(.rise, reduceMotion: reduceMotion) { zoom = zoom.pinchEnded() } })
            .highPriorityGesture(DragGesture(minimumDistance: 1)
                .onChanged { zoom = zoom.panning($0.translation) }
                .onEnded { _ in zoom = zoom.panEnded() }, including: zoom.isZoomed ? .all : .subviews)
            .onTapGesture(count: 2, perform: toggle)
            .accessibilityAddTraits(.isImage)
            .accessibilityAction(named: Text(String(localized: "a11y.main.gallery.zoomToggle", bundle: .main))) { toggle() }
    }

    private func toggle() { meeshyWithMotion(.rise, reduceMotion: reduceMotion) { zoom = zoom.doubleTapped() } }
}

private struct KernelZipContent: View {
    let listing: KernelZipListing

    var body: some View {
        if listing.names.isEmpty {
            MeeshyStateBlock(kind: .empty, title: KernelViewerCopy.emptyZip, art: .none, size: .compact)
        } else {
            List {
                ForEach(Array(listing.names.enumerated()), id: \.offset) { _, name in
                    Label(name, systemImage: "doc").lineLimit(3).truncationMode(.middle)
                }
                if listing.isCut { Text(KernelViewerCopy.cutZip(listing.names.count)).font(.footnote).foregroundStyle(.secondary) }
            }
        }
    }
}

/// **Les noms des fichiers d'un zip** (#22775), lus en mémoire dans son répertoire central. Rien ne se décompresse ni ne
/// s'écrit. Un zip vient d'un inconnu : chaque position se vérifie avant de se suivre, le nombre de noms et leur longueur
/// sont bornés, et au premier doute il n'y a pas de liste (`nil`).
nonisolated struct KernelZipListing: Equatable, Sendable {
    private(set) var names: [String] = []
    /// Le zip en contient plus que ce qui se montre, quoi qu'il annonce.
    private(set) var isCut = false

    static let mimeTypes: Set<String> = ["application/zip", "application/x-zip-compressed"]
    static let limit = 500
    /// Ce qui ne se montre pas (dossiers, restes de macOS) se lit quand même : son nombre se borne aussi.
    private static let readable = 5_000
    private static let longestName = 255

    init?(_ data: Data) {
        guard let directory = Self.directory(of: data) else { return nil }
        var offset = directory.start
        var read = 0
        while read < min(directory.count, Self.readable), names.count < Self.limit {
            guard Self.isEntry(at: offset, in: data),
                  let nameLength = Self.number(in: data, at: offset + 28, bytes: 2),
                  let extraLength = Self.number(in: data, at: offset + 30, bytes: 2),
                  let commentLength = Self.number(in: data, at: offset + 32, bytes: 2),
                  offset + 46 + nameLength <= data.count else { return nil }
            if let name = Self.shown(data.dropFirst(offset + 46).prefix(nameLength)) { names.append(name) }
            offset += 46 + nameLength + extraLength + commentLength
            read += 1
        }
        isCut = Self.isEntry(at: offset, in: data)
    }

    private static func isEntry(at offset: Int, in data: Data) -> Bool { number(in: data, at: offset, bytes: 4) == 0x0201_4B50 }

    /// La fin du zip dit où commence son répertoire ; un commentaire de 65 535 octets au plus la suit.
    private static func directory(of data: Data) -> (start: Int, count: Int)? {
        let last = data.count - 22
        guard last >= 0 else { return nil }
        for end in stride(from: last, through: max(0, last - 0xFFFF), by: -1) {
            guard number(in: data, at: end, bytes: 4) == 0x0605_4B50, number(in: data, at: end + 20, bytes: 2) == last - end,
                  let count = number(in: data, at: end + 10, bytes: 2), let start = number(in: data, at: end + 16, bytes: 4) else { continue }
            guard count == 0xFFFF || start == 0xFFFF_FFFF else { return (start, count) }
            return largeDirectory(of: data, before: end) ?? (start, count)
        }
        return nil
    }

    /// Zip64 : les vraies valeurs, sur huit octets, dans une fiche que les vingt octets d'avant la fin désignent.
    private static func largeDirectory(of data: Data, before end: Int) -> (start: Int, count: Int)? {
        guard number(in: data, at: end - 20, bytes: 4) == 0x0706_4B50, let record = number(in: data, at: end - 12, bytes: 8),
              number(in: data, at: record, bytes: 4) == 0x0606_4B50,
              let count = number(in: data, at: record + 32, bytes: 8), let start = number(in: data, at: record + 48, bytes: 8) else { return nil }
        return (start, count)
    }

    /// Un entier petit-boutiste, ou `nil` s'il sort des données.
    private static func number(in data: Data, at offset: Int, bytes: Int) -> Int? {
        guard offset >= 0, offset <= data.count - bytes else { return nil }
        let value = data.dropFirst(offset).prefix(bytes).reversed().reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        return Int(exactly: value)
    }

    /// Le nom tel qu'il se montre : ni caractère invisible qui le ferait mentir, ni remontée de dossier. Les vieux zips de
    /// Windows n'écrivent pas en UTF-8.
    private static func shown(_ raw: Data) -> String? {
        let dos = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.dosLatinUS.rawValue)))
        guard let name = String(data: raw, encoding: .utf8) ?? String(data: raw, encoding: dos),
              !name.hasSuffix("/"), !name.hasSuffix("\\"), !name.hasPrefix("__MACOSX/") else { return nil }
        let path = name.components(separatedBy: .controlCharacters).joined()
            .split { $0 == "/" || $0 == "\\" }
            .filter { $0 != "." && $0 != ".." }
            .joined(separator: "/")
        return path.isEmpty ? nil : String(path.suffix(longestName))
    }
}

private struct KernelPDFView: UIViewRepresentable {
    let data: Data
    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.document = PDFDocument(data: data)
        return view
    }
    func updateUIView(_ uiView: PDFView, context: Context) {}
}
