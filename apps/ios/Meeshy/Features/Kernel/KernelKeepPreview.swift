import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Ce qu'on s'apprête à garder, en grand** (#26100) : par les lecteurs du coffre, depuis la mémoire de l'appareil. Aucun
/// réseau, aucun clair écrit sur le disque, et rien n'est compté comme vu.
struct KernelKeepPreview: View {
    enum Subject: Identifiable {
        case media(KernelIncoming)
        case message(KernelKeptParcel, KernelKeptReading)

        var id: String {
            switch self {
            case .media(let item): item.id.uuidString
            case .message(let parcel, _): parcel.messageId
            }
        }
    }

    let subject: Subject
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                    }
                }
        }
        .modifier(KernelPrivacyShield())
    }

    private var title: String {
        switch subject {
        case .media(let item): item.name
        case .message: KernelKeptCopy.kind("text")
        }
    }

    @ViewBuilder private var content: some View {
        switch subject {
        case .media(let item):
            KernelContentView(data: item.data, manifest: KernelManifest(name: item.name, mimeType: item.mimeType, plainSize: item.data.count))
        case .message(let parcel, let reading):
            KernelKeepMessagePreview(parcel: parcel, reading: reading)
        }
    }
}

/// Le portillon du message se relit d'abord, puis tant que l'aperçu est ouvert : supprimé, ou devenu à vue unique, flouté ou
/// éphémère, il dit pourquoi et ne montre plus rien.
private struct KernelKeepMessagePreview: View {
    let parcel: KernelKeptParcel
    let reading: KernelKeptReading
    @State private var verdict: Verdict?
    @Environment(\.dismiss) private var dismiss

    private enum Verdict { case shows, refuses(KernelKeptRefusal) }

    /// Le fil se relit sur l'appareil, sans réseau.
    private static let betweenReadings: Duration = .seconds(1)

    var body: some View {
        Group {
            switch verdict {
            case .shows:
                ScrollView {
                    KernelKeptMessageView(message: reading.message, bytes: { rank, _ in try await reading.bytes(at: rank) },
                                          languages: KernelVaultModel.readerLanguages, isKept: false, reasonHidden: reading.reasonHidden(at:),
                                          size: reading.size(at:))
                        .padding(MeeshySpacing.lg)
                }
            case .refuses(let refusal):
                MeeshyStateBlock(kind: .empty, title: KernelKeptCopy.refusal(refusal),
                                 primary: MeeshyStateBlockAction(title: String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() },
                                 art: .none)
            case nil:
                Color.clear
            }
        }
        .task { await watch() }
    }

    private func watch() async {
        while !Task.isCancelled {
            if let refusal = await parcel.recheck() { return verdict = .refuses(refusal) }
            if verdict == nil { verdict = .shows }
            do { try await Task.sleep(for: Self.betweenReadings) } catch { return }
        }
    }
}

extension KernelKeepCopy {
    static var preview: String { String(localized: "composer.a11y.preview", defaultValue: "Aperçu", bundle: .main) }
    static var previewTooLarge: String {
        String(localized: "kernel.keep.preview.tooLarge", defaultValue: "Trop lourd pour un aperçu. Il sera gardé en entier.")
    }
    static var remove: String { String(localized: "composer.selection.remove", defaultValue: "Retirer", bundle: .main) }
}
