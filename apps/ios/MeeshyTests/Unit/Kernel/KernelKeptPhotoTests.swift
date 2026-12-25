import XCTest
import SwiftUI
import UIKit
import CryptoKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos des messages gardés (#26055), sans réseau : l'entrée du menu, la feuille, le dossier, la lecture. En clair et
/// en sombre, puis sur un petit iPhone et en très grand texte.
@MainActor
final class KernelKeptPhotoTests: XCTestCase {
    private static let screen = CGSize(width: 402, height: 874)
    private static let small = CGSize(width: 375, height: 667)

    private func photograph<Content: View>(_ content: Content, named name: String, style: UIUserInterfaceStyle = .light,
                                                size: CGSize = screen) async throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : la photo \(name) ne peut pas être prise")
        }
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = style == .dark ? .dark : .light
        defer { theme.mode = before }
        let window = UIWindow(windowScene: scene)
        // Le simulateur a une encoche. Un panneau n'a rien au-dessus de lui ; un petit iPhone, 20 points de barre d'état.
        let topInset: CGFloat? = size.height < Self.small.height ? MeeshySpacing.sm : (size == Self.small ? 20 : nil)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = style
        let host = UIHostingController(rootView: content
            .padding(.top, topInset ?? 0)
            .background(MeeshyColors.backgroundPrimary(isDark: style == .dark))
            .environment(\.scenePhase, .active))
        if topInset != nil, #available(iOS 16.4, *) { host.safeAreaRegions = [] }
        host.view.frame = window.bounds
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        try await Task.sleep(for: .seconds(1.2))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        // Une passe par langue (`-testLanguage`) : la photo dit laquelle.
        attachment.name = "\(name)-\(Bundle.main.preferredLocalizations.first ?? "fr")"
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertGreaterThan(image.size.width * image.size.height, 0)
    }

    /// Les quatre regards demandés sur une même vue.
    private func photographAll<Content: View>(_ name: String, @ViewBuilder _ content: () -> Content) async throws {
        try await photograph(content(), named: name)
        try await photograph(content(), named: "\(name)-sombre", style: .dark)
        try await photograph(content(), named: "\(name)-petit", size: Self.small)
        try await photograph(content().dynamicTypeSize(.accessibility3), named: "\(name)-texte-geant")
    }

    // MARK: - Garder

    func test_photo_menu() async throws {
        let message = Message(id: "m1", conversationId: "c1", senderId: "u2", content: "On se retrouve à la gare à 18 h ?", senderName: "Awa")
        var context = MessageMenuContext(isMine: false, canEdit: false, canDelete: false, hasText: true, hasMedia: false,
                                         hasTimebasedMedia: false, isPinned: false, isStarred: false, isEdited: false, hasEditRevisions: false)
        context.offersKernel = true
        context.keepsWholeMessage = true
        try await photographAll("kernel-message-menu") {
            MessageOverlayMenu(message: message, contactColor: "#6366F1", messageBubbleFrame: CGRect(x: 16, y: 160, width: 260, height: 60),
                               isPresented: .constant(true), menuContext: context, onCopy: {}, onReply: {}, onKeepInKernel: {}, onSelect: {})
        }
    }

    func test_photo_sheet() async throws {
        let photo = try picture()
        let model = try model(FakeKeptGateway(), masterKey: KernelCrypto.randomKey()).0
        let parcel = KernelKeptParcel(draft: try KernelKeptVaultTests.parcel().draft, messageId: "m1", author: "Awa Mensah", excerpt: "Regarde la vue ce matin !",
                                      messageType: "image", shape: .photo, thumbnail: photo, categories: [.image], recheck: { nil })
        let voice = KernelKeptParcel(draft: parcel.draft, messageId: "m1", author: "Awa Mensah", excerpt: nil, messageType: "audio", shape: .voice,
                                     thumbnail: nil, categories: [.video], recheck: { nil })
        try await photographAll("kernel-message-feuille") {
            KernelKeepSheet(batch: KernelKeepBatch(items: [], message: parcel, owner: nil), model: model, accounts: KernelKeptVaultTests.noAccountChange, onClose: {})
        }
        // Le sélecteur d'apps au moment du code : rien du message ne s'y lit.
        try await photograph(KernelKeepSheet(batch: KernelKeepBatch(items: [], message: parcel, owner: nil), model: model, accounts: KernelKeptVaultTests.noAccountChange, onClose: {})
            .environment(\.scenePhase, .inactive), named: "kernel-message-feuille-voilee")
        let ownCode = KernelVaultModel(service: MockKernelService(status: try KernelPanelLockTests.status(ownCode: [.video]),
                                                                  grant: try KernelPanelLockTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey(),
                                                                                                        ownCode: [.video], target: "VAULT")),
                                       opaque: MockKernelOpaque(exportKey: ""), backgroundTasks: RecordingBackgroundTasks())
        await ownCode.refresh()
        try await photograph(KernelKeepSheet(batch: KernelKeepBatch(items: [], message: voice, owner: nil), model: ownCode, accounts: KernelKeptVaultTests.noAccountChange, onClose: {}),
                             named: "kernel-message-feuille-code-propre")
    }

    // MARK: - Le dossier

    func test_photo_folder_empty() async throws {
        let model = try await opened(FakeKeptGateway())
        await model.openShelf()
        try await photographAll("kernel-message-dossier-vide") { folder(model) }
    }

    func test_photo_folder_filled() async throws {
        // Un dossier déjà ouvert et lu : sans sa clé, l'écran relirait la passerelle.
        let model = try await kept(KernelKeptVaultTests.message(), files: [], gateway: FakeKeptGateway()).0
        let day = Date()
        func entry(_ id: String, _ summary: KernelKeptEntry.Summary) -> KernelKeptEntry {
            KernelKeptEntry(id: id, createdAt: day, summary: summary, clientItemId: "c-\(id)")
        }
        func message(_ author: String, _ type: String, _ excerpt: String?, in title: String? = nil) -> KernelKeptEntry.Summary {
            .message(author: author, sentAt: "2026-12-22T09:30:00.000Z", messageType: type, excerpt: excerpt, pieceCount: 0,
                     conversationId: title ?? "directe", conversationTitle: title)
        }
        model.keptShelf.entries = [
            entry("1", message("Awa Mensah", "text", "On se retrouve à la gare à 18 h, quai 4. Prends ton manteau.", in: "Famille")),
            entry("2", message("Minjun", "image", nil, in: "Groupe Randonnée")), entry("3", message("Kofi Agbeko", "audio", "Je te rappelle ce soir", in: "Famille")),
            entry("4", message("Lucía", "location", nil)), entry("5", .newer), entry("6", .unreadable),
            entry("7", message("Minjun", "poll", "Où va-t-on dimanche ?", in: "Groupe Randonnée"))
        ]
        try await photographAll("kernel-message-dossier-rempli") { folder(model) }
    }

    private func folder(_ model: KernelVaultModel) -> some View {
        VStack(spacing: 0) {
            KernelHomeChipsBar(selected: .messages, onShow: { _ in }, onSettings: {}, servesMessages: true)
            KernelKeptList(model: model)
        }
    }

    // MARK: - Lire

    func test_photo_reader_text() async throws {
        var message = KernelKeptVaultTests.message()
        message.text = KernelKeptText(content: "The view from the station this morning. Read https://exemple.org/quai before you leave.",
                                      language: "en", translations: [.init(language: KernelVaultModel.readerLanguages.first ?? "fr",
                                            text: "La vue depuis la gare ce matin. Lis https://exemple.org/quai avant de partir.")])
        message.quote = KernelKeptQuote(kind: KernelKeptQuote.message, author: "Kofi Agbeko", text: "Tu es déjà en route ?")
        message.forward = KernelKeptForward(author: "Minjun")
        try await read(message, files: [], named: "kernel-message-lecture-texte")
    }

    func test_photo_reader_photos() async throws {
        let photo = try picture()
        let pieces = ["a.jpg", "b.jpg"].map { KernelKeptPiece(mimeType: "image/jpeg", name: $0, width: 1200, height: 800, preview: photo) }
        try await read(KernelKeptVaultTests.message("Regarde la vue ce matin !", pieces: pieces), files: [photo, photo],
                       named: "kernel-message-lecture-photos")
    }

    func test_photo_reader_voice() async throws {
        var message = KernelKeptVaultTests.message("", pieces: [
            KernelKeptPiece(mimeType: "audio/mp4", language: "fr", durationMs: 12_400,
                            transcript: KernelKeptCaption(text: "Je suis au quai quatre, je t'attends près de l'horloge.", language: "fr"))
        ])
        message.text = nil
        message.messageType = "audio"
        try await read(message, files: [Data([1, 2, 3])], named: "kernel-message-lecture-vocal")
    }

    func test_photo_reader_pollPlaceAndSticker() async throws {
        var message = KernelKeptVaultTests.message()
        message.text = nil
        message.messageType = "poll"
        message.poll = KernelKeptPoll(question: "Où va-t-on dimanche ?", options: [.init(text: "Au lac", votes: 4, mine: true),
                                                                                  .init(text: "En forêt", votes: 2, mine: false)],
                                      closedAt: "2026-12-22T18:00:00.000Z")
        message.place = KernelKeptPlace(latitude: 45.76, longitude: 4.86, name: "Gare de Lyon-Part-Dieu", address: "5 place Charles-Béraudier, Lyon")
        try await read(message, files: [], named: "kernel-message-lecture-sondage-lieu")
    }

    func test_photo_reader_newerAndUnreadable() async throws {
        for (name, change) in [("illisible", { (row: KernelKeptRow) in
            KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: "AAAA",
                          wrappedDek: row.wrappedDek, createdAt: row.createdAt)
        } as @Sendable (KernelKeptRow) -> KernelKeptRow)] {
            let gateway = FakeKeptGateway()
            let (model, entry) = try await kept(KernelKeptVaultTests.message(), files: [], gateway: gateway)
            await gateway.serve(change)
            try await photographAll("kernel-message-\(name)") { KernelKeptReaderView(model: model, entry: entry) }
        }
        let model = try await kept(KernelKeptVaultTests.message(), files: [], gateway: FakeKeptGateway()).0
        model.keptShelf.entries = [KernelKeptEntry(id: "5", createdAt: Date(), summary: .newer, clientItemId: "c5")]
        try await photographAll("kernel-message-version-plus-recente") { folder(model) }
    }

    private func read(_ message: KernelKeptMessage, files: [Data], named name: String) async throws {
        let (model, entry) = try await kept(message, files: files, gateway: FakeKeptGateway())
        try await photographAll(name) { KernelKeptReaderView(model: model, entry: entry) }
    }

    // MARK: - Fabrique

    private func kept(_ message: KernelKeptMessage, files: [Data], gateway: FakeKeptGateway) async throws -> (KernelVaultModel, KernelKeptEntry) {
        let master = KernelCrypto.randomKey()
        let folder = KernelKeptFolder(account: KernelKeptVaultTests.account, key: try await KernelKeptFolder.ensureKey(masterKey: master, session: "s", service: gateway, isInside: { true }),
                                      session: "s", service: gateway, isInside: { true })
        _ = try await folder.keep(try KernelKeptVaultTests.parcel(message, files: files).draft, recheck: { nil })
        let model = try await opened(gateway, masterKey: master)
        await model.openShelf()
        return (model, try XCTUnwrap(model.keptShelf.entries?.first))
    }

    private func opened(_ gateway: FakeKeptGateway, masterKey: SymmetricKey = KernelCrypto.randomKey()) async throws -> KernelVaultModel {
        let (model, code) = try model(gateway, masterKey: masterKey)
        await model.refresh()
        _ = await model.unlock(code: code)
        return model
    }

    private func model(_ gateway: FakeKeptGateway, masterKey: SymmetricKey) throws -> (KernelVaultModel, String) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try KernelKeptVaultTests.status(), grant: try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: masterKey))
        return (KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                 thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(), keptService: gateway,
                                 keptAvailability: KernelKeptVaultTests.availability(),
                                 account: { KernelKeptVaultTests.account }), "code-du-kernel-1")
    }

    private func picture() throws -> Data {
        let size = CGSize(width: 240, height: 160)
        let image = UIGraphicsImageRenderer(size: size).image { context in
            for (rank, color) in [UIColor.systemOrange, .systemPink, .systemIndigo].enumerated() {
                color.setFill()
                context.fill(CGRect(x: 0, y: CGFloat(rank) * 54, width: size.width, height: 54))
            }
        }
        return try XCTUnwrap(image.jpegData(compressionQuality: 0.8))
    }
}
