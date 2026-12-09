import MeeshySDK
import MeeshyUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// N11 — ajouter au Kernel depuis la pellicule ou Fichiers ; la catégorie est
/// déduite du type, modifiable. Chiffrement puis envoi, avec progression.
struct KernelAddView: View {
    @ObservedObject var model: KernelVaultModel
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var importing = false
    @State private var pending: [KernelIncoming] = []
    @State private var progress: (done: Int, total: Int)?
    /// Les éléments que le chiffrement ou l'envoi a refusés : ils restent là, à réessayer.
    @State private var failed: Set<UUID> = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    PhotosPicker(selection: $photoItems, maxSelectionCount: 20, matching: .any(of: [.images, .videos]),
                                 preferredItemEncoding: .current) {
                        Label(String(localized: "kernel.add.photos", defaultValue: "Depuis la pellicule"), systemImage: "photo.on.rectangle")
                    }
                    Button { importing = true } label: {
                        Label(String(localized: "kernel.add.files", defaultValue: "Depuis Fichiers"), systemImage: "folder")
                    }
                }
                if !pending.isEmpty { pendingSection }
            }
            .navigationTitle(String(localized: "kernel.add", defaultValue: "Ajouter au Kernel"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(String(localized: "kernel.add.save", defaultValue: "Chiffrer et garder")) { Task { await save() } }
                        .disabled(pending.isEmpty || progress != nil)
                }
            }
            .adaptiveOnChange(of: photoItems) { _, items in Task { await load(items) } }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { loadFiles(urls) }
            }
        }
    }

    private var pendingSection: some View {
        Section {
            ForEach($pending) { $item in
                HStack {
                    if failed.contains(item.id) {
                        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(MeeshyColors.error)
                            .accessibilityLabel(String(localized: "kernel.add.failedItem", defaultValue: "Pas encore gardé"))
                    }
                    Text(item.name).lineLimit(1)
                    Spacer()
                    Picker("", selection: $item.category) {
                        ForEach(KernelCategory.allCases) { Text(KernelCategoryLabel.title($0)).tag($0) }
                    }
                    .labelsHidden()
                }
            }
            if let progress {
                ProgressView(value: Double(progress.done), total: Double(max(progress.total, 1)))
                    .meeshyPopTransition()
            }
        } footer: {
            if !failed.isEmpty {
                Text(String(localized: "kernel.add.failed", defaultValue: "Certains fichiers n'ont pas pu être chiffrés ou envoyés. Ils restent ici : touche « Chiffrer et garder » pour réessayer."))
                    .foregroundStyle(MeeshyColors.error)
            }
        }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        let now = Date()
        for item in items {
            let declared = item.supportedContentTypes.first
            guard let staged = await ComposerPhotoLibraryStaging.file(for: item, declaredType: declared) else { continue }
            defer { PickedMediaStaging.discard(staged) }
            guard let data = try? Data(contentsOf: staged, options: .mappedIfSafe) else { continue }
            let type = UTType(filenameExtension: staged.pathExtension) ?? declared ?? .data
            let mime = type.preferredMIMEType ?? "application/octet-stream"
            let category = KernelCategory.inferred(fromMimeType: mime)
            let taken = Set(pending.map(\.name)).union(await model.takenNames(in: category))
            let name = KernelIncomingName.libraryItem(mimeType: mime, fileExtension: staged.pathExtension, at: now, taken: taken)
            pending.append(KernelIncoming(data: data, name: name, mimeType: mime, category: category,
                                          thumbnail: KernelThumbnail.make(from: data, mimeType: mime), source: KernelKeepSource.gallery.rawValue))
        }
        photoItems = []
    }

    private func loadFiles(_ urls: [URL]) {
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { continue }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            pending.append(KernelIncoming(data: data, name: url.lastPathComponent, mimeType: mime, category: KernelCategory.inferred(fromMimeType: mime),
                                          thumbnail: KernelThumbnail.make(from: data, mimeType: mime), source: "files"))
        }
    }

    /// Ce qui est gardé quitte la liste ; ce qui a échoué y reste, signalé.
    private func save() async {
        let batch = pending
        progress = (0, batch.count)
        var kept: Set<UUID> = []
        for item in batch {
            guard await model.add(item) else { continue }
            kept.insert(item.id)
            progress = (kept.count, batch.count)
        }
        progress = nil
        pending.removeAll { kept.contains($0.id) }
        failed = Set(pending.map(\.id))
        if pending.isEmpty { dismiss() }
    }
}

/// Le nom d'un élément qui n'en livre aucun (pellicule, URL de publication) :
/// son genre et l'instant de l'ajout, numéroté au-delà du premier.
nonisolated enum KernelIncomingName {
    static var photoWord: String { String(localized: "kernel.add.name.photo", defaultValue: "Photo") }
    static var videoWord: String { String(localized: "kernel.add.name.video", defaultValue: "Vidéo") }
    static var audioWord: String { String(localized: "kernel.add.name.audio", defaultValue: "Audio") }
    static var documentWord: String { String(localized: "kernel.add.name.document", defaultValue: "Document") }

    /// Le mot qui dit le genre : une photo, une vidéo, un audio, un document —
    /// jamais « Photo » pour un PDF.
    static func word(for category: KernelCategory) -> String {
        switch category {
        case .image: photoWord
        case .video: videoWord
        case .audio: audioWord
        case .document: documentWord
        }
    }

    /// Numéroté (« (2) », « (3) »…) seulement si le nom est déjà pris : deux
    /// sélections de la même seconde ne se répètent pas, un élément sauté ne
    /// laisse pas de trou.
    static func libraryItem(mimeType: String, fileExtension: String, at date: Date, taken: Set<String>,
                            timeZone: TimeZone = .current) -> String {
        let word = word(for: KernelCategory.inferred(fromMimeType: mimeType))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let stamp = String(format: "%04d-%02d-%02d %02d.%02d.%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0, c.hour ?? 0, c.minute ?? 0, c.second ?? 0)
        let ext = fileExtension.isEmpty ? "" : ".\(fileExtension)"
        let base = "\(word) \(stamp)"
        let free = sequence(first: 1) { $0 + 1 }.first { rank in
            !taken.contains(rank == 1 ? "\(base)\(ext)" : "\(base) (\(rank))\(ext)")
        } ?? 1
        return free == 1 ? "\(base)\(ext)" : "\(base) (\(free))\(ext)"
    }
}

/// Une vignette JPEG ≤ 256 px pour une image (scellée ensuite dans le manifeste).
enum KernelThumbnail {
    static func make(from data: Data, mimeType: String) -> Data? {
        guard mimeType.hasPrefix("image/"), let image = UIImage(data: data) else { return nil }
        let side: CGFloat = 256
        let scale = min(1, side / max(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let thumb = UIGraphicsImageRenderer(size: size).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return thumb.jpegData(compressionQuality: 0.7)
    }
}
