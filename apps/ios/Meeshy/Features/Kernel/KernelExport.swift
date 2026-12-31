import MeeshySDK
import SwiftUI
import UniformTypeIdentifiers

/// **Exporter hors du Kernel** (#22774, #22775) : la feuille du système reçoit des lecteurs, jamais des fichiers. Le clair
/// se déchiffre en mémoire au moment où une app le demande ; Meeshy n'en écrit rien sur le disque.
struct KernelExport: Identifiable {
    let id = UUID()
    let providers: [NSItemProvider]

    /// `data` : le contenu déjà ouvert par la visionneuse, que l'export ne relit pas.
    init(_ entries: [KernelEntry], from model: KernelVaultModel, data: Data? = nil) {
        providers = entries.map { entry in
            Self.provider(for: entry.manifest) { [weak model] progress in
                if let data { return data }
                guard let model else { throw KernelLeftDuringOperation() }
                return try await model.content(of: entry, progress: progress)
            }
        }
    }

    /// Le système montre l'avancée et peut y renoncer (#26933). Un Kernel quitté entre-temps ne livre plus rien : la lecture échoue, l'app qui demandait le sait.
    nonisolated static func provider(for manifest: KernelManifest, read: @escaping @Sendable (_ progress: @escaping @MainActor (Double) -> Void) async throws -> Data) -> NSItemProvider {
        let provider = NSItemProvider()
        provider.suggestedName = (manifest.shownName as NSString).lastPathComponent
        let type = UTType(mimeType: manifest.mimeType) ?? .data
        provider.registerDataRepresentation(forTypeIdentifier: type.identifier, visibility: .all) { completion in
            let progress = Progress(totalUnitCount: 100)
            let reading = Task {
                do {
                    let data = try await read { progress.completedUnitCount = Int64($0 * 100) }
                    progress.completedUnitCount = 100
                    completion(data, nil)
                } catch {
                    completion(nil, error)
                }
            }
            progress.cancellationHandler = { reading.cancel() }
            return progress
        }
        return provider
    }
}

/// Dit d'abord que la copie n'est plus protégée, puis ouvre la feuille du système.
struct KernelExportFlow: ViewModifier {
    @Binding var asked: KernelExport?
    @State private var shared: KernelExport?

    func body(content: Content) -> some View {
        content
            .alert(KernelExportCopy.warning, isPresented: Binding(get: { asked != nil }, set: { if !$0 { asked = nil } }), presenting: asked) { export in
                Button(KernelExportCopy.export) { shared = export }
                Button(KernelHomeCopy.cancel, role: .cancel) {}
            }
            .sheet(item: $shared) { ShareSheet(activityItems: [], providers: $0.providers) }
    }
}

enum KernelExportCopy {
    static var export: String { String(localized: "kernel.export", defaultValue: "Exporter") }
    static var warning: String {
        String(localized: "kernel.export.warning", defaultValue: "La copie sort du Kernel : elle n'est plus protégée.")
    }
}

/// Ce qu'une ligne dit d'un document ou d'un son : son type, sa durée, sa taille.
nonisolated enum KernelEntryDetail {
    static func text(_ manifest: KernelManifest) -> String {
        [type(of: manifest), manifest.durationMs.map { MediaFormat.duration(Double($0) / 1000) }, MediaFormat.bytes(Int64(manifest.plainSize))]
            .compactMap { $0 }.joined(separator: " · ")
    }

    static func type(of manifest: KernelManifest) -> String? {
        let named = (manifest.name as NSString).pathExtension
        let ext = named.isEmpty ? UTType(mimeType: manifest.mimeType)?.preferredFilenameExtension : named
        return ext?.uppercased()
    }
}
