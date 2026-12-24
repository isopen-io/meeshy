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

        async let first: Void = a.openOnce()
        async let second: Void = b.openOnce()
        _ = try await (first, second)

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

    // MARK: - Une fois sur cet appareil

    func test_theCodeServesOnce_onlyWhereNoKeyIsPinned_andTheSettingAllowsIt() async throws {
        let gateway = KernelGatewayDouble()
        let fresh = KernelPhone(gateway)
        let folders: Set<String> = ["IMAGE"]

        let first = fresh.model()
        XCTAssertFalse(first.codeServesOnce(for: folders), "rien n'est promis avant d'avoir lu l'état")
        await first.refresh()
        XCTAssertTrue(first.codeServesOnce(for: folders))

        try await fresh.openOnce()
        let second = fresh.model()
        await second.refresh()
        XCTAssertFalse(second.codeServesOnce(for: folders))

        try gateway.requireCode()
        let third = KernelPhone(gateway).model()
        await third.refresh()
        XCTAssertFalse(third.codeServesOnce(for: folders))
    }

    // MARK: - Un message gardé

    private func readyPhone() async throws -> KernelPhone {
        let gateway = KernelGatewayDouble()
        let phone = KernelPhone(gateway)
        // Le dossier des messages naît avec le premier message, gardé avec le code.
        await phone.add(try KernelKeptVaultTests.parcel(KernelKeptVaultTests.message("Le premier")))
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
        phone.gateway.cut("PUT /me/kernel/deposits/:id/parts/:n")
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
        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [], owner: KernelKeptVaultTests.account, message: parcel))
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
