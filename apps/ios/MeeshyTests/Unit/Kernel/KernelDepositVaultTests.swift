import CryptoKit
import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — ce que l'ouverture d'un coffre fait pour l'ajout sans code : prouver, épingler, lire, convertir, retirer, régler.
@MainActor
final class KernelDepositVaultTests: XCTestCase {

    private static let folders = KernelCategory.allCases.map(\.rawValue).sorted()

    // MARK: - Approvisionner

    func test_opening_givesAKeyToEveryOpenFolder_andPinsIt() async throws {
        let bench = KernelDepositBench()
        try await bench.open(ownCodes: [.video])
        let open = Self.folders.filter { $0 != "VIDEO" }

        await bench.until({ bench.pin?.keys.count == open.count }, "une clé épinglée par dossier ouvert")

        let calls = await bench.gateway.calls
        XCTAssertEqual(calls, open.map(FakeDepositGateway.Call.key), "un dossier à code propre attend que son code l'ouvre")
        XCTAssertEqual(bench.ring.keys.keys.sorted(), open)
        let served = await bench.gateway.pairs
        XCTAssertEqual(bench.pin?.keys, served.mapValues(\.publicKey))
    }

    /// L'ajout sans code est coupé : l'ouverture n'offre rien. Annoncé coffre ouvert, il reçoit ses clés sans rouvrir.
    func test_theFeatureIsOff_theOpeningOffersNoKey_untilItIsAnnounced() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel()
        await bench.service.serveStatus(try bench.status(available: false))
        await model.refresh()
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        await bench.settled()
        let quiet = await bench.gateway.calls
        XCTAssertEqual(quiet, [])

        await bench.service.serveStatus(try bench.status())
        await model.refresh()
        await bench.until({ bench.pin?.keys.count == Self.folders.count }, "une clé par dossier, dès l'annonce")
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls, Self.folders.map(FakeDepositGateway.Call.key))
    }

    /// L'état se lit avant l'envoi du code, puis de nouveau coffre ouvert : les paires ne partent qu'une fois.
    func test_theStatusIsReadAgainOnceTheVaultIsOpen_offersItsKeysOnce() async throws {
        let bench = KernelDepositBench()
        let model = try await bench.open()
        await bench.until({ bench.pin?.keys.count == Self.folders.count }, "une clé par dossier")
        await model.refresh()
        await bench.settled()
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls, Self.folders.map(FakeDepositGateway.Call.key))
    }

    func test_theRouteFails_theOpeningAndTheKeepSucceed() async throws {
        let bench = KernelDepositBench()
        await bench.gateway.failKeys(with: URLError(.notConnectedToInternet))
        let model = try await bench.open()

        let isKept = await model.add(Self.photo())

        XCTAssertTrue(isKept)
        XCTAssertNil(model.lastError)
        await bench.settled()
        XCTAssertEqual(bench.pin?.keys ?? [:], [:])
    }

    func test_theAnswerAfterALock_pinsNothing() async throws {
        let bench = KernelDepositBench()
        await bench.gateway.holdKeys()
        let model = try await bench.open()
        await bench.until({ await bench.gateway.calls.isEmpty == false }, "une première paire offerte")

        await model.leave().value
        await bench.gateway.releaseKeys()
        await bench.settled()

        XCTAssertEqual(bench.pin?.keys ?? [:], [:])
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls.count, 1, "rien ne repart une fois le coffre fermé")
    }

    /// Une garde ne tient que les clés de ses dossiers : NOTRE paire s'épingle quand même, celle d'un autre ne se prouve plus.
    func test_keysNarrowedMeanwhile_ourOwnPairIsPinned_anotherDevicesIsNot() async throws {
        let bench = KernelDepositBench()
        await bench.gateway.holdKeys()
        await bench.gateway.hold(try bench.pair(.video).pair)
        let model = try await bench.open()
        model.narrowKeys(to: [.image])

        await bench.gateway.releaseKeys()
        await bench.until({ bench.pin?.keys.count == 3 }, "les trois paires d'ici")
        await bench.settled()

        XCTAssertNil(bench.pin?.keys["VIDEO"])
        XCTAssertEqual(Array(bench.ring.keys.keys), ["IMAGE"], "la clé de dépôt ne survit pas à celle du dossier")
    }

    func test_closingAKeep_waitsForTheKeysUnderWay_butNotForever() async throws {
        let bench = KernelDepositBench()
        await bench.gateway.holdKeys()
        try await bench.open()
        let start = ContinuousClock.now
        await bench.ring.settle(atMost: .milliseconds(100))
        XCTAssertLessThan(ContinuousClock.now - start, .seconds(2))

        await bench.gateway.releaseKeys()
        await bench.ring.settle(atMost: .seconds(5))
        XCTAssertEqual(bench.pin?.keys.count, Self.folders.count)
    }

    // MARK: - Prouver

    func test_aServedPairThatFailsItsProof_isNeverPinned_norReplaced() async throws {
        let bench = KernelDepositBench()
        try await bench.open()
        await bench.until({ bench.pin?.keys.count == Self.folders.count }, "une première ouverture épinglée")
        let foreign = try KernelDepositKey.generated(for: "IMAGE", in: bench.vault(), folderKey: KernelCrypto.randomKey(), box: bench.box).pair
        let before = await bench.gateway.calls.count

        let model = try await bench.open(keys: [foreign])
        await bench.settled()

        XCTAssertNil(bench.pin?.keys["IMAGE"])
        XCTAssertNil(bench.ring.keys["IMAGE"])
        let asked = await bench.gateway.calls.dropFirst(before)
        XCTAssertFalse(asked.contains(.key("IMAGE")))
        XCTAssertTrue(model.isReadable(.image), "le dossier reste ouvert")
    }

    func test_servedPairsThatPassTheirProof_arePinned_withoutAskingAgain() async throws {
        let bench = KernelDepositBench()
        let pairs = try KernelCategory.allCases.map { try bench.pair($0).pair }
        try await bench.open(keys: pairs)
        await bench.settled()

        XCTAssertEqual(bench.pin?.keys.count, Self.folders.count)
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls, [])
    }

    /// Ce que le trousseau refuse d'écrire ne vaut pas : le code se demande, et aucune autre paire ne part.
    func test_aPinTheKeychainRefuses_asksForTheCode_andOffersNoKey() async throws {
        let bench = KernelDepositBench()
        bench.pins.keychain.refusesWrites = true

        let model = try await bench.open(keys: [try bench.pair(.image).pair])
        await bench.settled()

        XCTAssertEqual(bench.pin?.keys, [:])
        XCTAssertTrue(model.asksCodeOnAdd)
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls, [])
    }

    func test_theVaultRememberedUnderAnotherName_pinsNothing_andWritesNothing() async throws {
        let bench = KernelDepositBench()
        var pin = KernelDepositPin()
        pin.setting = KernelDepositPin.Setting(seal: try bench.seal(1, requiresCode: false, naming: "ffffffffffffffffffffffff"), requiresCode: false, version: 1)
        try bench.pins.save(pin, for: KernelDepositBench.account)

        let model = try await bench.open(keys: [try bench.pair(.image).pair])
        await bench.settled()

        XCTAssertEqual(bench.pin?.keys ?? [:], [:])
        XCTAssertTrue(model.asksCodeOnAdd)
        XCTAssertFalse(bench.ring.canChangeSetting)
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls, [])
    }

    /// L'écho de sa propre création arrive après l'épingle : le coffre relu est le même, elle reste.
    func test_anEchoThatRereadsTheSameVault_keepsThePin_anotherVaultErasesIt() async throws {
        let bench = KernelDepositBench()
        let model = try await bench.open()
        await bench.until({ bench.pin?.keys.count == Self.folders.count }, "l'épingle")

        await model.stateChanged(KernelStateEvent(reason: "created", epoch: 1, at: Date(), origin: "autre"))?.value
        XCTAssertEqual(bench.pin?.keys.count, Self.folders.count)

        await bench.service.serveStatus(try bench.status(vaultId: "ffffffffffffffffffffffff"))
        await model.refresh()
        XCTAssertEqual(bench.pin?.keys, [:])
    }

    // MARK: - Lire

    func test_deposits_readLikeTheOthers_convertedOrNot_andTheUnreadableOnesAreSaid() async throws {
        let bench = KernelDepositBench()
        let image = try bench.pair(.image), stranger = try bench.pair(.image)
        let model = try await bench.open(keys: [image.pair])
        await bench.service.serve(rows: [
            try bench.row("attente", .image, .waiting(image.key)), try bench.row("convertie", .image, .converted),
            try bench.row("etrangere", .image, .waiting(stranger.key)),
            try bench.row("abimee", .image, .converted, manifestKey: KernelCrypto.randomKey()),
        ])

        await model.loadEntries(.image)

        XCTAssertEqual(model.entries[.image]?.map(\.id), ["attente", "convertie"])
        XCTAssertEqual(model.entries[.image]?.allSatisfy(\.row.isDeposit), true, "le détail dit « Ajouté sans code »")
        XCTAssertEqual(model.unreadableDeposits[.image]?.map(\.id), ["etrangere", "abimee"])
    }

    func test_content_ofADeposit_opensWithTheDepositKey() async throws {
        let bench = KernelDepositBench()
        let image = try bench.pair(.image)
        let dek = KernelCrypto.randomKey()
        let plain = Data(repeating: 9, count: 10)
        let model = try await bench.open(keys: [image.pair])
        await bench.service.serve(rows: [try bench.row("attente", .image, .waiting(image.key), dek: dek)],
                                  parts: try KernelCrypto.sealParts(plain, dek: dek))
        await model.loadEntries(.image)

        let read = try await model.content(of: try XCTUnwrap(model.entries[.image]?.first))

        XCTAssertEqual(read, plain)
    }

    func test_depositKeys_dieWithTheKeysOfTheirFolders() async throws {
        let exits: [(String, @MainActor (KernelVaultModel) -> Void, [String])] = [
            ("fermer un dossier", { $0.closeCategories([.image]) }, ["VIDEO"]),
            ("réduire", { $0.narrowKeys(to: [.image]) }, ["IMAGE"]),
            ("sortir", { $0.forgetKeys(.left) }, []),
        ]
        for (name, leave, left) in exits {
            let bench = KernelDepositBench()
            let model = try await bench.open(requiresCode: true, version: 1, keys: [try bench.pair(.image).pair, try bench.pair(.video).pair])
            XCTAssertEqual(bench.ring.keys.count, 2)

            leave(model)

            XCTAssertEqual(bench.ring.keys.keys.sorted(), left, name)
        }
    }

    // MARK: - Convertir

    func test_opening_convertsWhatWaits_pageAfterPage_untilAnEmptyOne() async throws {
        for forKeeping in [false, true] {
            let bench = KernelDepositBench()
            let image = try bench.pair(.image), stranger = try bench.pair(.image)
            let dek = KernelCrypto.randomKey()
            await bench.gateway.serve([try bench.unconverted("1", for: image.key, dek: dek), try bench.unconverted("2", for: stranger.key),
                                       try bench.unconverted("3", for: image.key)], by: 2)
            let model = try await bench.open(unconverted: 3, keys: [image.pair], forKeeping: forKeeping)
            if forKeeping { model.narrowKeys(to: [.document]) }

            await bench.until({ await bench.gateway.calls.contains(.unconverted(after: "3")) }, "la page vide")

            let calls = await bench.gateway.calls.filter { if case .key = $0 { false } else { true } }
            XCTAssertEqual(calls, [.unconverted(after: nil), .convert(["1"], unreadable: ["2"]), .unconverted(after: "2"),
                                   .convert(["3"], unreadable: []), .unconverted(after: "3")])
            let converted = await bench.gateway.converted
            let wrapped = try XCTUnwrap(converted.first).wrappedDek
            XCTAssertEqual(try KernelCrypto.unwrapDepositedItemKey(wrapped, folderKey: bench.folderKey(.image), clientItemId: "c-1"), dek)
        }
    }

    /// Le compte de l'état voit aussi les dossiers que cette session ne voit pas : la passe s'arrête à la page vide, pas au compte.
    func test_whatWaitsInAClosedFolder_costsOneEmptyPage() async throws {
        let bench = KernelDepositBench()
        try await bench.open(unconverted: 1, keys: [try bench.pair(.image).pair], ownCodes: [.video])
        await bench.until({ await bench.gateway.calls.contains(.unconverted(after: nil)) }, "la première page")
        await bench.settled()

        let pages = await bench.gateway.calls.filter { if case .unconverted = $0 { true } else { false } }
        XCTAssertEqual(pages, [.unconverted(after: nil)])
    }

    func test_codeRequired_aKeepConvertsNothing_theKernelItselfDoes() async throws {
        for forKeeping in [false, true] {
            let bench = KernelDepositBench()
            try await bench.open(requiresCode: true, version: 1, unconverted: 1, keys: [try bench.pair(.image).pair], forKeeping: forKeeping)
            await bench.settled()

            let calls = await bench.gateway.calls
            XCTAssertEqual(calls, forKeeping ? [] : [.unconverted(after: nil)])
        }
    }

    /// La passe tient des clés de dossier : fermer le coffre la coupe, sans attendre la réponse en vol.
    func test_closingTheVault_cutsTheConversionUnderWay() async throws {
        let bench = KernelDepositBench()
        let model = try await bench.open(keys: [try bench.pair(.image).pair])
        await bench.gateway.holdPages()
        let pass = try XCTUnwrap(bench.ring.convert())
        await bench.until({ await bench.gateway.calls.contains(.unconverted(after: nil)) }, "la première page, demandée")
        var isOver = false
        let watch = Task { await pass.value; isOver = true }

        await model.leave().value

        await bench.until({ isOver }, "la fin de la passe")
        await bench.gateway.holdPages(false)
        await watch.value
    }

    // MARK: - Retirer

    func test_unreadableDeposits_areRemovedInOneGesture() async throws {
        let bench = KernelDepositBench()
        let image = try bench.pair(.image), stranger = try bench.pair(.image)
        let model = try await bench.open(keys: [image.pair])
        await bench.settled()
        let before = await bench.gateway.calls.count
        await bench.service.serve(rows: [
            try bench.row("lisible", .image, .waiting(image.key)), try bench.row("e1", .image, .waiting(stranger.key)),
            try bench.row("e2", .image, .waiting(stranger.key)), try bench.row("abimee", .image, .converted, manifestKey: KernelCrypto.randomKey()),
        ])

        await model.removeUnreadableDeposits(in: .image)

        let calls = await Array(bench.gateway.calls.dropFirst(before))
        XCTAssertEqual(calls, [.convert([], unreadable: ["e1", "e2"]), .discard(["e1", "e2"])],
                       "la passerelle n'efface que ce qu'on lui a dit illisible")
        let deleted = await bench.service.deleted
        XCTAssertEqual(deleted, ["abimee"])
        XCTAssertNil(model.lastError)
    }

    /// Une liste partie avant le retrait rapporte encore l'ajout illisible : elle ne le ramène pas (#24586).
    func test_unreadableDeposits_removedDuringAListing_neverComeBack() async throws {
        let bench = KernelDepositBench()
        let image = try bench.pair(.image), stranger = try bench.pair(.image)
        let model = try await bench.open(keys: [image.pair])
        await bench.settled()
        let readable = try bench.row("lisible", .image, .waiting(image.key))
        await bench.service.serve(rows: [readable, try bench.row("e1", .image, .waiting(stranger.key))])
        await bench.service.hold(.items)

        let removing = Task { await model.removeUnreadableDeposits(in: .image) }
        await bench.service.untilWaiting(at: .items)
        let listing = Task { await model.loadEntries(.image) }
        await bench.until({ await bench.service.waiting(at: .items) == 2 }, "la liste en vol")
        await bench.service.releaseOne(.items)
        await bench.until({ await bench.gateway.calls.contains(.discard(["e1"])) }, "le retrait")
        await bench.until({ await bench.service.waiting(at: .items) == 2 }, "la relecture après le retrait")
        await bench.service.releaseOne(.items)
        _ = await listing.value

        XCTAssertEqual(model.unreadableDeposits[.image], [])
        XCTAssertEqual(model.entries[.image]?.map(\.id), ["lisible"])
        await bench.service.serve(rows: [readable])
        await bench.service.release(.items)
        await removing.value
        XCTAssertEqual(model.unreadableDeposits[.image], [])
    }

    /// Sans clé de dépôt pour le dossier, l'appareil ne sait pas : l'ajout se dit, il ne se retire pas d'ici.
    func test_aDepositThisDeviceCannotJudge_isShown_butNotRemovable() async throws {
        let bench = KernelDepositBench()
        let elsewhere = try bench.pair(.image)
        let model = try await bench.open(requiresCode: true, version: 1)
        await bench.service.serve(rows: [try bench.row("recente", .image, .waiting(elsewhere.key))])

        await model.loadEntries(.image)

        XCTAssertEqual(model.unreadableDeposits[.image]?.count, 1)
        XCTAssertEqual(model.removableDeposits(in: .image), [])
    }

    /// Un autre appareil a offert la clé du dossier IMAGE : elle n'est prouvée ici qu'au retour des clés.
    private func openedBeforeItsKey(_ bench: KernelDepositBench, _ rows: (KernelDepositKey) throws -> [KernelItemRow]) async throws -> KernelVaultModel {
        let elsewhere = try bench.pair(.image)
        await bench.gateway.hold(elsewhere.pair)
        await bench.gateway.holdKeys()
        let model = try await bench.open()
        await bench.service.serve(rows: try rows(elsewhere.key))
        return model
    }

    /// Une liste lue avant que la clé du dossier soit prouvée ne juge rien : la relecture échoue, rien ne s'efface.
    func test_theRereadFails_afterAKeyWasAdopted_nothingIsMarkedNorErased() async throws {
        let bench = KernelDepositBench()
        let model = try await openedBeforeItsKey(bench) { [try bench.row("recente", .image, .waiting($0))] }
        await model.loadEntries(.image)
        XCTAssertEqual(model.unreadableDeposits[.image]?.map(\.id), ["recente"])
        await bench.service.failItems(of: .image, with: URLError(.notConnectedToInternet))
        await bench.gateway.releaseKeys()
        await bench.until({ bench.ring.keys["IMAGE"] != nil }, "la clé d'un autre appareil, prouvée")

        await model.removeUnreadableDeposits(in: .image)
        await bench.settled()

        let calls = await bench.gateway.calls.filter { if case .key = $0 { false } else { true } }
        XCTAssertEqual(calls, [])
        let deleted = await bench.service.deleted
        XCTAssertEqual(deleted, [])
        XCTAssertNotNil(model.lastError)
    }

    func test_aKeyProvedAfterTheListing_relistsTheFolder() async throws {
        let bench = KernelDepositBench()
        let model = try await openedBeforeItsKey(bench) { [try bench.row("recente", .image, .waiting($0))] }
        await model.loadEntries(.image)
        XCTAssertEqual(model.entries[.image]?.count, 0)

        await bench.gateway.releaseKeys()

        await bench.until({ model.entries[.image]?.map(\.id) == ["recente"] }, "l'ajout, lisible")
        XCTAssertEqual(model.unreadableDeposits[.image]?.count, 0)
    }

    func test_aKeyProvedDuringTheListing_isUsedByIt() async throws {
        let bench = KernelDepositBench()
        let model = try await openedBeforeItsKey(bench) { [try bench.row("recente", .image, .waiting($0))] }
        await bench.service.hold(.items)
        let listing = Task { await model.loadEntries(.image) }
        await bench.service.untilWaiting(at: .items)

        await bench.gateway.releaseKeys()
        await bench.until({ bench.ring.keys["IMAGE"] != nil }, "la clé, prouvée")
        await bench.service.release(.items)
        _ = await listing.value

        XCTAssertEqual(model.entries[.image]?.map(\.id), ["recente"])
        XCTAssertEqual(model.unreadableDeposits[.image]?.count, 0)
    }

    /// Un autre appareil l'a dite illisible ; la clé d'ici l'ouvre juste avant l'effacement : elle reste.
    func test_aRowThatOpensJustBeforeItsRemoval_isKept() async throws {
        let bench = KernelDepositBench()
        let model = try await openedBeforeItsKey(bench) {
            [try bench.row("abimee", .image, .converted, manifestKey: KernelCrypto.randomKey()),
             try bench.row("recente", .image, .waiting($0), isMarked: true)]
        }
        await bench.service.hold(.delete)
        let removal = Task { await model.removeUnreadableDeposits(in: .image) }
        await bench.service.untilWaiting(at: .delete)

        await bench.gateway.releaseKeys()
        await bench.until({ bench.ring.keys["IMAGE"] != nil }, "la clé, prouvée")
        await bench.service.release(.delete)
        await removal.value

        let deleted = await bench.service.deleted
        XCTAssertEqual(deleted, ["abimee"])
        let calls = await bench.gateway.calls.filter { if case .key = $0 { false } else { true } }
        XCTAssertEqual(calls, [])
        XCTAssertNil(model.lastError)
    }

    // MARK: - Messages gardés

    private static func texts(_ model: KernelVaultModel) -> [String?]? {
        model.keptShelf.entries?.map {
            if case .message(_, _, _, let excerpt, _, _, _) = $0.summary { excerpt } else { nil }
        }
    }

    /// L'étagère lue avant que la clé du dossier soit prouvée ici.
    private func shelfReadBeforeItsKey(_ bench: KernelDepositBench, messages: [String]) async throws -> KernelVaultModel {
        let elsewhere = try await bench.foundMessagesElsewhere()
        for id in messages { try await bench.keepMessage(id, for: elsewhere) }
        let model = try await bench.open()
        await model.openShelf()
        return model
    }

    func test_messages_aKeyProvedAfterTheReading_rereadsThemFromTheStart() async throws {
        let bench = KernelDepositBench(messagesByPage: 1)
        let model = try await shelfReadBeforeItsKey(bench, messages: ["m1", "m2"])
        await model.readShelf(fromStart: false)
        XCTAssertEqual(Self.texts(model), [nil, nil])

        await bench.gateway.releaseKeys()

        await bench.until({ Self.texts(model) == ["m2"] }, "la première page, lisible")
        await model.readShelf(fromStart: false)
        XCTAssertEqual(Self.texts(model), ["m2", "m1"])
    }

    func test_messages_aKeyProvedDuringTheReading_isUsedByIt() async throws {
        let bench = KernelDepositBench()
        let elsewhere = try await bench.foundMessagesElsewhere()
        try await bench.keepMessage("m1", for: elsewhere)
        let model = try await bench.open()
        await bench.messages.whileListing { [gateway = bench.gateway] in
            await gateway.releaseKeys()
            await bench.until({ bench.ring.keys[KernelKept.folder] != nil }, "la clé, prouvée")
        }

        await model.openShelf()

        XCTAssertEqual(Self.texts(model), ["m1"])
        XCTAssertFalse(model.keptShelf.isReading)
    }

    func test_messages_aKeyProvedDuringTheNextPage_rereadsThemFromTheStart() async throws {
        let bench = KernelDepositBench(messagesByPage: 1)
        let model = try await shelfReadBeforeItsKey(bench, messages: ["m1", "m2"])
        await bench.messages.whileListing { [gateway = bench.gateway] in
            await gateway.releaseKeys()
            await bench.until({ bench.ring.keys[KernelKept.folder] != nil }, "la clé, prouvée")
        }

        await model.readShelf(fromStart: false)

        XCTAssertEqual(Self.texts(model), ["m2"])
        await model.readShelf(fromStart: false)
        XCTAssertEqual(Self.texts(model), ["m2", "m1"])
    }

    /// La clé se prouve pendant la première page, qui se relit et finit sur la MÊME suite : une puce sans ligne la demande quand
    /// même, jusqu'à pouvoir se dire vide.
    func test_messages_aRereadOfTheSamePage_doesNotLeaveAChipWithoutLinesWaiting() async throws {
        let bench = KernelDepositBench(messagesByPage: 1)
        let elsewhere = try await bench.foundMessagesElsewhere()
        for id in ["m1", "m2"] { try await bench.keepMessage(id, for: elsewhere) }
        let model = try await bench.open()
        await bench.messages.whileListing { [gateway = bench.gateway, messages = bench.messages] in
            await gateway.releaseKeys()
            await bench.until({ bench.ring.keys[KernelKept.folder] != nil }, "la clé, prouvée")
            // La relecture dure assez pour que l'écran se redessine avant sa fin.
            await messages.whileListing { try? await Task.sleep(for: .milliseconds(200)) }
        }

        let screen = RenderedScreen(KernelKeptShelfView(model: model, folder: .publications, emptySymbol: "link", empty: "vide") { _ in EmptyView() })
        defer { screen.dismount() }

        await bench.until({ model.keptShelf.isKnownEmpty(.publications) }, "tout est lu, la puce se dit vide")
        XCTAssertEqual(Self.texts(model), ["m2", "m1"])
    }

    /// La relecture a échoué : la ligne se dit encore illisible, et s'ouvre avec la clé d'ici. Elle reste.
    func test_messages_aLineThatOpensNow_isNotDeleted() async throws {
        let bench = KernelDepositBench()
        let model = try await shelfReadBeforeItsKey(bench, messages: ["m1"])
        let line = try XCTUnwrap(model.keptShelf.entries?.first)
        await bench.messages.failLists()
        await bench.gateway.releaseKeys()
        await bench.until({ model.keptShelf.hasFailed }, "la relecture, ratée")
        XCTAssertEqual(model.keptShelf.entries, [line])
        await bench.messages.failLists(false)

        await model.deleteKept(line)

        let held = await bench.messages.rows.map(\.id)
        XCTAssertEqual(held, ["m1"])
        XCTAssertEqual(Self.texts(model), ["m1"])
        XCTAssertNil(model.lastError)
    }

    func test_messages_aFailedReread_isTriedAgainFromTheStart() async throws {
        let bench = KernelDepositBench()
        let model = try await shelfReadBeforeItsKey(bench, messages: ["m1"])
        await bench.messages.failLists()
        await bench.gateway.releaseKeys()
        await bench.until({ model.keptShelf.hasFailed }, "la relecture, ratée")
        await bench.messages.failLists(false)

        await model.readShelf(fromStart: false)

        XCTAssertEqual(Self.texts(model), ["m1"])
    }

    /// Sans la clé, l'appareil ne sait pas : la ligne se dit, elle ne se supprime pas d'ici.
    func test_messages_aLineThisDeviceCannotJudge_isShown_butNotDeleted() async throws {
        let bench = KernelDepositBench()
        let model = try await shelfReadBeforeItsKey(bench, messages: ["m1"])
        let line = try XCTUnwrap(model.keptShelf.entries?.first)
        XCTAssertFalse(model.canDeleteKept(line))

        await model.deleteKept(line)

        let held = await bench.messages.rows.map(\.id)
        XCTAssertEqual(held, ["m1"])
        XCTAssertEqual(model.keptShelf.entries, [line])
    }

    func test_messages_aLineItsKeyDoesNotOpen_isDeleted() async throws {
        let bench = KernelDepositBench()
        let stranger = try KernelDepositKey.generated(for: KernelKept.folder, in: bench.vault(), folderKey: KernelCrypto.randomKey(), box: bench.box).key
        _ = try await bench.foundMessagesElsewhere()
        try await bench.keepMessage("m1", for: stranger)
        await bench.gateway.releaseKeys()
        let model = try await bench.open()
        await model.openShelf()
        await bench.until({ bench.ring.keys[KernelKept.folder] != nil }, "la clé, prouvée")
        await bench.settled()
        let line = try XCTUnwrap(model.keptShelf.entries?.first)
        XCTAssertTrue(model.canDeleteKept(line))

        await model.deleteKept(line)

        let held = await bench.messages.rows
        XCTAssertEqual(held, [])
        XCTAssertEqual(model.keptShelf.entries, [])
        XCTAssertNil(model.lastError)
    }

    /// La relecture que la clé déclenche croise une suppression : la ligne supprimée ne revient pas.
    func test_messages_aRereadDuringADeletion_doesNotBringTheLineBack() async throws {
        let bench = KernelDepositBench()
        let model = try await shelfReadBeforeItsKey(bench, messages: ["m1"])
        let master = try XCTUnwrap(model.masterKeyIfOpen)
        let own = KernelKeptFolder(account: KernelDepositBench.account, key: try await KernelKeptFolder.ensureKey(
            masterKey: master, session: "s", service: bench.messages, isInside: { true }), session: "s", service: bench.messages, isInside: { true })
        _ = try await own.keep(try KernelKeptVaultTests.parcel(KernelKeptVaultTests.message("avec le code")).draft, recheck: { nil })
        await model.readShelf(fromStart: true)
        XCTAssertEqual(Self.texts(model), ["avec le code", nil])
        await bench.messages.whileDeleting { [gateway = bench.gateway] in
            await gateway.releaseKeys()
            await bench.until({ await Self.texts(model) == ["m1"] }, "la relecture, pendant la suppression")
        }

        await model.deleteKept(try XCTUnwrap(model.keptShelf.entries?.first))

        XCTAssertEqual(Self.texts(model), ["m1"])
    }

    // MARK: - Un message, une fois (#26486)

    /// Gardé avec le code : le même message, même modifié depuis, ne se garde pas deux fois, où qu'il soit dans la liste.
    func test_keep_aMessageAlreadyInTheKernel_isRecognised_evenEdited() async throws {
        let gateway = FakeKeptGateway(pageSize: 1), exported = Data((0..<64).map { UInt8($0) }), master = KernelCrypto.randomKey()
        let vault = KernelKeptVaultTests()
        func keep(_ message: KernelKeptMessage) async throws -> KernelKeptOutcome? {
            try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0.keep(try KernelKeptVaultTests.parcel(message))
        }
        var other = KernelKeptVaultTests.message()
        other.ref = KernelKeptOrigin(conversationId: "c1", messageId: "m2", wasE2EE: false)
        guard case .kept = try await keep(KernelKeptVaultTests.message()), case .kept = try await keep(other) else { return XCTFail("ils n'y étaient pas") }

        let again = try await keep(KernelKeptVaultTests.message()), edited = try await keep(KernelKeptVaultTests.message("Bonsoir"))

        XCTAssertEqual(again, .alreadyKept(id: "k0"))
        XCTAssertEqual(edited, .alreadyKept(id: "k0"))
        let rows = await gateway.rows
        XCTAssertEqual(rows.count, 2)
    }

    /// Une ligne encore servie dont les fichiers sont partis ne tient lieu de rien.
    func test_keep_aMessageWhoseFilesAreGone_isKeptAgain() async throws {
        let gateway = FakeKeptGateway(), exported = Data((0..<64).map { UInt8($0) }), master = KernelCrypto.randomKey()
        let vault = KernelKeptVaultTests()
        guard case .kept = try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0.keep(try KernelKeptVaultTests.parcel()) else {
            return XCTFail("il n'y était pas")
        }
        await gateway.dropParts()

        let again = try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0.keep(try KernelKeptVaultTests.parcel())

        guard case .kept = again else { return XCTFail("gardé de nouveau") }
        let rows = await gateway.rows
        XCTAssertEqual(rows.count, 2)
    }

    /// Une liste qui ne se lit pas n'empêche jamais de garder.
    func test_keep_whileTheListRefuses_keepsTheMessage() async throws {
        let gateway = FakeKeptGateway(), exported = Data((0..<64).map { UInt8($0) }), master = KernelCrypto.randomKey()
        let vault = KernelKeptVaultTests()
        guard case .kept = try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0.keep(try KernelKeptVaultTests.parcel()) else {
            return XCTFail("il n'y était pas")
        }
        await gateway.failLists()

        let again = try await vault.openedModel(gateway: gateway, exportKey: exported, masterKey: master).0.keep(try KernelKeptVaultTests.parcel())

        guard case .kept = again else { return XCTFail("gardé quand même") }
        let rows = await gateway.rows
        XCTAssertEqual(rows.count, 2)
    }

    /// Ajouté sans code, donc par n'importe qui : la même version suffit si tout s'y relit, une autre ne prend pas la place du message.
    func test_keep_aMessageAddedWithoutTheCode_isRecognised_onlyInTheSameVersion() async throws {
        let bench = KernelDepositBench()
        let model = try await shelfReadBeforeItsKey(bench, messages: ["Bonjour"])
        await bench.gateway.releaseKeys()
        await bench.until({ Self.texts(model) == ["Bonjour"] }, "la clé d'ajout, prouvée")
        func parcel(_ content: String) throws -> KernelKeptParcel {
            try KernelKeptVaultTests.parcel(KernelKeptVaultTests.message(content), account: KernelDepositBench.account)
        }

        let same = await model.keep(try parcel("Bonjour"))
        XCTAssertEqual(same, .alreadyKept(id: "Bonjour"))

        guard case .kept = await model.keep(try parcel("Bonsoir")) else { return XCTFail("une autre version se range à côté") }
        let rows = await bench.messages.rows
        XCTAssertEqual(rows.count, 2)
    }

    /// Une fausse photo de même type et de même taille, ajoutée sans code sous l'identifiant du message : la vraie se garde quand même.
    func test_keep_aForgedPhotoAddedWithoutTheCode_neverTakesThePlaceOfTheTrueOne() async throws {
        let bench = KernelDepositBench()
        let elsewhere = try await bench.foundMessagesElsewhere()
        let message = KernelKeptVaultTests.message(pieces: [KernelKeptPiece(mimeType: "image/jpeg", name: "photo.jpg")])
        let photo = Data(repeating: 1, count: 3_000)
        try await bench.keepMessage("faux", message, files: [Data(repeating: 2, count: 3_000)], for: elsewhere)
        let model = try await bench.open()
        await model.openShelf()
        await bench.gateway.releaseKeys()
        await bench.until({ model.keptShelf.entries?.first?.object != nil }, "la clé d'ajout, prouvée")
        func parcel() throws -> KernelKeptParcel { try KernelKeptVaultTests.parcel(message, files: [photo], account: KernelDepositBench.account) }

        guard case .kept(let id) = await model.keep(try parcel()) else { return XCTFail("la vraie photo se garde") }

        let again = await model.keep(try parcel())
        XCTAssertEqual(again, .alreadyKept(id: id), "gardée avec le code, elle suffit ensuite")
        let rows = await bench.messages.rows
        XCTAssertEqual(rows.count, 2)
    }

    // MARK: - Régler

    func test_codeRequired_offersNoKey_untilItIsTurnedOff() async throws {
        let bench = KernelDepositBench()
        let model = try await bench.open(requiresCode: true, version: 4)
        await bench.settled()
        let quiet = await bench.gateway.calls
        XCTAssertEqual(quiet, [])
        XCTAssertTrue(model.asksCodeOnAdd)

        await bench.service.serveStatus(try bench.status(version: 5))
        await model.setCodeOnAdd(false)

        XCTAssertFalse(model.asksCodeOnAdd)
        XCTAssertNil(model.lastError)
        await bench.until({ bench.pin?.keys.count == Self.folders.count }, "les clés, dès le réglage coupé")
        let calls = await bench.gateway.calls
        XCTAssertEqual(calls.first, .setting(requiresCode: false, version: 5), "au-dessus de la plus haute version connue")
        let revoked = await bench.service.lockedSessions
        XCTAssertEqual(revoked, [], "régler ne referme pas le coffre")
    }

    func test_anotherDeviceDecidedFirst_itsChoiceShows_andOursIsNotSentAgain() async throws {
        let bench = KernelDepositBench()
        let model = try await bench.open()
        await bench.gateway.conflict(with: KernelDepositSettingReply(requiresCode: true, settingSeal: try bench.seal(7, requiresCode: true), settingVersion: 7))
        await bench.service.serveStatus(try bench.status(requiresCode: true, version: 7))

        await model.setCodeOnAdd(true)

        XCTAssertTrue(model.asksCodeOnAdd)
        XCTAssertEqual(bench.pin?.setting?.version, 7)
        XCTAssertNil(model.lastError)
        let sent = await bench.gateway.calls.filter { if case .setting = $0 { true } else { false } }
        XCTAssertEqual(sent.count, 1)
    }

    /// Le serveur peut imposer le code sur parole ; il ne peut pas en dispenser.
    func test_theServerHardensOnItsWord_neverRelaxes() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel(requiresCode: true, version: 1)
        await model.refresh()
        XCTAssertTrue(model.asksCodeOnAdd)

        await bench.service.serveStatus(try bench.status())
        await model.refresh()
        XCTAssertTrue(model.asksCodeOnAdd, "seule une ouverture relâche, sceau à l'appui")
    }

    /// L'état demandé sous un compte ne juge pas l'épingle du suivant, ni la sienne une fois ce compte parti.
    func test_theAccountChangesWhileTheStatusIsRead_neitherPinMoves() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel(requiresCode: true, version: 1)
        for (account, vaultId) in [(KernelDepositBench.account, "abcdef0123456789abcdef01"), ("compte-b", "bbbbbbbbbbbbbbbbbbbbbbbb")] {
            var pin = KernelDepositPin()
            pin.pin("cle-de-\(account)", of: "IMAGE", in: try bench.vault(vaultId))
            try bench.pins.save(pin, for: account)
        }
        let accounts = [KernelDepositBench.account, "compte-b"]
        let before = accounts.map(bench.pins.pin(for:))
        await bench.service.hold(.status)
        let reading = Task { await model.refresh() }
        await bench.service.untilWaiting(at: .status)

        bench.activeAccount = "compte-b"
        await bench.service.release(.status)
        _ = await reading.value

        XCTAssertEqual(accounts.map(bench.pins.pin(for:)), before)
        XCTAssertFalse(model.asksCodeOnAdd, "le réglage d'un compte ne vaut pas pour l'autre")
        if case .failed = model.phase {} else { XCTFail("l'écran offre « Réessayer », il ne charge pas sans fin : \(model.phase)") }
    }

    /// « Indisponible » pour un compte ne se dit pas du suivant : l'écran offre « Réessayer », que cette réponse ôterait.
    func test_theAccountChangesWhileTheStatusIsRead_anUnavailableKernelIsNotTheNextOne() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel()
        await bench.service.failStatusReads(with: KernelServiceError.unavailable)
        await bench.service.hold(.status)
        let reading = Task { await model.refresh() }
        await bench.service.untilWaiting(at: .status)

        bench.activeAccount = "compte-b"
        await bench.service.release(.status)
        _ = await reading.value

        if case .failed = model.phase {} else { XCTFail("l'écran offre « Réessayer » : \(model.phase)") }
    }

    /// La pause servie au premier compte ne se montre pas au second, arrivé pendant l'essai ou pendant la relecture qui le suit.
    func test_theAccountChangesDuringARefusedCode_itsPauseIsNotShownToTheNext() async throws {
        let moments: [(step: MockKernelService.Step, readingFails: Bool)] = [(.unlockFinish, true), (.status, false), (.status, true)]
        for (step, readingFails) in moments {
            let bench = KernelDepositBench()
            let model = try bench.makeModel()
            await model.refresh()
            let before = model.phase
            await bench.service.rejectNextUnlock(with: KernelUnlockFailure(consecutiveFailures: 3, lockedUntil: Date().addingTimeInterval(3_600),
                                                                           destroyed: false, attemptsBeforeNextConsequence: 1, nextFailureDestroys: false))
            await bench.service.hold(.unlockFinish)
            let attempt = Task { await model.unlock(code: "code-du-kernel-1") }
            await bench.service.untilWaiting(at: .unlockFinish)
            await bench.service.failStatusReads(readingFails)
            if step == .status {
                await bench.service.hold(.status)
                await bench.service.release(.unlockFinish)
                await bench.service.untilWaiting(at: .status)
            }

            bench.activeAccount = "compte-b"
            await bench.service.release(step)
            _ = await attempt.value

            XCTAssertEqual(model.phase, before, "\(step), relecture en échec : \(readingFails)")
        }
    }

    func test_aServerWithoutDeposits_offersNoSetting_andReceivesNothingNew() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel()
        await bench.service.serveStatus(try KernelVaultModelTests.status(failures: 0, before: 3))
        await model.refresh()
        XCTAssertFalse(model.offersCodeOnAdd)
        XCTAssertFalse(model.asksCodeOnAdd)
    }

    // MARK: - Un seul endroit scelle

    func test_onlyTheBox_sealsADeposit() throws {
        let callers = try AppSourceScan.allSources().filter {
            $0.path.contains("Kernel") && ($0.text.contains("import LibSignalClient") || $0.text.contains("depositInfo"))
        }
        XCTAssertEqual(callers.map(\.path), [])
    }

    private static func photo() -> KernelIncoming {
        KernelIncoming(data: Data(repeating: 3, count: 32), name: "plage.jpg", mimeType: "image/jpeg", category: .image, source: "conversation")
    }
}
