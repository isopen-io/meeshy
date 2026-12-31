import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — un compte, plusieurs téléphones : le même code, le même Kernel, une seule clé par dossier. Et les messages gardés,
/// qui suivent la même loi que les médias.
@MainActor
final class KernelAddWithoutCodeDevicesTests: XCTestCase {

    // MARK: - Plusieurs téléphones

    func test_theSameCode_readsWhatAnotherPhoneAdded() async throws {
        let gateway = KernelGatewayDouble()
        let a = KernelPhone(gateway), b = KernelPhone(gateway)
        try await a.openOnce()
        let photo = KernelIncoming.photo("plage.jpg")
        await a.add([photo])

        let read = try await b.contents()

        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    func test_aWrongCode_readsNothing() async throws {
        let gateway = KernelGatewayDouble()
        let a = KernelPhone(gateway), b = KernelPhone(gateway)
        try await a.openOnce()
        await a.add([.photo("plage.jpg")])
        gateway.forgetTape()

        let model = b.model()
        await model.refresh()
        let outcome = await model.unlock(code: "un-autre-code")

        XCTAssertNotEqual(outcome, .opened)
        XCTAssertNil(model.masterKeyIfOpen)
        XCTAssertEqual(model.entries, [:])
        XCTAssertNil(b.pin?.keys["IMAGE"], "sans le code, aucune clé ne se prouve ici")
        XCTAssertFalse(gateway.tape.contains { $0.contains("/me/kernel/items") })
    }

    func test_twoPhonesOpeningAtOnce_pinTheSameKeys() async throws {
        let gateway = KernelGatewayDouble()
        let a = KernelPhone(gateway), b = KernelPhone(gateway)

        // La passerelle ne prend qu'un code à la fois ; les clés d'ajout, elles, se posent des deux côtés ensemble.
        let first = a.model(), second = b.model()
        for model in [first, second] {
            await model.refresh()
            let opening = await model.unlock(code: KernelGatewayDouble.code)
            XCTAssertEqual(opening, .opened)
        }
        async let onA: Void = first.deposits.settle()
        async let onB: Void = second.deposits.settle()
        _ = await (onA, onB)
        await first.leave().value
        await second.leave().value

        XCTAssertEqual(Set(a.pin?.keys.keys.map { $0 } ?? []).subtracting(["KEPT"]), Set(KernelCategory.allCases.map(\.rawValue)))
        XCTAssertEqual(a.pin?.keys, b.pin?.keys)
    }

    func test_aChangedCode_keepsTheKeys_andTheNextAddStillGoesWithoutIt() async throws {
        let gateway = KernelGatewayDouble()
        let a = KernelPhone(gateway), b = KernelPhone(gateway)
        try await a.openOnce()
        let before = a.pin
        gateway.changeCode(to: "un-nouveau-code")

        let photo = KernelIncoming.photo("plage.jpg")
        await a.add([photo])

        XCTAssertEqual(a.pin, before)
        XCTAssertEqual(a.asked.count, 0)
        let read = try await b.contents(code: "un-nouveau-code")
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    func test_aFolderWithItsOwnCode_asksForTheCodes_untilItWasOpenedHere() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video]))
        try await phone.openOnce()

        await phone.add([.photo("plage.jpg"), .photo("film.mp4", in: .video)])
        XCTAssertEqual(phone.asked.last?.items.count, 2, "un dossier manque : tout le lot passe par le code")
        XCTAssertEqual(phone.gateway.depositCalls, [])

        try await phone.openOnce(opening: .video)
        await phone.add([.photo("film-2.mp4", in: .video)])
        XCTAssertEqual(phone.asked.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
    }

    // MARK: - Un message gardé

    private func readyPhone() async throws -> KernelPhone {
        let gateway = KernelGatewayDouble()
        let phone = KernelPhone(gateway)
        // Le dossier des messages naît avec le premier message, gardé avec le code.
        // Un autre message que ceux des tests : le même serait reconnu et ne se garderait pas deux fois (#26486).
        var first = KernelKeptVaultTests.message("Le premier")
        first.ref = KernelKeptOrigin(conversationId: "c1", messageId: "m0", wasE2EE: false)
        await phone.add(try KernelKeptVaultTests.parcel(first))
        try await phone.answerWithTheCode()
        XCTAssertNotNil(phone.pin?.keys[KernelKept.folder])
        gateway.forgetTape()
        return phone
    }

    private func shelf(on phone: KernelPhone) async throws -> KernelVaultModel {
        let model = try await phone.openKernel()
        await model.openShelf()
        return model
    }

    func test_aMessage_isKeptWithoutTheCode_andReadsBackWithIt() async throws {
        let phone = try await readyPhone()

        await phone.add(try KernelKeptVaultTests.parcel(KernelKeptVaultTests.message("Le second")))

        XCTAssertEqual(phone.asked.count, 1, "le premier message seul")
        XCTAssertEqual(phone.gateway.items.map(\.state), ["COMMITTED", "DEPOSITED"])
        let model = try await shelf(on: KernelPhone(phone.gateway))
        let entry = try XCTUnwrap(model.keptShelf.entries?.first)
        guard case .opened(let contents) = try await model.openKept(entry) else { return XCTFail("illisible") }
        XCTAssertEqual(contents.message.text?.content, "Le second")
    }

    func test_aMessageDeletedDuringTheAdd_isNotKept() async throws {
        let phone = try await readyPhone()
        await phone.add(try KernelKeptVaultTests.parcel(recheck: { .gone }))

        XCTAssertEqual(phone.gateway.depositCalls.last, "DELETE /me/kernel/deposits/i2")
        XCTAssertEqual(phone.gateway.items.count, 1)
        XCTAssertEqual(phone.said.refusals.count, 1)
    }

    func test_aMessageDeletedWhileItsValidationWasLost_leavesTheKernelAtTheNextOpening_beforeItIsListed() async throws {
        let phone = try await readyPhone()
        let exists = Switch()
        phone.gateway.cut("POST /me/kernel/deposits/:id/commit", afterActing: true)
        phone.gateway.during("POST /me/kernel/deposits/:id/commit") { DispatchQueue.main.sync { MainActor.assumeIsolated { exists.isOn = false } } }
        await phone.add(try KernelKeptVaultTests.parcel(recheck: { exists.isOn ? nil : .gone }))
        XCTAssertEqual(phone.pin?.dueWithdrawals, ["i2"])
        phone.gateway.forgetTape()

        let model = try await shelf(on: phone)

        XCTAssertEqual(model.keptShelf.entries?.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.id), ["i1"])
        XCTAssertEqual(phone.pin?.dueWithdrawals, [])
        let tape = phone.gateway.tape
        XCTAssertLessThan(try XCTUnwrap(tape.firstIndex(of: "DELETE /me/kernel/items/i2")), try XCTUnwrap(tape.firstIndex(of: "GET /me/kernel/items")))
    }

    func test_aMessageAlreadyKeptWithoutTheCode_isRecognizedByTheCode_itsEmptyEnvelopeUnopened() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut("POST /me/kernel/deposits/:id/commit", afterActing: true)
        await phone.add(try KernelKeptVaultTests.parcel())
        try phone.gateway.requireCode()
        try await phone.retry()
        XCTAssertEqual(phone.asked.count, 2)
        phone.gateway.forgetTape()

        try await phone.answerWithTheCode()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["COMMITTED", "DEPOSITED"])
        XCTAssertFalse(phone.gateway.tape.contains { $0.hasPrefix("PUT") })
        XCTAssertEqual(phone.said.kept.count, 2)
        XCTAssertEqual(phone.said.stops.count, 1, "celui de la validation perdue")
    }

    func test_aCutMessage_isFinishedByTheCode() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut("PUT /me/kernel/deposits/:id/parts/:n", times: KernelDepositSender.tries)
        await phone.add(try KernelKeptVaultTests.parcel(KernelKeptVaultTests.message("Coupé")))
        phone.gateway.refuse("POST /me/kernel/deposits", 409, "KERNEL_DEPOSIT_INBOX_FULL")

        try await phone.retry()
        try await phone.answerWithTheCode()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["COMMITTED", "COMMITTED"])
        let model = try await shelf(on: KernelPhone(phone.gateway))
        let entry = try XCTUnwrap(model.keptShelf.entries?.first)
        guard case .opened(let contents) = try await model.openKept(entry) else { return XCTFail("illisible") }
        XCTAssertEqual(contents.message.text?.content, "Coupé")
    }

    func test_theSameMessage_addedTwiceAtOnce_saysItIsUnderWay() async throws {
        let phone = try await readyPhone()
        let parcel = try KernelKeptVaultTests.parcel()
        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [], message: parcel, owner: KernelKeptVaultTests.account))
        XCTAssertTrue(isTaken)

        guard case .inProgress = phone.keeper.pending(messageId: parcel.messageId) else { return XCTFail("un second lot partirait") }
        await phone.depositsAreOver()
        guard case .none = phone.keeper.pending(messageId: parcel.messageId) else { return XCTFail("fini, il peut se regarder") }
    }

    @MainActor
    private final class Switch {
        nonisolated deinit {}
        var isOn = true
    }
}

/// #26486 — un média ne se garde qu'une fois : même dossier, même contenu, quel que soit son nom.
@MainActor
final class KernelMediaOnceTests: XCTestCase {
    private let sea = Data("la mer".utf8) + Data(repeating: 4, count: 90)

    private func photo(_ name: String, _ data: Data, asset: String? = nil, in category: KernelCategory = .image, mime: String = "image/jpeg") -> KernelIncoming {
        KernelIncoming(data: data, name: name, mimeType: mime, category: category, source: "conversation", photoAssetId: asset)
    }

    // MARK: - Avec le code

    func test_theSameContent_underAnotherName_isNotKeptTwice() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])

        let toast = try await phone.keep([photo("IMG_0042.jpg", sea)])

        XCTAssertEqual(phone.gateway.items.count, 1)
        XCTAssertEqual(toast?.message, KernelKeptCopy.alreadyKept)
        XCTAssertEqual(toast?.actionLabel, KernelKeepCopy.open)
        XCTAssertEqual(phone.said.stops, [])
    }

    func test_theSameContent_isRecognisedWithoutReadingItBack() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])
        phone.gateway.forgetTape()

        try await phone.keep([photo("mer.jpg", sea)])

        XCTAssertEqual(phone.gateway.tape.filter { $0.contains("/parts/") }, ["GET /me/kernel/items/i1/parts/0"], "sa marque suffit, si son début est toujours là")
        XCTAssertEqual(phone.gateway.tape.filter { $0 == "GET /me/kernel/items" }.count, 1, "une seule lecture du dossier")
    }

    /// Effacer les fichiers d'une ligne puis échouer à l'effacer la laissait servie, vide : dire « déjà gardé » perdrait la photo.
    func test_theSameContent_whoseFilesAreGone_isKeptAgain() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])
        phone.gateway.dropParts()

        let toast = try await phone.keep([photo("mer.jpg", sea)])

        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(toast?.message, KernelKeepCopy.kept(in: .image))
    }

    /// Un gros média tient en plusieurs parts : sa première seule ne prouve pas qu'il est entier.
    func test_theSameContent_whoseLastPartIsGone_isKeptAgain() async throws {
        let large = Data(repeating: 4, count: KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize + 10)
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", large)])
        phone.gateway.forgetTape()

        let whole = try await phone.keep([photo("mer.jpg", large)])
        XCTAssertEqual(whole?.message, KernelKeptCopy.alreadyKept)
        XCTAssertEqual(phone.gateway.tape.filter { $0.contains("/parts/") }, ["GET /me/kernel/items/i1/parts/0", "GET /me/kernel/items/i1/parts/1"])

        phone.gateway.dropPart(1)
        let shortened = try await phone.keep([photo("mer.jpg", large)])

        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(shortened?.message, KernelKeepCopy.kept(in: .image))
    }

    func test_oneByteOfDifference_isAnotherMedia() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])
        var other = sea
        other[other.count - 1] ^= 1

        let toast = try await phone.keep([photo("mer.jpg", other)])

        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(toast?.message, KernelKeepCopy.kept(in: .image))
    }

    func test_theSameContent_inAnotherFolder_isKept() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])

        try await phone.keep([photo("mer.jpg", sea, in: .document)])

        XCTAssertEqual(phone.gateway.items.map(\.folder), ["IMAGE", "DOCUMENT"])
    }

    func test_aBatch_keepsOnlyWhatIsNew_andSaysWhatWasAlreadyThere() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])

        let toast = try await phone.keep([.photo("a.jpg"), photo("mer-2.jpg", sea), .photo("b.jpg"), .photo("a.jpg")])

        XCTAssertEqual(phone.gateway.items.count, 3, "a, b, et la mer d'avant")
        XCTAssertEqual(toast?.message, "\(KernelKeepCopy.kept(count: 2))\n\(KernelKeepCopy.alreadyKept(count: 2))")
        let read = try await phone.contents()
        XCTAssertEqual(Set(read.keys), ["mer.jpg", "a.jpg", "b.jpg"])
    }

    func test_whatWasAlreadyThere_isNeverOfferedForDeletionFromPhotos() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])

        let already = try await phone.keep([photo("mer.jpg", sea, asset: "photo-1")])
        XCTAssertEqual(already?.actionLabel, KernelKeepCopy.open)

        let mixed = try await phone.keep([photo("mer.jpg", sea, asset: "photo-1"), photo("ciel.jpg", Data(repeating: 8, count: 60), asset: "photo-2")])
        XCTAssertEqual(mixed?.actionLabel, KernelKeepCopy.deleteOriginals(1), "la seule que ce geste vient de ranger")
        XCTAssertEqual(phone.said.originals, [["photo-2"]])
    }

    // MARK: - Ce qui ne porte pas de marque

    /// Gardé avant la marque, ou ajouté sans code : son contenu se relit et se compare.
    func test_aMediaAddedWithoutTheCode_isRecognisedByItsContent() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        await phone.add([photo("mer.jpg", sea)])
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [true])

        let toast = try await phone.keep([photo("mer-2.jpg", sea)])

        XCTAssertEqual(phone.gateway.items.count, 1)
        XCTAssertEqual(toast?.message, KernelKeptCopy.alreadyKept)
    }

    /// Qui ajoute sans code ne s'authentifie pas : le même nom, la même taille et le même type ne suffisent pas.
    func test_aMediaAddedWithoutTheCode_ofTheSameSize_doesNotHideAnotherOne() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        await phone.add([photo("mer.jpg", Data(repeating: 1, count: sea.count))])

        try await phone.keep([photo("mer.jpg", sea)])

        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    // MARK: - Un dossier de plusieurs pages

    func test_theSameContent_onAnotherPage_isRecognised() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea), .photo("a.jpg")])
        phone.gateway.page(by: 1)

        let toast = try await phone.keep([photo("mer.jpg", sea)])

        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(toast?.message, KernelKeptCopy.alreadyKept)
    }

    /// Lu en partie, ou sans fin : rien ne se conclut, le média se range.
    func test_aFolderReadInPart_neverStopsTheKeep() async throws {
        for (what, spoil) in [
            ("la deuxième page manque", { $0.refuse("GET /me/kernel/items", 503, "UNAVAILABLE", times: 9, after: 1) }),
            ("la liste tourne en rond", { $0.page(by: 1, turning: 9) }),
        ] as [(String, (KernelGatewayDouble) -> Void)] {
            let phone = KernelPhone(KernelGatewayDouble())
            try await phone.keep([.photo("a.jpg"), photo("mer.jpg", sea)])
            let model = try await phone.openKernel(forKeeping: true)
            phone.gateway.page(by: 1)
            spoil(phone.gateway)

            await phone.keeper.keep([photo("mer.jpg", sea)], from: 0, with: model).value

            XCTAssertEqual(phone.gateway.items.count, 3, what)
        }
    }

    // MARK: - Rien ne se perd

    /// Un autre appareil détruit le Kernel au milieu du lot : ce qui y était ne prouve plus rien, rien ne se dit « déjà là ».
    func test_aKernelDestroyedDuringTheBatch_neverSaysAlready() async throws {
        var phone: KernelPhone!
        var freed: [String] = []
        phone = KernelPhone(KernelGatewayDouble(), released: { item in
            freed.append(item.name)
            guard item.name == "a.jpg" else { return }
            phone.keeper.stateChanged(KernelStateEvent(reason: "destroyed", epoch: 1, at: Date(), origin: "autre-appareil"))
        })
        try await phone.keep([photo("mer.jpg", sea)])
        freed = []

        try await phone.keep([.photo("a.jpg"), photo("mer.jpg", sea)])

        XCTAssertEqual(freed, ["a.jpg"], "la copie du partage reste")
        XCTAssertEqual(phone.said.stops.count, 1)
    }

    func test_aFolderThatCannotBeRead_neverStopsTheKeep() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.keep([photo("mer.jpg", sea)])
        let model = try await phone.openKernel(forKeeping: true)
        phone.gateway.refuse("GET /me/kernel/items", 503, "UNAVAILABLE", times: 9)

        await phone.keeper.keep([photo("mer.jpg", sea)], from: 0, with: model).value

        XCTAssertEqual(phone.gateway.items.filter { $0.state == "COMMITTED" }.count, 2)
        XCTAssertEqual(phone.said.kept.last?.message, KernelKeepCopy.kept(in: .image))
    }

    func test_aContentThatCannotBeReadBack_neverStopsTheKeep() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        await phone.add([photo("mer.jpg", sea)])
        let model = try await phone.openKernel(forKeeping: true)
        phone.gateway.refuse("GET /me/kernel/items/:id/parts/:n", 503, "UNAVAILABLE", times: 9)

        await phone.keeper.keep([photo("mer.jpg", sea)], from: 0, with: model).value

        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    // MARK: - Sans le code

    /// Scellée comme avec le code : elle permettra de réunir deux copies, Kernel ouvert.
    func test_withoutTheCode_theMediaCarriesItsMark() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        await phone.add([photo("mer.jpg", sea)])

        let model = try await phone.openKernel()
        let page = try await model.service.items(category: .image, cursor: nil, session: model.session())
        let row = try XCTUnwrap(page.items.first)
        let dek = try KernelCrypto.itemKey(of: row, folderKey: model.key(for: .image), depositKey: model.deposits.keys[KernelCategory.image.rawValue])
        let read = try KernelCrypto.openManifest(row.encryptedManifest, dek: dek, folder: .image, partCount: row.partCount).object

        XCTAssertTrue(row.isDeposit)
        XCTAssertEqual(read?.mark, .held)
        let object = try await KernelIncoming.object(of: sea)
        XCTAssertEqual(read?.object, object)
    }

    func test_withoutTheCode_theTwinInsideTheBatch_isSentOnce() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()

        await phone.add([photo("mer.jpg", sea), photo("mer-2.jpg", sea)])

        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [true])
        XCTAssertEqual(phone.said.kept.map(\.message), [KernelKeepCopy.kept(in: .image)])
    }

    /// Sans le code, rien ne dit ce que le Kernel tient déjà : mêmes requêtes, même message.
    func test_withoutTheCode_nothingTellsWhatIsAlreadyKept() async throws {
        func adding(after kept: KernelIncoming) async throws -> (tape: [String], message: String?) {
            let phone = KernelPhone(KernelGatewayDouble())
            try await phone.keep([kept])
            try await phone.openOnce()
            await phone.add([photo("mer.jpg", sea)])
            return (phone.gateway.tape, phone.said.kept.last?.message)
        }

        let known = try await adding(after: photo("mer.jpg", sea)), new = try await adding(after: .photo("autre.jpg"))

        XCTAssertEqual(known.tape, new.tape)
        XCTAssertEqual(known.message, new.message)
    }
}
