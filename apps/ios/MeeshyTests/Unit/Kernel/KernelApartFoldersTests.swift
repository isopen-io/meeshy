import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26896 : messages, publications et communautés peuvent avoir leur propre code. Rien ne se perd en changeant de dossier, et
/// l'ajout ne demande jamais ce code.
@MainActor
final class KernelApartFoldersTests: XCTestCase {
    nonisolated deinit {}

    private static let messages = KernelSeparateFolder.messages.rawValue

    private func phone() -> KernelPhone {
        let gateway = KernelGatewayDouble()
        gateway.serveSeparateFolders()
        return KernelPhone(gateway)
    }

    /// Garde un message et une publication avec le code du Kernel.
    private func keepBoth(on phone: KernelPhone) async throws {
        // Tenu jusqu'au bout : un Kernel lâché est un Kernel quitté, et son dossier refuse alors tout.
        let model = try await phone.openKernel()
        let folder = try await model.openKeptFolder()
        let message = try await folder.keep(KernelKeptVaultTests.parcel().draft) { nil }
        XCTAssertEqual(message, .kept(id: "i1"))
        guard case .ready(let link) = KernelKeptDraft.compose(KernelKeptLink(.post(id: "65f0c0c0c0c0c0c0c0c0c0c1", type: "POST"), keptAt: "2026-12-23T10:00:00.000Z"),
                                                             account: KernelKeptVaultTests.account) else { return XCTFail("lien refusé") }
        _ = try await folder.keep(link) { nil }
        XCTAssertEqual(phone.gateway.places, ["KEPT", "KEPT"])
        await model.leave().value
    }

    private func separated(_ kind: KernelSeparateFolder = .messages) async throws -> KernelPhone {
        let phone = phone()
        try await keepBoth(on: phone)
        let model = try await phone.openKernel()
        let isSet = await model.apart.setCode(KernelGatewayDouble.ownCode, for: kind)
        XCTAssertTrue(isSet, model.lastError ?? "")
        await model.leave().value
        return phone
    }

    func test_settingACode_movesWhatIsKeptOfThatKind_andNothingElse() async throws {
        let phone = phone()
        try await keepBoth(on: phone)
        let model = try await phone.openKernel()
        await model.arrive(at: .conversations)
        XCTAssertEqual(model.readableKept.count, 2)

        let isSet = await model.apart.setCode(KernelGatewayDouble.ownCode, for: .messages)

        XCTAssertTrue(isSet)
        XCTAssertEqual(phone.gateway.places, [Self.messages, "KEPT"])
        XCTAssertTrue(model.isApart(.conversations))
        XCTAssertFalse(model.isApart(.publications))
        XCTAssertEqual(model.shelf(of: .conversations)?.entries(of: .conversations)?.count, 1)
        XCTAssertEqual(model.shelf(of: .publications)?.entries(of: .publications)?.count, 1)
    }

    func test_theKernelCode_doesNotShowTheMessages_theirCodeDoes() async throws {
        let phone = try await separated()
        let model = try await phone.openKernel()
        XCTAssertNil(model.shelf(of: .conversations))
        await model.arrive(at: .publications)
        XCTAssertEqual(model.readableKept.map(\.folder), [.publications], "une recherche ne les montre pas non plus")

        let opened = await model.unlock(code: KernelGatewayDouble.ownCode, kept: .messages)
        XCTAssertEqual(opened, .opened)
        await model.arrive(at: .conversations)

        let entry = try XCTUnwrap(model.shelf(of: .conversations)?.entries?.first)
        guard case .opened(let contents) = try await model.openKept(entry) else { return XCTFail("illisible") }
        XCTAssertEqual(contents.message.text, KernelKeptVaultTests.message().text)
    }

    func test_leavingTheKernel_forgetsTheKeyAndTheList() async throws {
        let phone = try await separated()
        let model = try await phone.openKernel(kept: .messages)
        XCTAssertTrue(model.apart.isOpen(.messages))
        await model.leave().value
        XCTAssertFalse(model.apart.isOpen(.messages))
        XCTAssertTrue(model.apart.entries.isEmpty)
    }

    /// Garder ne demande pas le code du dossier ; ce qui s'ajoute le rejoint à sa prochaine ouverture.
    func test_whatIsAddedAfterwards_joinsItsFolderWhenItOpens() async throws {
        let phone = try await separated()
        let adding = try await phone.openKernel()
        _ = try await adding.openKeptFolder().keep(KernelKeptVaultTests.parcel().draft) { nil }
        XCTAssertEqual(phone.gateway.places.filter { $0 == "KEPT" }.count, 2)
        await adding.leave().value

        let model = try await phone.openKernel(kept: .messages)
        await model.arrive(at: .conversations)

        XCTAssertEqual(phone.gateway.places.filter { $0 == Self.messages }.count, 2)
        XCTAssertEqual(model.shelf(of: .conversations)?.entries?.count, 2)
    }

    func test_removingTheCode_asksForIt_thenBringsEverythingBack() async throws {
        let phone = try await separated()
        let model = try await phone.openKernel()
        let closed = await model.apart.removeCode(of: .messages)
        XCTAssertEqual(closed, .needsItsCode)

        let opened = await model.unlock(code: KernelGatewayDouble.ownCode, kept: .messages)
        XCTAssertEqual(opened, .opened)
        let removed = await model.apart.removeCode(of: .messages)

        XCTAssertEqual(removed, .removed)
        XCTAssertEqual(phone.gateway.places, ["KEPT", "KEPT"])
        XCTAssertFalse(model.isApart(.conversations))
        await model.arrive(at: .conversations)
        XCTAssertEqual(model.shelf(of: .conversations)?.entries?.count, 2)
    }

    /// Ce qui ne s'ouvre pas ne se déplace pas : retirer le code le laisserait derrière, donc le code reste, et on le dit.
    func test_removingTheCode_whenAnItemDoesNotOpen_keepsTheCode() async throws {
        let phone = try await separated()
        phone.gateway.spoilKeys(in: Self.messages)
        let model = try await phone.openKernel(kept: .messages)

        let removed = await model.apart.removeCode(of: .messages)

        XCTAssertEqual(removed, .refused(KernelKeptCopy.apartNotEmptied))
        XCTAssertTrue(model.isApart(.conversations))
        XCTAssertEqual(phone.gateway.places, [Self.messages, "KEPT"])
    }

    /// Un rangement coupé avant que le code soit posé, ou après qu'il est retiré : la liste commune ramène tout.
    func test_aFolderLeftWithoutItsCode_isBroughtBack() async throws {
        let phone = phone()
        try await keepBoth(on: phone)
        let model = try await phone.openKernel()
        let key = try await model.apart.key(toSeparate: .messages)
        let common = try await model.openKeptFolder()
        _ = try await common.move(to: model.keptFolder(named: Self.messages, key: XCTUnwrap(key))) { KernelSeparateFolder.messages.holds($0.summary) }
        await model.refresh()
        XCTAssertEqual(phone.gateway.places, [Self.messages, "KEPT"])

        await model.arrive(at: .conversations)

        XCTAssertEqual(phone.gateway.places, ["KEPT", "KEPT"])
        XCTAssertEqual(model.shelf(of: .conversations)?.entries?.count, 2)
    }

    /// Une publication illisible se montre dans SA puce : c'est elle qui retient le code.
    func test_anUnreadablePublication_isShownInItsOwnFolder() async throws {
        let phone = try await separated(.publications)
        phone.gateway.spoilKeys(in: KernelSeparateFolder.publications.rawValue)
        let model = try await phone.openKernel(kept: .publications)
        await model.arrive(at: .publications)
        XCTAssertEqual(model.shelf(of: .publications)?.entries(of: .publications)?.map(\.summary), [.unreadable])
        XCTAssertEqual(model.shelf(of: .publications)?.isKnownEmpty(.publications), false)
    }

    func test_whatIsAddedWhileTheFolderIsOpen_showsWhenComingBackToIt() async throws {
        let phone = try await separated()
        let model = try await phone.openKernel(kept: .messages)
        await model.arrive(at: .conversations)
        XCTAssertEqual(model.shelf(of: .conversations)?.entries?.count, 1)

        _ = try await model.openKeptFolder().keep(KernelKeptVaultTests.parcel().draft) { nil }
        await model.refresh()
        await model.arrive(at: .conversations)

        XCTAssertEqual(model.shelf(of: .conversations)?.entries?.count, 2)
    }

    /// Le dossier refermé pendant sa lecture ne ferme que lui.
    func test_aFolderClosedWhileItIsRead_leavesTheKernelOpen() async throws {
        let phone = try await separated()
        let model = try await phone.openKernel(kept: .messages)
        async let reading: Void = model.arrive(at: .conversations)
        await Task.yield()
        model.apart.close(.messages)
        await reading
        XCTAssertTrue(model.isOpen)
        XCTAssertNotNil(model.masterKeyIfOpen)
        XCTAssertNil(model.shelf(of: .conversations))
    }

    /// Coupé pendant qu'il se vide, le dossier garde son code et les deux listes se relisent.
    func test_removingTheCode_cutHalfway_losesNothing() async throws {
        let phone = try await separated()
        let model = try await phone.openKernel(kept: .messages)
        await model.arrive(at: .conversations)
        phone.gateway.cut("POST /me/kernel/items/move", afterActing: true)

        guard case .refused = await model.apart.removeCode(of: .messages) else { return XCTFail("le code devait rester") }

        XCTAssertTrue(model.isOpen)
        XCTAssertTrue(model.isApart(.conversations))
        XCTAssertEqual(phone.gateway.places, ["KEPT", "KEPT"])
        await model.read(.conversations, fromStart: false)
        XCTAssertEqual(model.shelf(of: .conversations)?.entries?.count, 1)
        XCTAssertEqual(phone.gateway.places, [Self.messages, "KEPT"])
    }

    func test_aGatewayWithoutSeparateFolders_offersNone() async throws {
        let model = try await KernelPhone(KernelGatewayDouble()).openKernel()
        XCTAssertFalse(KernelSeparateFolder.allCases.contains { model.status?.separates($0) == true })
        XCTAssertFalse(KernelKeptShelf.Folder.allCases.contains { model.isApart($0) })
    }
}
