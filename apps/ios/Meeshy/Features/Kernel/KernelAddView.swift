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
            ForEach($pending, id: \.name) { $item in
                HStack {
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
        }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        for item in items {
            let declared = item.supportedContentTypes.first
            guard let staged = await ComposerPhotoLibraryStaging.file(for: item, declaredType: declared) else { continue }
            defer { PickedMediaStaging.discard(staged) }
            guard let data = try? Data(contentsOf: staged, options: .mappedIfSafe) else { continue }
            let type = UTType(filenameExtension: staged.pathExtension) ?? declared ?? .data
            let mime = type.preferredMIMEType ?? "application/octet-stream"
            let name = "\(UUID().uuidString.prefix(8)).\(staged.pathExtension)"
            pending.append(KernelIncoming(data: data, name: name, mimeType: mime, category: KernelCategory.inferred(fromMimeType: mime),
                                          thumbnail: KernelThumbnail.make(from: data, mimeType: mime), source: "camera-roll"))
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

    private func save() async {
        progress = (0, pending.count)
        for item in pending {
            let saved = await model.add(item)
            if saved { progress = ((progress?.done ?? 0) + 1, pending.count) }
        }
        progress = nil
        pending = []
        dismiss()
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
