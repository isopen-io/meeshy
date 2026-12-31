import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26487 — un objet ajouté sans code alors qu'il était déjà là ne garde qu'une ligne à l'ouverture. La preuve d'un retrait appartient à
/// `KernelReunionTests` ; ici : quand la passe part, ce qu'elle épargne, et ce que l'écran montre après.
@MainActor
final class KernelReunitingTests: XCTestCase {

    // MARK: - À l'ouverture

    func test_aPhotoAddedWithoutTheCode_thoughAlreadyKept_leavesOneRow_withoutAWord() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()

        let model = try await opened(phone)

        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false])
        XCTAssertEqual(model.entries[.image]?.map(\.manifest.name), ["Mamie.jpg"])
        XCTAssertEqual(model.servedCount(of: .image), 1, "le compte affiché suit")
        XCTAssertNil(model.lastError)
        XCTAssertEqual(phone.said.kept.count, 2, "les deux ajouts, et rien pour la réunion")
    }

    func test_aMessageAddedWithoutTheCode_thoughAlreadyKept_leavesOneRow_evenOnAnotherPage() async throws {
        let phone = KernelPhone(KernelGatewayDouble(givesObjectIds: true))
        await phone.add(try KernelKeptVaultTests.parcel())
        try await phone.answerWithTheCode()
        await phone.add(try KernelKeptVaultTests.parcel())
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false, true])
        phone.gateway.page(by: 1)

        let model = try await phone.openKernel()
        model.reunion = KernelReuniting(meteredLimit: { nil }, isAdding: { false })
        await model.openShelf()
        await model.reunion?.settle()

        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false])
        XCTAssertEqual(model.keptShelf.entries, [], "la copie était sur la première page")
        await model.readShelf(fromStart: false)
        XCTAssertEqual(model.keptShelf.entries?.map(\.isDeposit), [false])
    }

    /// La passerelle ne prend qu'un code à la fois : les deux téléphones entrent l'un après l'autre, puis lisent le
    /// dossier en même temps.
    func test_twoPhonesOpeningAtOnce_keepOneRow() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let first = try await phone.openKernel()
        let second = try await KernelPhone(phone.gateway).openKernel()

        let one = Task { await self.readTheFolder(first) }
        let other = Task { await self.readTheFolder(second) }
        await one.value
        await other.value

        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false])
    }

    func test_aFolderWithoutDuplicates_isNotReadBack() async throws {
        let phone = KernelPhone(KernelGatewayDouble(givesObjectIds: true))
        try await phone.openOnce()
        await phone.add([.photo("a.jpg"), .photo("bb.jpg")])
        phone.gateway.forgetTape()

        let model = try await opened(phone)

        XCTAssertEqual(model.entries[.image]?.count, 2)
        XCTAssertFalse(phone.gateway.tape.contains { $0.contains("/parts/") })
        XCTAssertEqual(model.reunion?.passes.count, 0, "un ajout pendant cette ouverture pourra encore se réunir")
    }

    // MARK: - Ce que l'écran montre

    /// La copie quitte l'écran avant la passerelle : qui en voit encore deux peut en supprimer une.
    func test_theCopyLeavesTheScreen_beforeTheGateway() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let model = try await phone.openKernel()
        model.reunion = KernelReuniting(meteredLimit: { nil }, isAdding: { false })
        let shown = Shown()
        phone.gateway.during("DELETE /me/kernel/items/:id") {
            DispatchQueue.main.sync { MainActor.assumeIsolated { shown.count = model.entries[.image]?.count } }
        }
        await model.loadEntries(.image)
        await model.reunion?.settle()
        XCTAssertEqual(shown.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false])
    }

    /// L'accueil relit le dossier pendant que la copie part : la passerelle la sert encore, l'écran ne la remontre pas.
    func test_aFolderReadAgainDuringTheRemoval_neverBringsTheCopyBack() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        phone.gateway.cut("DELETE /me/kernel/items/:id", times: 9)
        let model = try await opened(phone)
        XCTAssertEqual(phone.gateway.items.count, 2, "pas encore partie")

        await model.loadEntries(.image)

        XCTAssertEqual(model.entries[.image]?.map(\.row.isDeposit), [false])
    }

    func test_theAnswerOfTheRemovalIsLost_theScreenShowsOneRow() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        phone.gateway.cut("DELETE /me/kernel/items/:id", afterActing: true, times: 9)
        let model = try await opened(phone)
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false])
        XCTAssertEqual(model.entries[.image]?.map(\.row.isDeposit), [false])
        XCTAssertNil(model.lastError)
    }

    /// La question « Supprimer ? » est posée sur l'une des deux au moment où l'autre allait partir.
    func test_oneOfTheTwoIsBeingDeletedByHand_theOtherStays() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let model = try await phone.openKernel()
        model.reunion = KernelReuniting(meteredLimit: { nil }, isAdding: { false })
        let kept = try XCTUnwrap(phone.gateway.items.first?.id)
        phone.gateway.during("GET /me/kernel/items/:id/parts/:n") {
            DispatchQueue.main.sync { MainActor.assumeIsolated { model.reunion?.spare([kept]) } }
        }
        await model.loadEntries(.image)
        await model.reunion?.settle()
        XCTAssertEqual(model.entries[.image]?.count, 2)
        let original = try XCTUnwrap(model.entries[.image]?.first { !$0.row.isDeposit })
        let isGone = await model.deletes(original)
        XCTAssertTrue(isGone)
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [true])
    }

    func test_aRowAlreadyGoneElsewhere_leavesTheScreenWhenDeleted() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let one = try await phone.openKernel(), other = try await phone.openKernel()
        await one.loadEntries(.image)
        await other.loadEntries(.image)
        let copy = try XCTUnwrap(one.entries[.image]?.first { $0.row.isDeposit })
        _ = await other.deletes(copy)
        let isGone = await one.deletes(copy)
        XCTAssertTrue(isGone)
        XCTAssertNil(one.lastError)
        XCTAssertEqual(one.entries[.image]?.map(\.row.isDeposit), [false])
    }

    // MARK: - Jamais ailleurs

    func test_theAddSheet_andAKeepWithoutAScreen_haveNone() async throws {
        XCTAssertNil(KernelVaultModel().reunion)
        XCTAssertNotNil(KernelVaultModel.forNewScreen(KernelLingering()).reunion)
        let phone = try await phoneWithTheSamePhotoTwice()
        let model = try await phone.openKernel(forKeeping: true)
        await model.loadEntries(.image)
        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    // MARK: - Ce qu'elle épargne

    func test_whatIsChosenReadOrSent_staysUntilTheNextOpening() async throws {
        for act in [Use.chosen, .read, .sent] {
            let phone = try await phoneWithTheSamePhotoTwice()
            let model = try await phone.openKernel()
            await model.loadEntries(.image)
            let copy = try XCTUnwrap(model.entries[.image]?.first { $0.row.isDeposit })
            model.reunion = KernelReuniting(meteredLimit: { nil }, isAdding: { false })
            switch act {
            case .chosen: model.reunion?.spare([copy.id])
            case .read: _ = try await model.content(of: copy)
            case .sent: await model.send([copy], deliver: { _ in }).value
            }
            await model.loadEntries(.image)
            await model.reunion?.settle()
            XCTAssertEqual(phone.gateway.items.count, 2, "\(act)")
        }
    }

    func test_whileAnotherAddIsUnderWay_nothingLeaves() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        _ = try await opened(phone, isAdding: true)
        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    func test_aPhotoNotYetConverted_isReadWithTheDepositKey() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        phone.gateway.cut("POST /me/kernel/deposits/convert", times: 50)
        _ = try await opened(phone)
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false])
    }

    func test_closingAFolder_stopsItsPass() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let model = try await phone.openKernel()
        model.reunion = KernelReuniting(meteredLimit: { nil }, isAdding: { false })
        phone.gateway.during("GET /me/kernel/items/:id") { DispatchQueue.main.sync { MainActor.assumeIsolated { model.closeCategories([.image]) } } }
        await model.loadEntries(.image)
        let pass = try XCTUnwrap(model.reunion?.passes[KernelCategory.image.rawValue])
        await pass.value
        XCTAssertNil(model.reunion?.passes[KernelCategory.image.rawValue])
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    func test_leavingDuringThePass_keepsBothRows() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let model = try await phone.openKernel()
        model.reunion = KernelReuniting(meteredLimit: { nil }, isAdding: { false })
        phone.gateway.during("GET /me/kernel/items/:id") { DispatchQueue.main.sync { MainActor.assumeIsolated { _ = model.leave() } } }
        await model.loadEntries(.image)
        let passes = model.reunion.map { Array($0.passes.values) } ?? []
        for pass in passes { await pass.value }
        XCTAssertFalse(model.isOpen)
        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    func test_offline_keepsBothRows_andSaysNothing() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        phone.gateway.cut("GET /me/kernel/items/:id/parts/:n", times: 50)

        let model = try await opened(phone)

        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(model.entries[.image]?.count, 2)
        XCTAssertNil(model.lastError)
    }

    func test_onACountedNetwork_whatIsTooHeavyWaits() async throws {
        let phone = try await phoneWithTheSamePhotoTwice()
        let model = try await opened(phone, limit: 10)
        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(model.entries[.image]?.count, 2)
        XCTAssertFalse(phone.gateway.tape.contains { $0.contains("/parts/") })
    }

    // MARK: - Outils

    private enum Use { case chosen, read, sent }
    private final class Shown: @unchecked Sendable { var count: Int? }

    /// La même photo : gardée avec le code sous un nom, puis ajoutée sans code sous un autre.
    private func phoneWithTheSamePhotoTwice() async throws -> KernelPhone {
        let phone = KernelPhone(KernelGatewayDouble(givesObjectIds: true))
        var original = KernelIncoming.photo("plage.jpg")
        original.name = "Mamie.jpg"
        try await phone.keep([original])
        try await phone.openOnce()
        await phone.add([.photo("plage.jpg")])
        XCTAssertEqual(phone.gateway.items.map(\.isDeposit), [false, true])
        phone.gateway.forgetTape()
        return phone
    }

    private func opened(_ phone: KernelPhone, limit: Int? = nil, isAdding: Bool = false) async throws -> KernelVaultModel {
        let model = try await phone.openKernel()
        await readTheFolder(model, limit: limit, isAdding: isAdding)
        return model
    }

    private func readTheFolder(_ model: KernelVaultModel, limit: Int? = nil, isAdding: Bool = false) async {
        model.reunion = KernelReuniting(meteredLimit: { limit }, isAdding: { isAdding })
        await model.loadEntries(.image)
        await model.reunion?.settle()
    }
}

private extension KernelReuniting {
    /// Attend les passes en vol.
    func settle() async { for pass in passes.values { await pass.value } }
}
