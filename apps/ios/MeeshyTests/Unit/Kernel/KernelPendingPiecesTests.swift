import CryptoKit
import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #23134 — l'appui long « Ajouter au Kernel » d'une pièce en attente vaut pour chaque hôte qui rend des fichiers :
/// commentaires, réponse à une story, barre de la fiche et d'un Bring, création audio. Jamais pour un invité.
@MainActor
final class KernelPendingPiecesTests: XCTestCase {

    private let photo = URL(fileURLWithPath: "/tmp/IMG_1.jpg")

    private func piece(_ type: ComposerAttachmentType, name: String, url: URL?) -> ComposerAttachment {
        ComposerAttachment(id: UUID().uuidString, type: type, name: name, url: url)
    }

    // MARK: - Ce qui se garde

    func test_aPendingFile_isKeptUnderItsOwnName() {
        let url = URL(fileURLWithPath: "/tmp/contrat.pdf")
        XCTAssertEqual(piece(.file, name: "contrat.pdf", url: url).kernelFile,
                       KernelLocalFile(url: url, name: "contrat.pdf", mimeType: "application/pdf"))
    }

    /// « Photo » est ce que la puce affiche, pas un nom de fichier : la pièce est nommée par son type et l'heure.
    func test_aPhotoShownUnderItsKind_isNamedByTypeAndTime() throws {
        let file = try XCTUnwrap(piece(.image, name: "Photo", url: photo).kernelFile)
        XCTAssertEqual(file.name, "")
        let incoming = KernelIncoming.fromLocalFile(Data([0xFF, 0xD8, 0xFF]), file: file, at: Date())
        XCTAssertEqual(incoming.category, .image)
        XCTAssertTrue(incoming.name.hasSuffix(".jpeg") || incoming.name.hasSuffix(".jpg"), incoming.name)
    }

    func test_aPlaceASticker_orAPieceStillPreparing_keepsNothing() {
        XCTAssertNil(piece(.location, name: "Ici", url: photo).kernelFile)
        XCTAssertNil(piece(.image, name: "Photo", url: nil).kernelFile)
        XCTAssertNil(piece(.image, name: "Photo", url: URL(string: "https://meeshy.me/a.jpg")).kernelFile)
    }

    func test_aSoundMadeHere_isKept_aBorrowedOneIsNot() {
        let sound = URL(fileURLWithPath: "/tmp/prise.m4a")
        XCTAssertEqual(AudioPostStatusCard.kernelFile(ofSoundAt: sound, mimeType: "audio/mp4", isBorrowed: false)?.url, sound)
        XCTAssertNil(AudioPostStatusCard.kernelFile(ofSoundAt: sound, mimeType: "audio/mp4", isBorrowed: true))
        XCTAssertNil(AudioPostStatusCard.kernelFile(ofSoundAt: nil, mimeType: "audio/mp4", isBorrowed: false))
    }

    // MARK: - Qui l'offre

    func test_withoutAnOffer_theEntryIsAbsent() {
        let file = KernelLocalFile(url: photo, name: "a.jpg", mimeType: nil)
        XCTAssertNil(KernelPieceKeep().action(for: file), "un hôte muet n'offre rien")
        XCTAssertNil(KernelPieceKeep(isOffered: false, keep: { _ in }).action(for: file))
        XCTAssertNil(KernelPieceKeep(isOffered: true, keep: { _ in }).action(for: nil))
    }

    func test_touchingTheEntry_handsOverThatFile() {
        var kept: [KernelLocalFile] = []
        let file = KernelLocalFile(url: photo, name: "a.jpg", mimeType: nil)
        KernelPieceKeep(isOffered: true, keep: { kept.append($0) }).action(for: file)?()
        XCTAssertEqual(kept, [file])
    }

    private final class Seen {
        nonisolated deinit {}
        var isOffered: Bool?
    }

    private struct Probe: View {
        let seen: Seen
        @Environment(\.kernelPieceKeep) private var pieceKeep
        var body: some View {
            seen.isOffered = pieceKeep.isOffered
            return Color.clear
        }
    }

    private func offered(_ view: some View, to seen: Seen) -> Bool? {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        window.layoutIfNeeded()
        return seen.isOffered
    }

    func test_theHost_tellsItsPieces_whetherTheKernelIsOffered() {
        let open = Seen(), closed = Seen(), mute = Seen()
        func host(_ seen: Seen, isOffered: Bool) -> some View {
            Probe(seen: seen).modifier(KernelPendingPiecesHost())
                .environment(\.kernelPendingDesk, KernelPendingDesk(isOffered: { isOffered }))
        }
        XCTAssertEqual(offered(host(open, isOffered: true), to: open), true)
        XCTAssertEqual(offered(host(closed, isOffered: false), to: closed), false)
        XCTAssertEqual(offered(Probe(seen: mute), to: mute), false)
    }

    // MARK: - Les hôtes

    private static func source(_ path: String) throws -> String {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features")
        return try String(contentsOf: app.appendingPathComponent(path), encoding: .utf8)
    }

    /// Les trois commentaires (fil et réels, détail, story) passent par `commentMediaDoors` : elle porte l'offre pour eux.
    func test_everyHostThatPicksFiles_offersTheKernel() throws {
        for host in ["Main/Components/CommentCameraDoor.swift", "Contacts/QuickComposerBar.swift", "Main/Views/AudioPostStatusCard.swift"] {
            XCTAssertTrue(try Self.source(host).contains(".modifier(KernelPendingPiecesHost())"), host)
        }
        for host in ["Main/Views/FeedCommentsSheet+Composer.swift", "Main/Views/PostDetailView+CommentComposer.swift",
                     "Stories/Views/StoryViewerView+CanvasComposerBar.swift"] {
            XCTAssertTrue(try Self.source(host).contains(".commentMediaDoors("), host)
        }
        for piece in ["Main/Views/CommentMediaView.swift", "Main/Components/ComposerAttachmentChip.swift"] {
            XCTAssertTrue(try Self.source(piece).contains("attachment.kernelFile"), piece)
        }
    }

    /// L'invité n'a pas de compte, donc pas de Kernel : sa feuille est exclue, et doit le rester.
    func test_theGuestSheet_neverOffersTheKernel() throws {
        let guest = try Self.source("Main/Views/GuestAttachmentSheet.swift")
        for door in ["KernelPendingPiecesHost", "KernelLocalKeepPort", "KernelKeepMenu", "KernelPieceKeepMenu"] {
            XCTAssertFalse(guest.contains(door), door)
        }
        XCTAssertFalse(KernelEntryAvailability.offersKeep(kernelAvailable: true, isRegistered: false))
    }
}

/// #23134 — un écran par hôte, monté pour de vrai : l'appui long d'une pièce en attente offre « Ajouter au Kernel », et la
/// feuille s'ouvre sur CETTE pièce. Le compte et le Kernel sont joués ; aucun appel ne quitte l'appareil.
/// Une conversation n'est montée que par sa zone : son état, sa tuile et l'autorité de son menu, pas l'écran entier.
@MainActor
final class KernelPendingPieceScreensTests: XCTestCase {

    private var originalKeychain: (any KeychainStoring)!
    private var originalActiveUserId: String?
    private var originalBaseURL = ""
    private var folder: URL!

    override func setUp() async throws {
        try await super.setUp()
        originalKeychain = AuthManager.shared.keychain
        originalActiveUserId = AuthManager.shared.activeUserId
        originalBaseURL = MeeshyConfig.shared.apiBaseURL
        AuthManager.shared.keychain = PerAccountKeychain()
        AuthManager.shared.activeUserId = "compte-a"
        MeeshyConfig.shared.apiBaseURL = "http://127.0.0.1:9/api/v1"
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-pieces-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        AuthManager.shared.keychain = originalKeychain
        AuthManager.shared.activeUserId = originalActiveUserId
        MeeshyConfig.shared.apiBaseURL = originalBaseURL
        try? FileManager.default.removeItem(at: folder)
        try await super.tearDown()
    }

    // MARK: - Les commentaires

    /// La même feuille au fil et sous un réel.
    func test_commentsOfThePostOrReel_keepThePieceHeld() async throws {
        let asked = try pdf("contrat.pdf"), other = try pdf("devis.pdf")
        try await assertTheSheetOpens(on: asked, besides: other, from: CommentsSheetView(
            post: post, accentColor: MeeshyColors.brandPrimaryHex, pendingPieces: [piece(other), piece(asked)]))
    }

    func test_postDetail_keepsThePieceHeld() async throws {
        let asked = try pdf("contrat.pdf"), other = try pdf("devis.pdf")
        try await assertTheSheetOpens(on: asked, besides: other, from: PostDetailView(
            postId: post.id, initialPost: post, pendingPieces: [piece(other), piece(asked)]))
    }

    /// La réponse à une story ne porte qu'une pièce : celle qu'un envoi refusé vient de rendre.
    func test_storyReply_keepsItsPiece() async throws {
        let asked = try pdf("contrat.pdf")
        try await assertTheSheetOpens(on: asked, from: StoryReply(piece: piece(asked)))
    }

    func test_withoutTheKernel_theCommentPieceOffersNothing() async throws {
        let screen = try await mounted(CommentsSheetView(post: post, accentColor: MeeshyColors.brandPrimaryHex,
                                                         pendingPieces: [piece(try pdf("contrat.pdf"))]), offersKernel: false)
        XCTAssertTrue(screen.says("contrat.pdf"), "la pièce est à l'écran")
        XCTAssertFalse(screen.offers(action: keep))
        screen.dismount()
    }

    // MARK: - Écrire à quelqu'un

    func test_quickMessageOfAContact_keepsThePieceHeld() async throws {
        let asked = try pdf("contrat.pdf"), other = try pdf("devis.pdf")
        let delivery = FakeShareDelivery()
        let model = ProfileQuickComposerModel(userId: "u-awa", writesARequest: { _ in false }, dispatcher: { delivery })
        await model.resolveRoute()
        for url in [other, asked] { model.add(try XCTUnwrap(ProfileQuickPieceImport.piece(from: url))) }
        let request = ProfileLiveRequest(userId: "u-awa", displayName: "Awa", isOnline: false, staleAge: nil, tint: .indigo, openMap: nil)
        try await assertTheSheetOpens(on: asked, besides: other, from: ProfileQuickComposer(request: request, model: model))
    }

    func test_bringReply_keepsThePieceHeld() async throws {
        let asked = try pdf("contrat.pdf"), other = try pdf("devis.pdf")
        let model = BringReplyModel(bring: BringRing(bringId: "b1", fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: ""),
                                    words: FakeBringWords(sealed: false), share: { FakeShareDelivery() },
                                    stop: {}, finish: {}, leave: {}, open: { _ in })
        await model.composer.resolveRoute()
        for url in [other, asked] { model.composer.add(try XCTUnwrap(ProfileQuickPieceImport.piece(from: url))) }
        let incoming = BringIncoming(ring: model.bring, name: "Awa Diallo", deadline: Date().addingTimeInterval(120))
        try await assertTheSheetOpens(on: asked, besides: other, from: BringRingView(
            incoming: incoming, isChoosing: true, reply: model, onStop: {}, onReply: { _ in }, loadImage: { _ in nil }))
    }

    func test_conversationTray_keepsThePieceHeld() async throws {
        let asked = try pdf("contrat.pdf"), other = try pdf("devis.pdf")
        try await assertTheSheetOpens(on: asked, besides: other, from: ConversationTray(state: tray([other, asked]), viewer: viewer()))
    }

    /// Entré par un lien d'invité, même celui qui a un compte n'y garde rien. La feuille d'un invité ne montre aucune pièce : ce
    /// qu'il y choisit arrive ici, et `test_theGuestSheet_neverOffersTheKernel` tient la feuille.
    func test_conversationTray_ofAGuest_offersNothing() async throws {
        let screen = try await mounted(ConversationTray(state: tray([try pdf("contrat.pdf")]), viewer: viewer(asGuest: true)))
        XCTAssertTrue(screen.says("contrat.pdf"), "la pièce est à l'écran")
        XCTAssertFalse(screen.offers(action: keep))
        screen.dismount()
    }

    // MARK: - La publication audio

    func test_soundPublication_keepsTheSoundMadeHere() async throws {
        let screen = try await mounted(try soundCard(borrowing: nil))
        XCTAssertTrue(screen.perform(action: keep), "\(screen.labels)")
        let filed = KernelKeepCopy.filedIn(.audio)
        for _ in 0..<100 where !screen.says(filed) { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(screen.says(filed), "la feuille ne montre pas le son : \(screen.labels)")
        screen.dismount()
    }

    func test_borrowedSound_offersNothing() async throws {
        let sound = APISound(id: "s1", title: "Balafon", fileUrl: "https://meeshy.me/s1.m4a")
        let screen = try await mounted(try soundCard(borrowing: sound))
        XCTAssertTrue(screen.says("0:12"), "le son est à l'écran")
        XCTAssertFalse(screen.offers(action: keep))
        screen.dismount()
    }

    // MARK: - Fabriques

    private var keep: String { MessageActionVerb.keepInKernel.label }

    private var post: FeedPost {
        FeedPost(id: "6a0000000000000000023134", author: "Awa", authorId: "a1", content: "Bonjour", timestamp: Date())
    }

    private func pdf(_ name: String) throws -> URL {
        let url = folder.appendingPathComponent(name)
        try Data("%PDF-1.4 \(name)".utf8).write(to: url)
        return url
    }

    private func piece(_ url: URL) -> ComposerAttachment {
        ComposerAttachment(id: url.lastPathComponent, type: .file, name: url.lastPathComponent, url: url)
    }

    private func tray(_ files: [URL]) -> ConversationComposerState {
        var state = ConversationComposerState()
        for url in files {
            state.appendFilePiece(ImportedFileCopy(tempURL: url, fileName: url.lastPathComponent, mimeType: "application/pdf", fileSize: 12))
        }
        return state
    }

    /// Le lecteur tel que le menu de la conversation le lit : un compte, entré en membre ou en invité.
    private func viewer(asGuest: Bool = false) -> ConversationViewerAuthority {
        let guest = AnonymousSessionContext(sessionToken: "jeton", participantId: "invite-1", permissions: ParticipantPermissions(),
                                            linkId: "lien", conversationId: "c1")
        return ConversationMenuAuthority.make(conversation: nil, currentUser: MeeshyUser(id: "compte-a", username: "moi"),
                                              guest: asGuest ? guest : nil).viewer
    }

    private func soundCard(borrowing sound: APISound?) throws -> AudioPostStatusCard {
        let take = folder.appendingPathComponent("prise.m4a")
        try Data([0, 0, 0, 0x18] + Array("ftypM4A prise".utf8)).write(to: take)
        return AudioPostStatusCard(phase: .preview, borrowedSound: sound, recordedURL: take, mimeType: "audio/mp4", isDark: false,
                                   formattedDuration: "0:12", spokenDuration: "12 secondes")
    }

    /// Ce que la feuille dit de la pièce qu'elle garde.
    private func spoken(_ url: URL) throws -> String {
        let file = KernelLocalFile(url: url, name: url.lastPathComponent, mimeType: "application/pdf")
        return KernelKeepLine(KernelIncoming.fromLocalFile(try Data(contentsOf: url), file: file, at: Date())).spoken
    }

    private func vault() async throws -> KernelVaultModel {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     keptAvailability: KernelKeptVaultTests.availability())
        await model.refresh()
        return model
    }

    private func mounted(_ host: some View, offersKernel: Bool = true) async throws -> RenderedScreen {
        let vault = try await vault()
        let screen = RenderedScreen(host
            .environment(\.kernelPendingDesk, KernelPendingDesk(isOffered: { offersKernel }, vault: { vault }))
            .environment(\.scenePhase, .active)
            .environmentObject(StatusViewModel())
            .environmentObject(StoryViewModel())
            .environmentObject(Router()))
        try await Task.sleep(for: .milliseconds(900))
        return screen
    }

    private func assertTheSheetOpens(on asked: URL, besides other: URL? = nil, from host: some View,
                                     file: StaticString = #filePath, line: UInt = #line) async throws {
        let screen = try await mounted(host)
        XCTAssertTrue(screen.perform(action: keep, onLabelContaining: asked.lastPathComponent),
                      "la pièce n'offre pas l'entrée : \(screen.labels)", file: file, line: line)
        let kept = try spoken(asked)
        for _ in 0..<100 where !screen.says(kept) { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(screen.says(kept), "la feuille ne montre pas la pièce : \(screen.labels)", file: file, line: line)
        if let other {
            let left = try spoken(other)
            XCTAssertFalse(screen.says(left), "la feuille montre l'autre pièce", file: file, line: line)
        }
        screen.dismount()
    }

    /// La réponse à une story, avec le brouillon que la file vient de refuser.
    private struct StoryReply: View {
        let piece: ComposerAttachment
        @State private var language = "fr"
        @State private var effects: MessageEffects = .none
        @State private var isBlurred = false
        @State private var isEngaged = false
        @State private var hasContent = false
        @State private var emoji = ""
        @State private var focus = false
        @State private var drafts: [String: StoryDraft] = [:]
        @State private var answered: FeedComment?
        @State private var isRecording = false

        var body: some View {
            StoryComposerBarView(
                accentColor: MeeshyColors.brandPrimaryHex, storyId: "story-1", composerLanguage: $language, commentEffects: $effects,
                commentBlurEnabled: $isBlurred, isComposerEngaged: $isEngaged, hasComposerContent: $hasContent, emojiToInject: $emoji,
                composerFocusTrigger: $focus, storyDrafts: $drafts, replyingToStoryComment: $answered, isRecordingVoice: $isRecording,
                sendComment: { _, _, _, _, _, _ in }
            )
            .onAppear { drafts["story-1"] = StoryDraft(attachments: [piece], refusedAt: Date()) }
        }
    }

    /// La zone d'une conversation : son état, sa tuile et la porte de sa feuille, composés comme l'écran. Le Kernel y est dit
    /// servi, sans lire ce que ce build embarque.
    private struct ConversationTray: View {
        let state: ConversationComposerState
        let viewer: ConversationViewerAuthority
        @State private var files: [KernelLocalFile]?
        @State private var player = AudioPlaybackManager()

        var body: some View {
            ComposerAttachmentZone(accentColor: MeeshyColors.brandPrimaryHex) {
                ForEach(state.pendingAttachments) { attachment in
                    ConversationPendingAttachmentTile(
                        attachment: attachment, thumbnail: nil, fileURL: state.pendingMediaFiles[attachment.id], player: player,
                        onTap: {}, onRemove: {},
                        onKeepInKernel: state.kernelFile(of: attachment, viewerIsRegistered: viewer.isRegistered, kernelAvailable: true)
                            .map { file in { files = [file] } },
                        onToggleAudio: {})
                }
            }
            .modifier(KernelLocalKeepPort(files: $files))
        }
    }
}
