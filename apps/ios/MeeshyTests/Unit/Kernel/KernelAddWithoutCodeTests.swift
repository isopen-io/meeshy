import UIKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — ajouter au Kernel SANS code, de bout en bout sur une passerelle en mémoire : l'ajout part, et se relit avec le code.
/// Aucun refus n'est sans sortie : ce que l'ajout sans code ne sait pas finir se garde avec le code, et se relit égal.
@MainActor
final class KernelAddWithoutCodeTests: XCTestCase {
    private static let start = "POST /me/kernel/deposits"
    private static let part = "PUT /me/kernel/deposits/:id/parts/:n"
    private static let commit = "POST /me/kernel/deposits/:id/commit"

    private func readyPhone(_ gateway: KernelGatewayDouble = KernelGatewayDouble()) async throws -> KernelPhone {
        let phone = KernelPhone(gateway)
        try await phone.openOnce()
        return phone
    }

    /// Le pavé s'est ouvert sur `items` ; le code les garde, sans toucher à un ajout sans code ; un autre téléphone les relit.
    private func assertTheCodeKeeps(_ items: [KernelIncoming], on phone: KernelPhone, _ what: String, file: StaticString = #filePath,
                                    line: UInt = #line) async throws {
        XCTAssertEqual(phone.asked.last?.items.map(\.clientItemId), items.map(\.clientItemId), what, file: file, line: line)
        let gateway = phone.gateway
        gateway.forgetTape()
        try await phone.answerWithTheCode(file: file, line: line)
        XCTAssertEqual(gateway.depositCalls, [], what, file: file, line: line)
        for item in items {
            XCTAssertEqual(gateway.items.filter { $0.clientItemId == item.clientItemId }.map(\.state), ["COMMITTED"], what, file: file, line: line)
        }
        let read = try await KernelPhone(gateway).contents()
        for item in items { XCTAssertEqual(read[item.name], item.data, what, file: file, line: line) }
    }

    // MARK: - Le chemin nominal

    func test_add_onceTheKernelWasOpenedHere_sendsWithoutTheCode_andReadsBackWithIt() async throws {
        let phone = try await readyPhone()
        let photo = KernelIncoming.photo("plage.jpg", size: KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart)

        await phone.add([photo])

        XCTAssertEqual(phone.asked.count, 0)
        let tape = phone.gateway.tape
        XCTAssertEqual(tape.first, "GET /me/kernel")
        XCTAssertEqual(tape.dropFirst().first, "POST /me/kernel/deposits")
        XCTAssertEqual(tape.dropFirst(2).dropLast().sorted(), ["PUT /me/kernel/deposits/i1/parts/0", "PUT /me/kernel/deposits/i1/parts/1"],
                       "les deux parts ensemble, avant la validation")
        XCTAssertEqual(tape.last, "POST /me/kernel/deposits/i1/commit")
        XCTAssertEqual(phone.said.kept.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    func test_addSeveral_saysOnceThatAllAreKept() async throws {
        let phone = try await readyPhone()

        await phone.add([.photo("un.jpg"), .photo("film.mp4", in: .video), .photo("son.m4a", in: .audio)])

        XCTAssertEqual(phone.said.kept.map(\.message), [KernelKeepCopy.keptToast(count: 3).message])
        XCTAssertEqual(phone.gateway.items.map(\.folder), ["IMAGE", "VIDEO", "AUDIO"])
        XCTAssertEqual(Set(phone.gateway.items.map(\.state)), ["DEPOSITED"])
    }

    /// #26551 — sans code, aucune feuille ne s'ouvre : le toast dit que le message n'est pas gardé avec sa pièce.
    func test_addThePieceOfAMessage_saysThatTheMessageIsNotKept() async throws {
        let phone = try await readyPhone()
        var piece = KernelIncoming.photo("plage.jpg")
        piece.isPieceOnly = true

        await phone.add([piece])
        await phone.add([.photo("du-telephone.jpg")])

        XCTAssertEqual(phone.asked.count, 0)
        let kept = KernelKeepCopy.keptToast(in: .image)
        XCTAssertEqual(phone.said.kept.map(\.message), ["\(kept.message). \(KernelKeptCopy.pieceOnly)", kept.message],
                       "un média du téléphone n'a pas de message")
        XCTAssertEqual(phone.said.kept.map(\.actionLabel), [KernelKeepCopy.open, KernelKeepCopy.open])
    }

    /// Le serveur clôt la session (appareils déconnectés, mot de passe changé) : aucune sortie volontaire ne passe, et les clés
    /// s'effacent quand même, dans l'instant, écran refermé.
    func test_sessionClosedByTheServer_erasesTheKeysOfAnOpenKernel_andClosesItsScreen() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        XCTAssertNotNil(model.masterKeyIfOpen)

        phone.losses.send(())

        XCTAssertNil(model.masterKeyIfOpen)
        XCTAssertFalse(model.isOpen)
        XCTAssertEqual(phone.around.screensClosed, 1)
    }

    func test_addRightAfterCreating_beforeAnyStatusIsRead_isReadableOnASecondPhone() async throws {
        let gateway = KernelGatewayDouble(isCreated: false)
        let phone = KernelPhone(gateway)
        let model = phone.model()
        await model.refresh()
        gateway.cut("GET /me/kernel")
        let created = await model.create(code: KernelGatewayDouble.code)
        XCTAssertEqual(created, .created)
        await model.deposits.settle()
        await model.leave().value

        let photo = KernelIncoming.photo("neuf.jpg")
        await phone.add([photo])

        XCTAssertEqual(phone.asked.count, 0)
        let read = try await KernelPhone(gateway).contents()
        XCTAssertEqual(read, ["neuf.jpg": photo.data])
    }

    func test_anotherKernelAtTheSameAddress_asksForTheCodeOnce_thenSealsForTheNewOne() async throws {
        let phone = try await readyPhone()
        phone.gateway.recreate()
        let first = KernelIncoming.photo("un.jpg"), second = KernelIncoming.photo("deux.jpg")

        await phone.add([first])
        XCTAssertEqual(phone.pin?.keys, [:], "les clés de l'ancien Kernel s'effacent")
        try await assertTheCodeKeeps([first], on: phone, "recréé")

        phone.gateway.forgetTape()
        await phone.add([second])
        XCTAssertEqual(phone.asked.count, 1, "le code n'est demandé qu'une fois")
        XCTAssertEqual(phone.gateway.items.map(\.state), ["COMMITTED", "DEPOSITED"])
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["un.jpg": first.data, "deux.jpg": second.data])
    }

    // MARK: - Ce que le code a commencé finit avec le code

    func test_theFirstAdd_cutThenRetried_goesBackThroughTheCode_evenWithAKeyPinnedSince() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let photo = KernelIncoming.photo("plage.jpg")
        await phone.add([photo])
        XCTAssertEqual(phone.asked.count, 1, "ce téléphone n'a jamais ouvert le Kernel")
        phone.gateway.cut("PUT /me/kernel/items/:id/parts/:n")
        try await phone.answerWithTheCode()
        XCTAssertNotNil(phone.pin?.keys["IMAGE"])

        try await phone.retry()

        XCTAssertEqual(phone.asked.count, 2)
        XCTAssertEqual(phone.gateway.depositCalls, [])
        try await assertTheCodeKeeps([photo], on: phone, "reprise")
    }

    // MARK: - Un ajout coupé

    func test_aCutAdd_isRetriedWithTheSameSeal() async throws {
        let phone = try await readyPhone()
        let photo = KernelIncoming.photo("plage.jpg")
        phone.gateway.cut(Self.part, times: KernelDepositSender.tries)
        await phone.add([photo])
        XCTAssertEqual(phone.asked.count, 0, "une panne de réseau n'est pas un refus")
        XCTAssertEqual(phone.said.stops.count, 1)
        let seal = phone.gateway.items.first?.depositSeal

        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.map(\.depositSeal), [seal])
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    func test_aCutAdd_thatCanNoLongerGoWithoutTheCode_isFinishedByTheCode() async throws {
        let obstacles: [(String, @MainActor (KernelPhone) throws -> Void)] = [
            ("réglage activé", { try $0.gateway.requireCode() }),
            ("clé d'un autre moment", { $0.gateway.refuse(Self.start, 409, "KERNEL_DEPOSIT_KEY_MISMATCH") }),
            ("boîte pleine", { $0.gateway.refuse(Self.start, 409, "KERNEL_DEPOSIT_INBOX_FULL") }),
            ("Kernel en pause", { $0.gateway.refuse(Self.start, 423, "KERNEL_LOCKED") }),
            ("épingle effacée", { $0.pins.erase(for: KernelKeptVaultTests.account) }),
            ("fonction coupée", { $0.gateway.turnOff() }),
        ]
        for (what, obstacle) in obstacles {
            let phone = try await readyPhone()
            let photo = KernelIncoming.photo("plage.jpg")
            phone.gateway.cut(Self.part, times: KernelDepositSender.tries)
            await phone.add([photo])
            try obstacle(phone)

            try await phone.retry()

            XCTAssertEqual(phone.said.stops.count, 1, "\(what) : aucun message d'erreur")
            try await assertTheCodeKeeps([photo], on: phone, what)
        }
    }

    func test_aLostValidation_isFoundAlreadyKept_andNothingIsSentAgain() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        await phone.add([.photo("plage.jpg")])
        XCTAssertEqual(phone.said.stops.count, 1)
        XCTAssertTrue(phone.said.stops.first?.contains(KernelKeepCopy.maybeKept) == true)
        phone.gateway.forgetTape()

        try await phone.retry()

        XCTAssertEqual(phone.gateway.depositCalls, ["POST /me/kernel/deposits"])
        XCTAssertEqual(phone.said.kept.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
    }

    func test_aLostValidation_finishedByTheCode_isFoundAlreadyKept_too() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        let photo = KernelIncoming.photo("plage.jpg")
        await phone.add([photo])
        try phone.gateway.requireCode()
        try await phone.retry()
        phone.gateway.forgetTape()

        try await phone.answerWithTheCode()

        XCTAssertFalse(phone.gateway.tape.contains { $0.hasPrefix("PUT") })
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        XCTAssertEqual(phone.said.kept.count, 1)
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    // MARK: - La même pièce, redemandée au lieu de « Réessayer » (#26581)

    func test_aPieceThatMayBeKept_askedAgain_leavesAsTheSameItem() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        await phone.add([.photo("plage.jpg", piece: "1")])
        XCTAssertEqual(phone.said.stops.count, 1)

        await phone.add([.photo("plage.jpg", piece: "1")])

        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"], "un seul exemplaire")
        XCTAssertEqual(phone.said.kept.count, 1)
        XCTAssertNil(phone.said.retry, "« Réessayer » n'a plus rien à proposer")
        phone.keeper.forgetRetries()
        XCTAssertEqual(phone.said.refusals, [], "aucun doute ne reste")
    }

    func test_aPieceThatMayBeKept_askedAgain_thenFinishedByTheCode_staysTheSameItem() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        await phone.add([.photo("plage.jpg", piece: "1")])
        try phone.gateway.requireCode()

        await phone.add([.photo("plage.jpg", piece: "1")])
        XCTAssertEqual(phone.asked.count, 1)
        try await phone.answerWithTheCode()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"], "un seul exemplaire")
        XCTAssertEqual(phone.said.kept.count, 1)
    }

    func test_ofAWaitingBatch_onlyThePieceAskedAgainLeaves_andRetryTakesTheOthers() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        await phone.add([.photo("un.jpg", piece: "1"), .photo("deux.jpg", piece: "2")])

        await phone.add([.photo("deux.jpg", piece: "2")])
        XCTAssertEqual(phone.gateway.items.count, 2)
        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED", "DEPOSITED"], "chaque pièce une seule fois")
    }

    /// Reprise dans un lot dont une AUTRE pièce est coupée la première, la pièce douteuse reste tenue : elle repart sous le même
    /// élément, et son doute ne s'oublie pas sans un mot.
    func test_aPieceThatMayBeKept_laterInACutBatch_isStillHeld() async throws {
        for isAskedAgain in [true, false] {
            let phone = try await readyPhone()
            phone.gateway.cut(Self.commit, afterActing: true)
            await phone.add([.photo("deux.jpg", piece: "2")])
            phone.gateway.cut(Self.part, times: KernelDepositSender.tries)
            await phone.add([.photo("un.jpg", piece: "1"), .photo("deux.jpg", piece: "2")])
            XCTAssertEqual(phone.said.stops.count, 2)
            XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED", "PENDING"])

            if isAskedAgain {
                await phone.add([.photo("deux.jpg", piece: "2")])
                XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED", "PENDING"], "un seul exemplaire de « 2 »")
                try await phone.retry()
                XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED", "DEPOSITED"], "« Réessayer » ne reprend que « 1 »")
            }
            phone.keeper.leaveAll()

            XCTAssertEqual(phone.said.refusals, isAskedAgain ? [] : [KernelKeepCopy.unconfirmed])
        }
    }

    /// Le lot que la feuille cache, rend ou oublie : le doute y compte à n'importe quel rang, et « Réessayer » le lève.
    func test_aDoubtAtAnyRank_isHeldBack_givenBack_andSaid() async throws {
        var doubtful = KernelIncoming.photo("deux.jpg", piece: "2")
        doubtful.mayBeKept = true
        let items: [KernelIncoming] = [.photo("un.jpg", piece: "1"), doubtful]
        let ways: [(String, @MainActor (KernelBackgroundKeep) -> Void)] = [
            ("cachée", { $0.hold(nil, items) }), ("rendue", { $0.giveBack(items, to: KernelKeptVaultTests.account) }), ("oubliée", { $0.gaveUp(items) }),
        ]
        for (way, happens) in ways {
            let phone = KernelPhone(KernelGatewayDouble())
            happens(phone.keeper)
            phone.keeper.leaveAll()
            XCTAssertEqual(phone.said.refusals, [KernelKeepCopy.unconfirmed], way)
        }

        let phone = KernelPhone(KernelGatewayDouble())
        phone.keeper.giveBack(items, to: phone.around.account)
        _ = phone.keeper.takeUp([items[0]])
        phone.said.retry?()
        XCTAssertTrue(phone.hasRetried)
        phone.keeper.leaveAll()
        XCTAssertEqual(phone.said.refusals, [], "« Réessayer » tient maintenant la pièce")
    }

    // MARK: - Aucun refus sans sortie

    func test_everyRefusal_opensTheCodePad_onWhatIsNotKept() async throws {
        let refusals: [(Int, String)] = [
            (400, "KERNEL_INVALID_INPUT"), (409, "KERNEL_DEPOSIT_KEY_MISMATCH"), (409, "KERNEL_DEPOSIT_NOT_READY"),
            (409, "KERNEL_DEPOSIT_INBOX_FULL"), (409, "KERNEL_DEPOSIT_IN_PROGRESS"), (410, "KERNEL_VAULT_DESTROYED"), (423, "KERNEL_LOCKED"),
            (429, "KERNEL_DEPOSIT_BUDGET_EXCEEDED"), (500, "INTERNAL_ERROR"), (503, "KERNEL_UNAVAILABLE"), (418, "UN_CODE_INCONNU"),
        ]
        for (status, code) in refusals {
            for call in [Self.start, Self.part, Self.commit] {
                let phone = try await readyPhone()
                let kept = KernelIncoming.photo("un.jpg"), refused = KernelIncoming.photo("deux.jpg")
                phone.gateway.refuse(call, status, code, after: 1)

                await phone.add([kept, refused])

                let what = "\(status) \(code) sur \(call)"
                XCTAssertEqual(phone.said.stops + phone.said.refusals, [], what)
                try await assertTheCodeKeeps([refused], on: phone, what)
            }
        }
    }

    func test_aSpentBudget_atTheThirdOfFive_sendsTheLastThreeThroughTheCode() async throws {
        let phone = try await readyPhone()
        let photos = (1...5).map { KernelIncoming.photo("\($0).jpg") }
        phone.gateway.refuse(Self.start, 429, "KERNEL_DEPOSIT_BUDGET_EXCEEDED", after: 2)

        await phone.add(photos)

        XCTAssertEqual(phone.gateway.depositCalls.filter { $0 == Self.start }.count, 3)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED", "DEPOSITED"])
        try await assertTheCodeKeeps(Array(photos.suffix(3)), on: phone, "budget")
    }

    func test_aLostToken_isAskedAgainOnce_thenTheCodeFinishes() async throws {
        for (losses, needsTheCode) in [(1, false), (2, true)] {
            let phone = try await readyPhone()
            let photo = KernelIncoming.photo("plage.jpg")
            phone.gateway.refuse(Self.part, 403, "KERNEL_DEPOSIT_TOKEN_INVALID", times: losses)

            await phone.add([photo])

            XCTAssertEqual(phone.gateway.depositCalls.filter { $0 == Self.start }.count, 2)
            guard needsTheCode else {
                XCTAssertEqual(phone.asked.count, 0)
                XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
                continue
            }
            try await assertTheCodeKeeps([photo], on: phone, "second jeton perdu")
        }
    }

    func test_theCodeNowRequired_isRemembered_withoutReadingTheStatusAgain() async throws {
        let phone = try await readyPhone()
        let photo = KernelIncoming.photo("plage.jpg")
        phone.gateway.refuse(Self.start, 403, "KERNEL_DEPOSIT_CODE_REQUIRED")
        await phone.add([photo])
        XCTAssertEqual(phone.asked.count, 1)
        XCTAssertEqual(phone.pin?.setting?.requiresCode, true)
        phone.gateway.forgetTape()

        await phone.add([.photo("suivant.jpg")])

        XCTAssertEqual(phone.asked.count, 2)
        XCTAssertEqual(phone.gateway.tape, [])
    }

    func test_aFullKernel_saysSo_andDoesNotAskForTheCode() async throws {
        let phone = try await readyPhone()
        phone.gateway.refuse(Self.start, 409, "KERNEL_QUOTA_EXCEEDED")

        await phone.add([.photo("plage.jpg")])

        XCTAssertEqual(phone.asked.count, 0)
        XCTAssertEqual(phone.said.stops.count, 1)
        XCTAssertTrue(phone.said.stops.first?.contains(KernelVaultModel.message(for: KernelServiceError.quotaExceeded)) == true)
    }

    func test_aFullKernel_saysSo_withTheCodeToo() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        await phone.add([.photo("plage.jpg")])
        phone.gateway.refuse("POST /me/kernel/items", 409, "KERNEL_QUOTA_EXCEEDED")

        try await phone.answerWithTheCode()

        XCTAssertTrue(phone.said.stops.first?.contains(KernelVaultModel.message(for: KernelServiceError.quotaExceeded)) == true)
    }

    // MARK: - La sortie, l'arrière-plan

    /// La passerelle refuse pendant que le compte sort : rien ne s'ouvre, rien ne s'affiche (#26581).
    func test_aRefusalWhileTheAccountLeaves_opensNoPad_andSaysNothing() async throws {
        for (status, code) in [(409, "KERNEL_DEPOSIT_KEY_MISMATCH"), (409, "KERNEL_QUOTA_EXCEEDED")] {
            let phone = try await readyPhone()
            let answer = DispatchSemaphore(value: 0)
            phone.gateway.refuse(Self.start, status, code)
            phone.gateway.during(Self.start) { _ = answer.wait(timeout: .now() + 5) }
            let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [.photo("plage.jpg")], owner: KernelKeptVaultTests.account))
            XCTAssertTrue(isTaken, code)
            for _ in 0..<400 where !phone.gateway.tape.contains(Self.start) { try await Task.sleep(for: .milliseconds(5)) }
            let slowRevocation = Task<Void, Never> { while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) } }
            phone.keeper.revocations.follow(slowRevocation, waitingWith: KernelPatience())
            let leaving = Task { await phone.keeper.revocations.leaveAll() }
            for _ in 0..<400 where !phone.keeper.revocations.isLeavingAll { try await Task.sleep(for: .milliseconds(5)) }
            XCTAssertTrue(phone.keeper.revocations.isLeavingAll, code)

            answer.signal()
            await phone.depositsAreOver()

            XCTAssertEqual(phone.asked.count, 0, code)
            XCTAssertEqual(phone.said.stops + phone.said.refusals, [], code)
            slowRevocation.cancel()
            await leaving.value
        }
    }

    func test_theAccountLeaves_theAddStops_withoutAWord() async throws {
        let phone = try await readyPhone()
        phone.gateway.during(Self.part) { DispatchQueue.main.sync { MainActor.assumeIsolated { phone.around.account = "compte-b" } } }

        await phone.add([.photo("plage.jpg")])

        XCTAssertFalse(phone.gateway.depositCalls.contains { $0.hasSuffix("/commit") || $0.hasPrefix("DELETE") }, "rien ne part sous l'autre compte")
        XCTAssertEqual(phone.said.stops + phone.said.refusals + phone.said.kept.map(\.message), [])
        XCTAssertEqual(phone.asked.count, 0)
    }

    /// D'une publication dont une image part déjà, seules les autres partent ; l'ajout fini, la même image se rajoute.
    func test_aBatchHoldingAPieceUnderWay_addsOnlyTheOthers_andOnceDoneThePieceIsFreeAgain() async throws {
        let phone = try await readyPhone()
        let account = KernelKeptVaultTests.account
        let first = await phone.keeper.takes(KernelKeepBatch(items: [.photo("un.jpg", piece: "1")], owner: account))
        let both = await phone.keeper.takes(KernelKeepBatch(items: [.photo("un.jpg", piece: "1"), .photo("deux.jpg", piece: "2")], owner: account))
        XCTAssertEqual([first, both], [true, true])
        await phone.depositsAreOver()
        XCTAssertEqual(phone.gateway.items.count, 2)

        await phone.add([.photo("un.jpg", piece: "1")])

        XCTAssertEqual(phone.gateway.items.count, 3)
        XCTAssertEqual(phone.asked.count, 0)
    }

    /// Le premier ajout, que le code vient d'ouvrir, s'envoie encore ; le lot suivant part sans code, sauf cette pièce. Rend la
    /// main quand tout est retombé ; `false` : le pavé doit s'ouvrir.
    private func add(_ second: [KernelIncoming], whileTheCodeKeeps first: [KernelIncoming], on phone: KernelPhone) async throws -> Bool {
        let model = try await phone.openKernel(forKeeping: true)
        // L'état relu d'avance : la réponse retenue plus bas retient aussi toute autre requête du double.
        _ = await phone.depositor.decide(KernelKeepBatch(items: second, owner: KernelKeptVaultTests.account))
        phone.gateway.forgetTape()
        let answer = DispatchSemaphore(value: 0)
        phone.gateway.during("POST /me/kernel/items") { _ = answer.wait(timeout: .now() + 5) }
        let keeping = phone.keeper.keep(first, from: 0, with: model)
        for _ in 0..<400 where !phone.gateway.tape.contains("POST /me/kernel/items") { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertTrue(phone.gateway.tape.contains("POST /me/kernel/items"))

        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: second, owner: KernelKeptVaultTests.account))

        answer.signal()
        await keeping.value
        await phone.depositsAreOver()
        return isTaken
    }

    func test_thePieceTheCodeStillKeeps_doesNotLeaveAgainWithoutTheCode() async throws {
        let phone = KernelPhone(KernelGatewayDouble())

        let isTaken = try await add([.photo("un.jpg", piece: "1")], whileTheCodeKeeps: [.photo("un.jpg", piece: "1")], on: phone)

        XCTAssertTrue(isTaken)
        XCTAssertEqual(phone.gateway.depositCalls, [])
        XCTAssertEqual(phone.gateway.items.map(\.state), ["COMMITTED"])
        XCTAssertEqual(phone.said.adds, 1, "le second appui se redit")
        XCTAssertEqual(phone.said.kept.count, 1)

        await phone.add([.photo("un.jpg", piece: "1")])
        XCTAssertEqual(phone.gateway.items.count, 2, "la garde finie, la pièce se rajoute")
    }

    func test_aBatchHoldingAPieceTheCodeStillKeeps_addsOnlyTheOthers() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let both: [KernelIncoming] = [.photo("un.jpg", piece: "1"), .photo("deux.jpg", piece: "2")]

        let isTaken = try await add(both, whileTheCodeKeeps: [.photo("un.jpg", piece: "1")], on: phone)

        XCTAssertTrue(isTaken)
        XCTAssertEqual(phone.gateway.items.map(\.clientItemId).filter { $0 == both[1].clientItemId }.count, 1)
        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(phone.said.adds, 1)
    }

    /// Le réglage activé, rien ne change : la même pièce rouvre le pavé, sans un mot.
    func test_withTheCodeAskedAtEachAdd_thePieceTheCodeStillKeeps_opensThePadAgain() async throws {
        let gateway = KernelGatewayDouble()
        try gateway.requireCode()
        let phone = KernelPhone(gateway)

        let isTaken = try await add([.photo("un.jpg", piece: "1")], whileTheCodeKeeps: [.photo("un.jpg", piece: "1")], on: phone)

        XCTAssertFalse(isTaken)
        XCTAssertEqual(phone.said.adds, 0)
        XCTAssertEqual(gateway.depositCalls, [])
    }

    /// Deux fichiers que rien n'identifie ne se confondent pas ; et le pavé ne s'annonce pas « en cours ».
    func test_piecesWithoutAnIdentity_areNeverConfused_andTheCodePadSaysNothing() async throws {
        let phone = try await readyPhone()
        for _ in 1...2 { _ = await phone.keeper.takes(KernelKeepBatch(items: [.photo("a.jpg")], owner: KernelKeptVaultTests.account)) }
        await phone.depositsAreOver()
        XCTAssertEqual(phone.gateway.items.count, 2)
        XCTAssertEqual(phone.said.adds, 2)

        let fresh = KernelPhone(KernelGatewayDouble())
        await fresh.add([.photo("a.jpg")])
        XCTAssertEqual(fresh.asked.count, 1)
        XCTAssertEqual(fresh.said.adds, 0)
    }

    func test_signingOut_erasesTheUnfinishedAdd() async throws {
        let phone = try await readyPhone()
        phone.gateway.during(Self.part) {
            DispatchQueue.main.async { MainActor.assumeIsolated { _ = phone.keeper.stopDeposits() } }
        }

        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [.photo("plage.jpg")], owner: KernelKeptVaultTests.account))
        let runs = phone.keeper.depositRuns.values.compactMap(\.task)
        for run in runs { await run.value }

        XCTAssertTrue(isTaken)
        XCTAssertEqual(phone.gateway.items.count, 0)
        XCTAssertEqual(phone.said.stops, [])
    }

    func test_thePhoneLocks_theAddStops_andResumes() async throws {
        let phone = try await readyPhone()
        phone.gateway.during(Self.start) { DispatchQueue.main.sync { MainActor.assumeIsolated { phone.around.isUnlocked = false } } }
        await phone.add([.photo("plage.jpg")])
        XCTAssertFalse(phone.gateway.depositCalls.contains { $0.hasPrefix("PUT") }, "les octets d'un téléphone verrouillé ne se lisent pas")
        XCTAssertEqual(phone.said.stops.count, 1)

        phone.around.isUnlocked = true
        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
    }

    func test_anAddFinishedAway_isSaidOnReturn_andHoldsNoLease() async throws {
        let phone = try await readyPhone()
        let ended = phone.tasks.ended.count
        phone.around.isAway = true
        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [.photo("plage.jpg")], owner: KernelKeptVaultTests.account))
        XCTAssertTrue(isTaken)
        for _ in 0..<400 where phone.tasks.ended.count == ended { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        XCTAssertEqual(phone.said.kept.count, 0)

        for _ in 0..<400 where phone.said.kept.isEmpty {
            phone.center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
            try await Task.sleep(for: .milliseconds(5))
        }

        XCTAssertEqual(phone.said.kept.count, 1)
    }
}
