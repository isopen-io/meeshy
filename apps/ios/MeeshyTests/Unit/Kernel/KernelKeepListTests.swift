import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// « Ajouter au Kernel » (#26100) : le coffre et le code en haut, ce qu'on ajoute en dessous, dans une liste qui défile
/// seule et ne prend jamais la place des touches. Les vrais écrans ; seul le serveur est joué.
@MainActor
final class KernelKeepListTests: XCTestCase {
    private struct Look {
        var suffix = ""
        var style = UIUserInterfaceStyle.light
        var size = CGSize(width: 402, height: 874)
        var type = DynamicTypeSize.large

        /// La feuille est PRÉSENTÉE pour de vrai. Le simulateur garde ses marges d'encoche (62 en haut, 34 en bas) : la
        /// fenêtre du petit iPhone est plus haute d'autant, pour que la feuille ait la place qu'elle a sur 375 × 667.
        static let all = [Look(), Look(suffix: "-sombre", style: .dark), Look(suffix: "-petit", size: CGSize(width: 375, height: 733)),
                          Look(suffix: "-tres-grand", size: CGSize(width: 440, height: 1_040)),
                          Look(suffix: "-texte-geant", type: .accessibility3),
                          Look(suffix: "-texte-maximal", type: .accessibility5),
                          Look(suffix: "-petit-texte-maximal", size: CGSize(width: 375, height: 733), type: .accessibility5)]
    }

    // MARK: - La place

    private static let chrome: CGFloat = 188
    private func layout(_ count: Int) -> KernelKeepListLayout {
        let caption: CGFloat = count > 1 ? 20 : 0
        return KernelKeepListLayout(caption: caption, row: 48, content: caption + 48 * CGFloat(count))
    }

    func test_height_twoRowsAtLeast_theLastOneCut_theKeysAndTheVaultStay() {
        for available in [CGFloat(600), 620, 640, 700, 780, 840, 900] {
            for count in [1, 5, 20] {
                let name = "\(available) \(count)"
                let list = layout(count).height(in: CGSize(width: 335, height: available), chrome: Self.chrome)
                let rows = (list - (count > 1 ? 20 : 0)) / 48
                XCTAssertGreaterThanOrEqual(rows, count > 1 ? 1.5 : 1, name)
                if count == 20 { XCTAssertGreaterThan(rows.truncatingRemainder(dividingBy: 1), 0.3, "\(name) : la dernière rangée se lit entière") }
                let stage = CGSize(width: 335, height: available - list)
                XCTAssertNotNil(KernelVaultDoorLayout.side(in: stage, isAccessibilitySize: false, measured: Self.chrome), name)
            }
        }
    }

    func test_height_aShortListTakesOnlyWhatItNeeds() {
        let sheet = CGSize(width: 335, height: 700)
        XCTAssertEqual(layout(1).height(in: sheet, chrome: Self.chrome), 48)
        let banded = KernelKeepListLayout(caption: 0, row: 48, content: 140, showsAll: true)
        XCTAssertEqual(banded.height(in: sheet, chrome: Self.chrome), 140, "la bande du code propre se lit en entier")
    }

    func test_side_onlyTheKeepSheetSqueezesThePad() {
        let tight = CGSize(width: 335, height: 500)
        XCTAssertNil(KernelVaultDoorLayout.side(in: tight, isAccessibilitySize: false))
        XCTAssertNotNil(KernelVaultDoorLayout.side(in: tight, isAccessibilitySize: false, measured: Self.chrome))
        XCTAssertNil(KernelVaultDoorLayout.side(in: tight, isAccessibilitySize: true, measured: Self.chrome))
    }

    // MARK: - Les lignes

    func test_lines_eachMediaSaysWhereItGoes_aMessageIsOneLine() throws {
        let items = try Self.items(3)
        let lines = KernelKeepLine.lines(items: items, message: nil)
        XCTAssertEqual(lines.map(\.title), items.map(\.name))
        XCTAssertEqual(lines.map(\.folder), items.map { KernelCategoryLabel.title($0.category) })
        XCTAssertTrue(lines[0].spoken.contains(KernelKeepCopy.filedIn(items[0].category)))

        let parcel = try KernelKeptVaultTests.parcel()
        let message = KernelKeepLine.lines(items: [], message: parcel)
        XCTAssertEqual(message.map(\.folder), [KernelKeptCopy.folder])
        XCTAssertTrue(message[0].spoken.contains(KernelKeptCopy.goesTo(parcel.shape)))
    }

    /// #22950 — la ligne dit de qui et de quand, si l'hôte l'a déclaré ; VoiceOver aussi.
    func test_line_saysWhoItComesFrom_andWhen() async throws {
        let now = Date()
        var item = try XCTUnwrap(try Self.items(1).first)
        XCTAssertNil(KernelKeepLine(item).subtitle, "rien de déclaré, rien d'affiché")
        let provenance = KernelProvenance(author: "Awa", date: now.addingTimeInterval(-7_200))
        item.provenance = provenance
        let when = RelativeTimeFormatter.string(for: provenance.date, style: .long, now: now)
        XCTAssertTrue(provenance.line(now: now).contains("Awa"))
        XCTAssertTrue(provenance.line(now: now).contains(when))
        XCTAssertEqual(KernelProvenance(author: nil, date: provenance.date).line(now: now), when)
        let line = KernelKeepLine(item)
        XCTAssertTrue(try XCTUnwrap(line.subtitle).contains("Awa"))
        XCTAssertTrue(line.spoken.contains("Awa"))
    }

    /// #26551 — la pièce d'un message, gardée sans lui, le dit ; un autre média n'en dit rien.
    func test_line_ofAPieceKeptWithoutItsMessage_saysSo() throws {
        var piece = try XCTUnwrap(try Self.items(1).first)
        XCTAssertFalse(KernelKeepLine(piece).spoken.contains(KernelKeptCopy.pieceOnly))
        piece.isPieceOnly = true
        XCTAssertEqual(KernelKeepLine(piece).spoken, "\(piece.name). \(KernelKeptCopy.pieceOnly) \(KernelKeepCopy.filedIn(piece.category))")
    }

    func test_provenance_travelsFromTheHostToTheSheet() async throws {
        struct Local: MediaSaveSourceResolving {
            let file: URL
            func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL { file }
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("provenance-\(UUID().uuidString).txt")
        try Data("x".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let sent = Date(timeIntervalSince1970: 1_000)
        let request = MediaSaveRequest(kind: .other, origin: .transmitted, remoteURLString: "a", mimeType: "text/plain").from("Awa", at: sent)
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: Local(file: file), keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await coordinator.keepInKernel(request, source: .conversation)
        XCTAssertEqual(coordinator.kernelBatch?.items.first?.provenance, KernelProvenance(author: "Awa", date: sent))
    }

    /// Un fichier déjà passé par Meeshy et un média de mes conversations : ce que leur ligne dit, la feuille le dit aussi.
    func test_provenance_ofAFileOfMeeshy_andOfAConversationMedia_reachesTheSheet() async throws {
        let sent = Date(timeIntervalSince1970: 1_000)
        let passed = ShareableFileAttachment(attachmentId: "a", conversationId: "c", senderId: "s", senderName: "Awa", name: "Billet.pdf",
                                             mimeType: "application/pdf", fileUrl: "/a", fileSize: 1, kind: .document, passedAt: sent)
        let media = ConversationSourceView.Item(id: "b", originalName: nil, mimeType: "application/pdf", fileUrl: "/b", thumbnailUrl: nil,
                                                thumbHash: nil, uploadedBy: "s", createdAt: "1970-01-01T00:16:40.000Z",
                                                senderName: "Awa", conversationTitle: nil)
        for (named, name) in [(passed.kernelFile(at:), "Billet.pdf"), (media.kernelFile(at:), "b")] {
            let copy = FileManager.default.temporaryDirectory.appendingPathComponent("provenance-\(UUID().uuidString).pdf")
            try Data("%PDF".utf8).write(to: copy)
            let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
            await coordinator.keepInKernel(fetching: { named(copy) }, piece: "a1")
            let kept = try XCTUnwrap(coordinator.kernelBatch?.items.first, name)
            XCTAssertEqual(kept.name, name)
            XCTAssertEqual(kept.provenance, KernelProvenance(author: "Awa", date: sent), name)
        }
    }

    /// Un message ou une publication gardés : la date se lit avant l'extrait, qui se coupe s'il est long.
    func test_line_ofAMessageOrAPublication_saysWhen() throws {
        let sent = Date().addingTimeInterval(-7_200)
        let when = KernelProvenance(author: nil, date: sent).line()
        var message = try KernelKeptVaultTests.parcel()
        XCTAssertFalse(KernelKeepLine(message).spoken.contains(when), "rien de déclaré, rien d'affiché")
        message.date = sent
        let mark = KernelPublicationMark(postId: "p1", type: "POST", author: "Awa", excerpt: "Trois souvenirs", date: sent)
        guard case .ready(let publication) = KernelKeptPreparer.prepare(mark, account: "u1") else { return XCTFail("prêt") }
        for parcel in [message, publication] {
            let line = KernelKeepLine(parcel)
            XCTAssertTrue(try XCTUnwrap(line.subtitle).hasPrefix(when))
            XCTAssertTrue(line.spoken.contains(when))
        }
        XCTAssertEqual(KernelKeepLine(publication).subtitle, "\(when) · Trois souvenirs")
    }

    // MARK: - L'écran

    func test_sheet_oneFiveTwenty_theListIsUnderTheKeys_andTheVaultStays() async throws {
        for look in Look.all {
            for count in [1, 5, 20] {
                let screen = mount(sheet(KernelKeepBatch(items: try Self.items(count), owner: nil), model: try await closed()), look: look)
                try await settle()
                try check(screen, "\(count)\(look.suffix)", look: look)
                XCTAssertEqual(screen.says(KernelKeepCopy.mediaCount(count)), count > 1, "\(count)\(look.suffix)")
                if count > 1 {
                    let list = try XCTUnwrap(screen.frame(of: "kernel.keep.list"))
                    let second = try XCTUnwrap(screen.frame(labeledPrefix: "Arrivée à la gare.mp4"), "\(count)\(look.suffix) : une seule rangée")
                    XCTAssertGreaterThanOrEqual(list.maxY - second.minY, 20, "\(count)\(look.suffix) : la seconde rangée ne se voit pas")
                }
                photograph(screen, "liste-\(count)", look)
                screen.dismount()
            }
        }
    }

    /// La place change : le coffre l'absorbe dans la même passe, le pavé garde sa hauteur sans en prendre une autre au
    /// passage. iOS 26.1 gardait cette hauteur passagère : des touches de 47,7 au lieu de 50, et un vide sous elles.
    func test_unlock_whenItsPlaceChanges_theKeypadNeverTakesAPassingHeight() async throws {
        let model = try await closed()
        let screen = RenderedScreen(KernelUnlockView(model: model, info: model.lockInfo, onCancel: {})
            .environment(\.kernelUnlockIsForKeeping, true).environment(\.scenePhase, .active), size: CGSize(width: 335, height: 503), hostSafeArea: false)
        defer { screen.dismount() }
        try await settle()
        let pad = try XCTUnwrap(Self.scrollViews(in: screen.root).max { $0.bounds.height < $1.bounds.height })
        let before = pad.bounds.height
        var heights: [CGFloat] = []
        let watch = pad.observe(\.bounds) { pad, _ in MainActor.assumeIsolated { heights.append(pad.bounds.height) } }
        defer { watch.invalidate() }
        screen.root.frame.size.height -= 10
        screen.root.layoutIfNeeded()
        XCTAssertEqual(pad.bounds.height, before, accuracy: 1, "dans la même passe")
        try await settle()
        XCTAssertEqual(pad.bounds.height, before, accuracy: 1, "ensuite")
        XCTAssertEqual(heights.filter { abs($0 - before) > 1 }, [], "hauteurs passagères")
        XCTAssertNotNil(screen.frame(labeled: KernelVaultDoor.closed.spoken), "le coffre absorbe la place, il ne disparaît pas")
    }

    /// Le premier ajout d'un appareil neuf ne dit que la phrase du code (#26179), touches et liste restent.
    func test_sheet_onANewDevice_saysOnePhrase_andKeepsItsPlace() async throws {
        let gateway = KernelGatewayDouble()
        for look in Look.all {
            for count in [1, 5] {
                let model = KernelPhone(gateway).model()
                await model.refresh()
                let screen = mount(sheet(KernelKeepBatch(items: try Self.items(count), owner: nil), model: model), look: look)
                await model.refresh()
                try await settle()
                try check(screen, "appareil neuf \(count)\(look.suffix)", look: look)
                let phrase = try XCTUnwrap(screen.frame(labeled: KernelUnlockView.title(category: nil)))
                let key = try XCTUnwrap(screen.frame(labeled: "1"))
                let below = screen.nodes.filter { $0.label != nil && $0.frame.minY >= phrase.maxY - 1 && $0.frame.maxY <= key.minY }
                XCTAssertEqual(Set(below.compactMap(\.label)), [KernelPinPad.countLabel(0)], "\(count)\(look.suffix)")
                photograph(screen, "appareil-neuf-\(count)", look)
                screen.dismount()
            }
        }
    }

    /// Vingt éléments : le dernier s'atteint au doigt et à VoiceOver, sans que les touches bougent.
    func test_sheet_twenty_theLastOneIsReached_byFingerAndByVoiceOver() async throws {
        let items = try Self.items(20)
        let last = KernelKeepLine(items[19]).spoken
        for look in Look.all {
            for byVoiceOver in [false, true] {
                let name = "\(look.suffix) \(byVoiceOver ? "VoiceOver" : "doigt")"
                let screen = mount(sheet(KernelKeepBatch(items: items, owner: nil), model: try await closed()), look: look)
                try await settle()
                let list = try XCTUnwrap(screen.frame(of: "kernel.keep.list"), name)
                let key = try XCTUnwrap(screen.frame(labeled: "0"), name)
                let window = try XCTUnwrap(screen.root.window, name)
                let scroll = try XCTUnwrap(Self.scrollViews(in: window).first { list.insetBy(dx: -2, dy: -2).contains($0.convert($0.bounds, to: nil)) }, name)
                XCTAssertTrue(scroll.isScrollEnabled, name)
                if byVoiceOver {
                    // De rangée en rangée : la dernière existe déjà, et la liste vient à elle.
                    let below = try XCTUnwrap(screen.frame(labeled: last), "\(name) : la dernière rangée n'existe pas")
                    XCTAssertGreaterThan(below.minY, list.maxY, name)
                    scroll.scrollRectToVisible(scroll.convert(below, from: nil), animated: false)
                } else {
                    scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height - scroll.bounds.height), animated: false)
                }
                try await Task.sleep(for: .milliseconds(500))
                let reached = try XCTUnwrap(screen.frame(labeled: last), "\(name) : le vingtième manque")
                XCTAssertLessThanOrEqual(reached.maxY, list.maxY + 1, name)
                XCTAssertGreaterThanOrEqual(reached.minY, list.minY - 1, name)
                XCTAssertEqual(try XCTUnwrap(screen.frame(labeled: "0"), name).minY, key.minY, accuracy: 1, name)
                if !byVoiceOver { photograph(screen, "liste-20-au-bout", look) }
                screen.dismount()
            }
        }
    }

    /// L'aperçu ouvert depuis la liste : une photo, puis un message avec son texte.
    func test_sheet_previews() async throws {
        let items = try Self.items(5)
        let pieces = [KernelKeptPiece(mimeType: "image/jpeg", name: "quai.jpg"), KernelKeptPiece(mimeType: "application/pdf", name: "Billet.pdf")]
        let text = KernelKeptVaultTests.message("On se retrouve à la gare ? Je prends le train de 18 h.", pieces: pieces)
        let files = [try Self.picture(1), Data([0])]
        var message = try KernelKeptVaultTests.parcel(text, files: files)
        message.reading = KernelKeptReading(message: text, files: files.map { KernelDataSource($0) })
        for look in Look.all {
            for (name, batch, spoken) in [("photo", KernelKeepBatch(items: items, owner: nil), KernelKeepLine(items[0]).spoken),
                                          ("message", KernelKeepBatch(items: [], message: message, owner: nil), KernelKeepLine(message).spoken)] {
                let screen = mount(sheet(batch, model: try await closed()), look: look)
                try await settle()
                XCTAssertTrue(screen.perform(action: KernelKeepCopy.preview, on: spoken), "\(name)\(look.suffix)")
                try await settle()
                photograph(screen, "apercu-\(name)", look)
                screen.dismount()
            }
        }
    }

    private static func scrollViews(in view: UIView) -> [UIScrollView] {
        ((view as? UIScrollView).map { [$0] } ?? []) + view.subviews.flatMap { scrollViews(in: $0) }
    }

    func test_sheet_aMessage() async throws {
        let base = try KernelKeptVaultTests.parcel()
        let photo = KernelKeptParcel(draft: base.draft, messageId: "m1", author: "Awa Mensah", excerpt: "Regarde la vue ce matin !",
                                     messageType: "image", shape: .photo, thumbnail: try Self.picture(0), categories: [.image], recheck: { nil })
        for look in Look.all {
            let screen = mount(sheet(KernelKeepBatch(items: [], message: photo, owner: nil), model: try await closed()), look: look)
            try await settle()
            try check(screen, "message\(look.suffix)", look: look)
            photograph(screen, "message", look)
            screen.dismount()
        }
    }

    /// La bande du code propre reste, dans la zone de la liste.
    func test_sheet_aMessageWhoseFolderHasItsOwnCode_saysItInTheList() async throws {
        let base = try KernelKeptVaultTests.parcel()
        let clip = KernelKeptParcel(draft: base.draft, messageId: "m1", author: "Awa Mensah", excerpt: "La vidéo de samedi", messageType: "video",
                                    shape: .video, thumbnail: try Self.picture(1), categories: [.video], recheck: { nil })
        for look in Look.all {
            let screen = mount(sheet(KernelKeepBatch(items: [], message: clip, owner: nil), model: try await closed()), look: look)
            try await settle()
            try check(screen, "code propre\(look.suffix)", look: look)
            XCTAssertTrue(screen.says(KernelKeptCopy.opensWithKernelCode), look.suffix)
            photograph(screen, "code-propre", look)
            screen.dismount()
        }
    }

    /// #26551 — avant le code, la feuille écrit sous la pièce qu'elle part sans son message.
    func test_sheet_aPieceKeptWithoutItsMessage_saysItBeforeTheCode() async throws {
        for look in Look.all {
            for isPieceOnly in [true, false] {
                var item = try XCTUnwrap(try Self.items(1).first)
                item.isPieceOnly = isPieceOnly
                let name = "pièce\(look.suffix) \(isPieceOnly)"
                let screen = mount(sheet(KernelKeepBatch(items: [item], owner: nil), model: try await closed()), look: look)
                try await settle()
                try check(screen, name, look: look)
                let phrase = screen.frame(labeled: KernelKeptCopy.pieceOnly)
                XCTAssertEqual(phrase != nil, isPieceOnly, name)
                if let phrase {
                    let row = try XCTUnwrap(screen.frame(labeled: KernelKeepLine(item).spoken), name)
                    XCTAssertGreaterThanOrEqual(phrase.minY, row.maxY - 1, name)
                    XCTAssertGreaterThanOrEqual(try XCTUnwrap(screen.frame(of: "kernel.keep.list"), name).maxY, phrase.minY + 20, name)
                    photograph(screen, "piece-seule", look)
                }
                screen.dismount()
            }
        }
    }

    // MARK: - Ce que la phrase retirée disait se lit dans les conditions

    func test_termsOfService_sayHowTheKernelWorks() {
        let expected = ["fr": ["chiffré sur votre appareil avant l'envoi", "l'original reste où il était", "Meeshy ne reçoit pas votre code", "Au dixième d'affilée", "Une ouverture interrompue ne compte pas comme un code faux ; des interruptions répétées peuvent imposer une pause."],
                        "en": ["encrypted on your device before it is sent", "the original stays where it was", "Meeshy does not receive your code", "After the tenth in a row", "An interrupted opening does not count as a wrong code; repeated interruptions may lead to a pause."]]
        XCTAssertEqual(Set(TermsOfServiceView.sections.keys), Set(expected.keys))
        for (language, sections) in TermsOfServiceView.sections {
            let kernel = sections.filter { $0.title == "My Kernel" }
            XCTAssertEqual(kernel.count, 1, language)
            let content = kernel.first?.content ?? ""
            XCTAssertEqual(content.components(separatedBy: "\n\n").count, 4, language)
            for words in expected[language] ?? [] {
                XCTAssertTrue(content.contains(words), "\(language) \(words)")
            }
        }
    }

    /// #26309 : transmettre un audio donne le droit d'en demander la traduction, et accepter le clonage de sa voix
    /// couvre la traduction avec elle. Le même texte sur les trois applications.
    func test_termsOfService_voiceSection_saysWhatSendingAnAudioAllows() {
        let expected = [
            "fr": (title: "Vocaux et voix", words: ["le droit d'en demander la transcription et la traduction", "traduits avec votre voix", "n'est jamais reproduite", "retirer l'accord de clonage à tout moment", "ne les transcrivent pas"]),
            "en": (title: "Voice Messages and Voice", words: ["the right to request its transcription and translation", "translated with your voice", "never reproduced", "withdraw the cloning agreement at any time", "neither transcribe nor translate"])
        ]
        XCTAssertEqual(Set(TermsOfServiceView.sections.keys), Set(expected.keys))
        for (language, sections) in TermsOfServiceView.sections {
            guard let voice = expected[language] else { continue }
            let found = sections.filter { $0.title == voice.title }
            XCTAssertEqual(found.count, 1, language)
            let content = found.first?.content ?? ""
            XCTAssertEqual(content.components(separatedBy: "\n\n").count, 4, language)
            for words in voice.words {
                XCTAssertTrue(content.contains(words), "\(language) \(words)")
            }
        }
    }

    /// #23088 — le code se remplit à la couleur de l'écran qui ouvre la feuille : l'accent de la conversation, ou celui de
    /// la publication.
    func test_sheet_fillsItsCodeWithTheColourOfItsHost() async throws {
        for isPublication in [false, true] {
            let model = try await closed()
            let coordinator = MediaSaveCoordinator(exitGate: .open)
            // Le compte connecté sur ce simulateur, s'il y en a un : la feuille d'un autre se refermerait.
            coordinator.kernelBatch = KernelKeepBatch(items: try Self.items(3), owner: KernelBackgroundKeep.shared.owner())
            let screen = RenderedScreen(MeeshyColors.backgroundPrimary(isDark: false).ignoresSafeArea()
                .modifier(MediaSaveFlowModifier(coordinator: coordinator, kernelModel: { model }, accentColor: isPublication ? "E11D48" : nil))
                .environment(\.composerPanelTint, isPublication ? nil : Color(hex: "E11D48"))
                .environment(\.scenePhase, .active))
            defer { screen.dismount() }
            // La feuille monte à son rythme : on attend sa touche, puis la couleur, jamais une durée.
            try await patiently { screen.frame(labeled: "1") != nil }
            try await settle()
            let empty = try Self.pixels(red: 0xE1, green: 0x1D, blue: 0x48, in: screen)
            XCTAssertTrue(screen.activate(labeled: "1"))
            try await patiently { try Self.pixels(red: 0xE1, green: 0x1D, blue: 0x48, in: screen) > empty + 40 }
            XCTAssertGreaterThan(try Self.pixels(red: 0xE1, green: 0x1D, blue: 0x48, in: screen), empty + 40, "le point saisi garde la marque (\(isPublication))")
        }
    }

    // MARK: - Fabriques

    private static func pixels(red: Int, green: Int, blue: Int, in screen: RenderedScreen) throws -> Int {
        let image = try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))?.cgImage)
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let (width, height) = (image.width, image.height)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let drawn: Bool = bytes.withUnsafeMutableBytes { raw in
            guard let context = CGContext(data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                          space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        XCTAssertTrue(drawn)
        return stride(from: 0, to: bytes.count, by: 4).filter { at in
            abs(Int(bytes[at]) - red) < 10 && abs(Int(bytes[at + 1]) - green) < 10 && abs(Int(bytes[at + 2]) - blue) < 10
        }.count
    }

    /// Les touches entières au-dessus de la liste, le coffre au texte normal, et la liste lue avant le code.
    private func check(_ screen: RenderedScreen, _ name: String, look: Look) throws {
        let list = try XCTUnwrap(screen.frame(of: "kernel.keep.list"), name)
        XCTAssertLessThanOrEqual(list.maxY, look.size.height + 1, name)
        if !look.type.isAccessibilitySize {
            XCTAssertTrue(screen.says(KernelVaultDoor.closed.spoken), "\(name) : le coffre manque")
        }
        let toggle = try XCTUnwrap(screen.frame(labeled: String(localized: "kernel.pin.useAlphanumeric")), name)
        XCTAssertLessThanOrEqual(toggle.maxY, list.minY + 1, "\(name) : la liste couvre le pavé")
        // La marge du pavé, rien de plus.
        XCTAssertLessThanOrEqual(list.minY - toggle.maxY, 25, "\(name) : un vide sous le pavé")
        let key = try XCTUnwrap(screen.frame(labeled: "0"), name)
        XCTAssertGreaterThanOrEqual(key.height, 43.5, name)
        let nodes = screen.nodes
        let row = nodes.firstIndex { ($0.label ?? "").contains(KernelKeepCopy.filedIn(.image)) || ($0.label ?? "").hasPrefix("Awa Mensah") }
        let digit = nodes.firstIndex { $0.label == "1" }
        XCTAssertLessThan(try XCTUnwrap(row, name), try XCTUnwrap(digit, name), "\(name) : VoiceOver demande le code avant de dire quoi")
    }

    private func sheet(_ batch: KernelKeepBatch, model: KernelVaultModel) -> KernelKeepSheet {
        KernelKeepSheet(batch: batch, model: model, accounts: KernelKeptVaultTests.noAccountChange, onClose: {})
    }

    private func closed() async throws -> KernelVaultModel {
        let model = KernelVaultModel(service: MockKernelService(status: try KernelKeptVaultTests.status()), opaque: MockKernelOpaque(exportKey: ""),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(), keptService: FakeKeptGateway(),
                                     keptAvailability: KernelKeptVaultTests.availability(), account: { KernelKeptVaultTests.account })
        await model.refresh()
        return model
    }

    private static func items(_ count: Int) throws -> [KernelIncoming] {
        let kinds: [(String, String, KernelCategory)] = [("Photo du 12 décembre.jpg", "image/jpeg", .image), ("Arrivée à la gare.mp4", "video/mp4", .video),
                                                         ("Contrat de location signé 2026.pdf", "application/pdf", .document), ("Chanson.m4a", "audio/mp4", .audio)]
        return try (0..<count).map { rank in
            let (name, mime, category) = kinds[rank % kinds.count]
            return KernelIncoming(data: rank % kinds.count < 1 ? try picture(rank) : Data([0]), name: rank < kinds.count ? name : "\(rank + 1) \(name)", mimeType: mime, category: category,
                                  thumbnail: rank % kinds.count < 2 ? try picture(rank) : nil, source: "camera-roll")
        }
    }

    private static func picture(_ rank: Int) throws -> Data {
        let size = CGSize(width: 120, height: 120)
        let image = UIGraphicsImageRenderer(size: size).image { context in
            UIColor(hue: CGFloat(rank % 10) / 10, saturation: 0.6, brightness: 0.9, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor.white.withAlphaComponent(0.5).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 60, y: 14, width: 40, height: 40))
        }
        return try XCTUnwrap(image.jpegData(compressionQuality: 0.8))
    }

    private func mount(_ content: some View, look: Look) -> RenderedScreen {
        RenderedScreen(MeeshyColors.backgroundPrimary(isDark: look.style == .dark).ignoresSafeArea()
            .sheet(isPresented: .constant(true)) { content.dynamicTypeSize(look.type) }
            .environment(\.scenePhase, .active)
            .environment(\.colorScheme, look.style == .dark ? .dark : .light)
            .preferredColorScheme(look.style == .dark ? .dark : .light)
            .dynamicTypeSize(look.type), size: look.size)
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(1_200)) }

    private func patiently(_ isDone: () throws -> Bool) async throws {
        for _ in 0..<40 {
            if try isDone() { return }
            try await Task.sleep(for: .milliseconds(250))
        }
    }

    private func photograph(_ screen: RenderedScreen, _ name: String, _ look: Look) {
        guard let image = screen.snapshotPNG().flatMap(UIImage.init(data:)) else { return XCTFail("photo \(name) vide") }
        let attachment = XCTAttachment(image: image)
        attachment.name = "kernel-coffre-ajouter-\(name)\(look.suffix)-\(Bundle.main.preferredLocalizations.first ?? "fr")"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
