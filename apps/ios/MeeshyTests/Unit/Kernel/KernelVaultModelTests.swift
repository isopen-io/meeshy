import Combine
import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK
import UIKit

/// #22449 — le Kernel tient sa promesse : quitter révoque la session serveur,
/// l'arrière-plan efface les clés SUR-LE-CHAMP, et chaque appel passe par le
/// client et le service injectés.
@MainActor
final class KernelVaultModelTests: XCTestCase {

    // MARK: - Ouverture et sortie

    func test_leave_afterOpening_forgetsKeysAtOnce_andRevokesTheServerSession() async throws {
        let (model, service, _) = try await openedModel()

        let revocation = model.leave()

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        await revocation.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_reopenAfterLeave_asksForTheCodeAgain() async throws {
        let (model, _, _) = try await openedModel()

        await model.leave().value
        await model.refresh()

        guard case .locked = model.phase else { return XCTFail("après la sortie, le Kernel redemande son code ; reçu \(model.phase)") }
    }

    func test_background_forgetsKeysBeforeAnyTaskRuns_andRevokes() async throws {
        let (model, service, _) = try await openedModel()

        let revocation = model.scenePhaseChanged(.background)

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        await revocation?.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_hostedKernel_itsWindowGoesToBackgroundWhileTheAppStaysActive_forgetsKeysAndRevokes() async throws {
        let (model, service, _) = try await openedModel()
        let center = NotificationCenter()
        let kernelWindow = NSObject()
        let tracker = KernelScenePhaseTracker(center: center)
        tracker.attach(to: kernelWindow, initial: .active)

        center.post(name: UIScene.didEnterBackgroundNotification, object: kernelWindow)
        let revocation = model.scenePhaseChanged(tracker.phase)

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        await revocation?.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_background_duringAnUnlockInFlight_neverOpensTheKernel_andRevokesTheLateSession() async throws {
        let (model, service) = try unopenedModel()
        await service.holdUnlockFinish()

        let unlocking = Task { await model.unlock(code: "code-du-kernel-1") }
        await service.untilUnlockFinishWaits()
        await model.scenePhaseChanged(.background)?.value
        await service.releaseUnlockFinish()
        _ = await unlocking.value

        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    func test_leave_duringAnUnlockInFlight_revokesTheLateSession() async throws {
        let (model, service) = try unopenedModel()
        await service.holdUnlockFinish()

        let unlocking = Task { await model.unlock(code: "code-du-kernel-1") }
        await service.untilUnlockFinishWaits()
        await model.leave().value
        await service.releaseUnlockFinish()
        _ = await unlocking.value

        XCTAssertFalse(model.isOpen)
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    /// Le code déjà parti se vérifie jusqu'au bout : un essai abandonné compterait comme une ouverture interrompue.
    func test_unlock_goesToItsEnd_whenTheScreenClosesOrTheAppLeaves() async throws {
        for inBackground in [false, true] {
            let scheduler = RecordingBackgroundTasks()
            let (model, service, _) = try await openedModel(backgroundTasks: scheduler)
            await service.hold(.unlockStart)
            let unlocking = Task { await model.unlock(code: "code-du-dossier-1", category: .image) }
            await service.untilWaiting(at: .unlockStart)
            XCTAssertEqual(scheduler.begun.filter { $0 == "kernel.unlock" }.count, 2, "l'essai tient sous une tâche d'arrière-plan")

            unlocking.cancel()
            let left = inBackground ? model.scenePhaseChanged(.background) : Task { await model.leave().value }
            for _ in 0..<20 { await Task.yield() }
            let early = await service.lockedSessions
            XCTAssertEqual(early, [], "la session se révoque après l'essai qui s'en sert")
            await service.release(.unlockStart)
            let outcome = await unlocking.value
            guard case .error = outcome else { return XCTFail("une sortie n'est pas un code faux : \(outcome)") }
            XCTAssertNil(KernelUnlockView.failure(after: outcome))
            await left?.value

            let finishes = await service.finishes
            XCTAssertEqual(finishes.count, 2, "l'ouverture, puis le dossier")
            XCTAssertEqual(finishes.last?.session, "session-1")
            XCTAssertEqual(finishes.last?.isCancelled, false)
            let revoked = await service.lockedSessions
            XCTAssertEqual(revoked, ["session-1"])
            XCTAssertFalse(model.isOpen)
            XCTAssertTrue(model.openedCategories.isEmpty)
            XCTAssertEqual(scheduler.ended.count, scheduler.begun.count)
        }
    }

    /// Quoi qu'il arrive à l'essai, la session du coffre se révoque, et aucune clé ne revient.
    func test_leave_revokesTheSession_evenWhenTheCheckFails_orNeverAnswers() async throws {
        for answers in [true, false] {
            let scheduler = RecordingBackgroundTasks()
            let (model, service, _) = try await openedModel(backgroundTasks: scheduler)
            model.verificationPatience = answers ? .seconds(30) : .milliseconds(80)
            await service.rejectNextUnlock(with: try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
            {"consecutiveFailures":1,"destroyed":false,"attemptsBeforeNextConsequence":2,"nextFailureDestroys":false}
            """.utf8)))
            await service.hold(.unlockFinish)
            let unlocking = Task { await model.unlock(code: "code-du-dossier-1", category: .image) }
            await service.untilWaiting(at: .unlockFinish)

            let revocation = model.leave()
            XCTAssertNil(model.masterKeyIfOpen)
            if answers {
                await service.release(.unlockFinish)
            } else {
                scheduler.expirationHandlers.forEach { $0() }
            }
            await revocation.value
            let revoked = await service.lockedSessions
            XCTAssertEqual(revoked, ["session-1"])

            await service.release(.unlockFinish)
            _ = await unlocking.value
            XCTAssertFalse(model.isOpen)
            XCTAssertNil(model.masterKeyIfOpen)
            XCTAssertNil(model.keptKeyIfOpen)
            XCTAssertTrue(model.openedCategories.isEmpty)
            XCTAssertThrowsError(try model.session())
        }
    }

    /// Un autre appareil verrouille pendant la vérification d'un dossier : la session de l'essai se révoque, code juste ou non.
    func test_unlock_lockedElsewhereMeanwhile_revokesTheSessionItUsed() async throws {
        for isRight in [true, false] {
            let (model, service, _) = try await openedModel()
            if !isRight {
                await service.rejectNextUnlock(with: try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
                {"consecutiveFailures":1,"destroyed":false,"attemptsBeforeNextConsequence":2,"nextFailureDestroys":false}
                """.utf8)))
            }
            await service.hold(.unlockFinish)
            let unlocking = Task { await model.unlock(code: "code-du-dossier-1", category: .image) }
            await service.untilWaiting(at: .unlockFinish)

            _ = model.stateChanged(KernelStateEvent(reason: "locked", epoch: 2, at: Date(), origin: "autre-appareil"))
            await service.release(.unlockFinish)
            _ = await unlocking.value

            let revoked = await service.lockedSessions
            XCTAssertEqual(revoked, ["session-1"], "code juste : \(isRight)")
            XCTAssertFalse(model.isOpen)
            XCTAssertTrue(model.openedCategories.isEmpty)
        }
    }

    /// Renoncer à un message laisse aussi finir l'essai en vol avant de révoquer sa session.
    func test_leaveAbandoning_revokesTheSessionAfterTheCheckThatUsesIt() async throws {
        let (model, service) = try await modelChecking(KernelRevocations())

        let leaving = model.leave(abandoning: try KernelKeptVaultTests.parcel())
        try await Task.sleep(for: .milliseconds(100))
        let early = await service.lockedSessions
        XCTAssertEqual(early, [])
        await service.release(.unlockFinish)
        await leaving.value

        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    /// Quitter pendant un essai lent, puis se déconnecter : la révocation part avant que le jeton du compte ne s'efface.
    func test_signOut_afterLeavingDuringASlowCheck_revokesWithoutWaitingForIt() async throws {
        for abandons in [false, true] {
            let revocations = KernelRevocations()
            let (model, service) = try await modelChecking(revocations)
            let keeper = KernelBackgroundKeep(center: NotificationCenter(), owner: { "compte-a" },
                                              accounts: Empty(completeImmediately: false).eraseToAnyPublisher(),
                                              sessionEnding: nil, revocations: revocations)
            if abandons { model.leave(abandoning: try KernelKeptVaultTests.parcel()) } else { model.leave() }
            await Task.yield()

            let ending = Task { await keeper.endBeforeSignOut() }
            for _ in 0..<40 where await service.lockedSessions.isEmpty { try await Task.sleep(for: .milliseconds(50)) }

            let revoked = await service.lockedSessions
            XCTAssertEqual(revoked, ["session-1"], "message abandonné : \(abandons)")
            await service.release(.unlockFinish)
            await ending.value
        }
    }

    /// Un coffre ouvert dont le code d'un dossier attend encore sa réponse.
    private func modelChecking(_ revocations: KernelRevocations) async throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try Self.status(failures: 0, before: 3),
                                        grant: try Self.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey()))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     revocations: revocations, account: { "compte-a" })
        _ = await model.unlock(code: "code-du-kernel-1")
        await service.hold(.unlockFinish)
        Task { _ = await model.unlock(code: "code-du-dossier-1", category: .image) }
        await service.untilWaiting(at: .unlockFinish)
        return (model, service)
    }

    /// Le compte a déjà changé : la révocation n'attend personne.
    func test_leave_afterAnAccountSwitch_revokesWithoutWaitingForTheCheck() async throws {
        let owner = AccountBox()
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try Self.status(failures: 0, before: 3),
                                        grant: try Self.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey()))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(), account: { owner.id })
        _ = await model.unlock(code: "code-du-kernel-1")
        await service.hold(.unlockFinish)
        let unlocking = Task { await model.unlock(code: "code-du-dossier-1", category: .image) }
        await service.untilWaiting(at: .unlockFinish)

        owner.id = nil
        await model.leave().value

        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
        await service.release(.unlockFinish)
        _ = await unlocking.value
        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
    }

    func test_leave_duringACreationInFlight_saysTheKernelExists_andRevokesTheLateSession() async throws {
        let (model, service) = try unopenedModel()
        await service.hold(.setupFinish)

        let creating = Task { await model.create(code: "code-du-kernel-1") }
        await service.untilWaiting(at: .setupFinish)
        await model.leave().value
        await service.release(.setupFinish)
        let outcome = await creating.value

        XCTAssertEqual(outcome, .createdButLocked)
        XCTAssertTrue(model.createdWhileLeaving)
        guard case .locked = model.phase else { return XCTFail("le coffre créé redemande son code ; reçu \(model.phase)") }
        XCTAssertFalse(model.isOpen)
        XCTAssertNil(model.masterKeyIfOpen)
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    // MARK: - Tout se déchiffre dès le code (#23824)

    func test_decodeEverything_readsEveryReadableFolderAtTheSameTime_andTheirThumbnails() async throws {
        let thumbnails = KernelThumbnailCache()
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(thumbnails: thumbnails, categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck),
                                   try Self.sealedRow(id: "doc", categoryKey: ck, category: .document)])
        await service.hold(.items)

        let decoding = Task { await model.decodeEverything() }
        var simultaneous = 0
        for _ in 0..<200 where simultaneous < KernelCategory.allCases.count {
            simultaneous = await service.waiting(at: .items)
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        await service.release(.items)
        await decoding.value

        XCTAssertEqual(simultaneous, KernelCategory.allCases.count, "les dossiers se lisent ensemble, pas l'un après l'autre")
        XCTAssertEqual(model.entries[.image]?.map(\.id), ["photo"])
        XCTAssertEqual(model.entries[.document]?.first?.manifest.name, "secret-doc.jpg")
        XCTAssertNotNil(thumbnails.image(for: "photo"))
        XCTAssertNil(model.lastError)
    }

    /// Sous le pavé qui ondule, l'ouverture ne lit que la PREMIÈRE page de chaque dossier : l'accueil lit le reste.
    func test_decodeEverything_firstPagesOnly_asksOnePagePerFolder() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck)])
        await service.serveEndlessPages()

        await model.decodeEverything(firstPagesOnly: true)

        let requests = await service.itemRequests
        XCTAssertEqual(requests.count, KernelCategory.allCases.count)
        XCTAssertTrue(requests.allSatisfy { $0.cursor == nil })
        XCTAssertEqual(model.entries[.image]?.map(\.id), ["photo"])
    }

    /// Naviguer d'une puce à l'autre ne relit rien : un dossier lu dont le compte servi n'a pas changé reste en mémoire.
    func test_decodeEverything_aFolderAlreadyReadWithItsServedCount_isNotReadAgain() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "p1", categoryKey: ck), try Self.sealedRow(id: "p2", categoryKey: ck)])
        await model.decodeEverything()
        let first = await service.itemRequests.count

        await model.decodeEverything()

        let second = await service.itemRequests.count
        XCTAssertEqual(second, first, "le compte servi (2 images, 0 ailleurs) est celui qui est en mémoire")
        XCTAssertEqual(Set(model.entries[.image]?.map(\.id) ?? []), ["p1", "p2"])
    }

    func test_decodeEverything_oneFolderFails_theOthersAreKept() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck),
                                   try Self.sealedRow(id: "doc", categoryKey: ck, category: .document)])
        await service.failItems(of: .document, with: URLError(.timedOut))

        await model.decodeEverything()

        XCTAssertEqual(model.entries[.image]?.map(\.id), ["photo"])
        XCTAssertNil(model.entries[.document])
    }

    func test_decodeEverything_cancelledRequests_publishNoError() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        for category in KernelCategory.allCases {
            await service.failItems(of: category, with: category == .image ? CancellationError() : URLError(.cancelled))
        }

        await model.decodeEverything()

        XCTAssertTrue(model.entries.isEmpty)
        XCTAssertNil(model.lastError)
    }

    func test_decodeEverything_leaveDuringTheFetch_keepsNothing() async throws {
        let thumbnails = KernelThumbnailCache()
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(thumbnails: thumbnails, categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck)])
        await service.hold(.items)

        let decoding = Task { await model.decodeEverything() }
        await service.untilWaiting(at: .items)
        await model.leave().value
        await service.release(.items)
        await decoding.value

        XCTAssertTrue(model.entries.isEmpty)
        XCTAssertNil(thumbnails.image(for: "photo"))
    }

    // MARK: - La copie pour envoi (#23824)

    /// Les parts se lisent EN MÊME TEMPS, se remettent dans l'ordre, et la progression monte jusqu'au bout.
    func test_content_readsThePartsAtTheSameTime_reassemblesThemInOrder_andReportsItsProgress() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        let plain = Data((0..<(KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart * 2 + 10)).map { UInt8(truncatingIfNeeded: $0 &* 7) })
        let (row, parts) = try Self.sealedItem(id: "film", plain: plain, categoryKey: ck)
        await service.serve(rows: [row], parts: parts)
        await model.loadEntries(.image)
        let entry = try XCTUnwrap(model.entries[.image]?.first)
        await service.hold(.downloadPart)
        let progress = ProgressRecord()

        let reading = Task { try await model.content(of: entry) { progress.values.append($0) } }
        var simultaneous = 0
        for _ in 0..<200 where simultaneous < parts.count {
            simultaneous = await service.waiting(at: .downloadPart)
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        await service.release(.downloadPart)
        let data = try await reading.value

        XCTAssertEqual(simultaneous, parts.count)
        XCTAssertEqual(data, plain)
        XCTAssertEqual(progress.values.last, 1)
        XCTAssertEqual(progress.values, progress.values.sorted(), "la progression ne recule jamais")
    }

    /// Envoyer : la pièce paraît AUSSITÔT (nom, vignette), puis arrive en clair, sans confirmation.
    func test_send_announcesThePieceAtOnce_thenDeliversIt() async throws {
        let ck = KernelCrypto.randomKey()
        let dek = KernelCrypto.randomKey()
        let clair = Data("clair".utf8)
        let (model, service, _) = try await openedModel(categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck, dek: dek, plainSize: clair.count)],
                            parts: try KernelCrypto.sealParts(clair, dek: dek))
        await model.loadEntries(.image)
        let entry = try XCTUnwrap(model.entries[.image]?.first)
        let record = PickRecord()

        await model.send([entry]) { record.events.append($0) }.value

        guard case .started(let start) = record.events.first else { return XCTFail("la pièce n'est pas annoncée d'abord") }
        XCTAssertEqual(start.name, "secret-photo.jpg")
        XCTAssertNotNil(start.thumbnail)
        guard case .delivered(let id, let item) = record.events.last else { return XCTFail("la pièce n'est pas arrivée") }
        XCTAssertEqual(id, start.id)
        XCTAssertEqual(item.data, clair)
    }

    // MARK: - Une opération en vol ne repeuple pas un Kernel quitté

    func test_leave_duringAListingInFlight_keepsNoDecryptedNameNorThumbnail() async throws {
        let thumbnails = KernelThumbnailCache()
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(thumbnails: thumbnails, categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck)])
        await service.hold(.items)

        let listing = Task { await model.loadEntries(.image) }
        await service.untilWaiting(at: .items)
        await model.leave().value
        await service.release(.items)
        _ = await listing.value

        XCTAssertTrue(model.entries.isEmpty)
        XCTAssertNil(thumbnails.image(for: "photo"))
        XCTAssertNil(model.lastError)
    }

    func test_leave_duringAReadInFlight_handsNothingBack() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        let row = try Self.sealedRow(id: "photo", categoryKey: ck)
        await service.serve(rows: [row])
        await model.loadEntries(.image)
        let entry = try XCTUnwrap(model.entries[.image]?.first)
        await service.hold(.downloadPart)

        let reading = Task { try await model.content(of: entry) }
        await service.untilWaiting(at: .downloadPart)
        await model.leave().value
        await service.release(.downloadPart)

        do {
            _ = try await reading.value
            XCTFail("une lecture partie avant la sortie ne rend rien après")
        } catch {
            XCTAssertEqual(error as? KernelLeftDuringOperation, KernelLeftDuringOperation())
        }
    }

    func test_leave_revokesUnderABackgroundTask_endedOnceTheRequestIsDone() async throws {
        let scheduler = RecordingBackgroundTasks()
        let (model, service, _) = try await openedModel(backgroundTasks: scheduler)

        let revocation = model.leave()

        XCTAssertEqual(scheduler.begun, ["kernel.unlock", "kernel.lock"])
        await revocation.value
        let revoked = await service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
        XCTAssertEqual(scheduler.ended.count, 2)
    }

    func test_backgroundTaskExpiry_endsTheTaskBeforeTheHandlerReturns() {
        let scheduler = RecordingBackgroundTasks()
        let lease = BackgroundTaskLease(scheduler: scheduler, name: "kernel.lock")

        scheduler.expirationHandlers.first?()

        XCTAssertEqual(scheduler.ended.count, 1, "UIKit exige une fin synchrone dans le gestionnaire d'expiration")
        lease.end()
        XCTAssertEqual(scheduler.ended.count, 1)
    }

    func test_inactive_keepsTheKernelOpen() async throws {
        let (model, _, _) = try await openedModel()

        XCTAssertNil(model.scenePhaseChanged(.inactive))

        XCTAssertTrue(model.isOpen)
    }

    // MARK: - Réglages

    func test_changeVaultCode_registersWithTheInjectedClient() async throws {
        let (model, service, opaque) = try await openedModel()

        let changed = await model.changeVaultCode(to: "nouveau-code-7")

        XCTAssertTrue(changed)
        let registrations = await opaque.registrations
        XCTAssertEqual(registrations, ["nouveau-code-7"])
        let targets = await service.codeTargets
        XCTAssertEqual(targets, ["VAULT"])
    }

    /// #22929 — un changement qui ne dit pas sa forme l'efface : elle part avec le code. Un dossier n'en a pas.
    func test_changeVaultCode_saysTheKindOfTheCode_aFolderSaysNone() async throws {
        let (model, service, _) = try await openedModel()

        _ = await model.changeVaultCode(to: "nouveau-code-7", kind: .alphanumeric)
        _ = await model.setOwnCode("284917", for: .video)

        let kinds = await service.codeKinds
        XCTAssertEqual(kinds, [.alphanumeric, nil])
    }

    func test_changeVaultCode_opensOnceBeforePosingTheCode() async throws {
        let (model, service, _) = try await openedModel()

        let changed = await model.changeVaultCode(to: "nouveau-code-7")

        XCTAssertTrue(changed)
        let proofs = await service.proofs
        XCTAssertEqual(proofs, [KernelCodeProof(trialToken: "trial", finishLoginRequest: "finish")])
    }

    func test_aNewCodeWhoseKeyArrivesAltered_isNeverPosed() async throws {
        let (model, service, _) = try await openedModel()
        await service.alterWrappedKeys()

        let changed = await model.changeVaultCode(to: "nouveau-code-7")

        XCTAssertFalse(changed)
        XCTAssertTrue(model.isOpen, "l'ancien code reste, et le Kernel aussi")
        XCTAssertEqual(model.lastError, KernelVaultModel.message(for: KernelCodeNotProven()))
        let proofs = await service.proofs
        XCTAssertTrue(proofs.isEmpty, "rien n'est posé")
    }

    func test_removingAnOwnCodeWhoseKeyArrivesAltered_keepsThatCode() async throws {
        let (model, service, _) = try await openedModel()
        await service.alterWrappedKeys()

        let removed = await model.removeOwnCode(for: .image)

        XCTAssertFalse(removed)
        XCTAssertEqual(model.lastError, KernelVaultModel.message(for: KernelCodeNotProven()))
        let proofs = await service.proofs
        XCTAssertTrue(proofs.isEmpty, "l'ancienne clé reste en place")
    }

    func test_removingAnOwnCode_sendsTheProofOfTheKeyReceived() async throws {
        let (model, service, _) = try await openedModel()

        let removed = await model.removeOwnCode(for: .image)

        XCTAssertTrue(removed)
        let proofs = await service.proofs
        XCTAssertEqual(proofs, [KernelCodeProof(trialToken: "trial", finishLoginRequest: "")])
    }

    /// #24521 — la réponse d'une écriture partie avant la sortie ne referme pas le coffre rouvert entre-temps.
    func test_aSettingAnsweredAfterLeavingAndReopening_touchesNeitherTheKeysNorTheError() async throws {
        let writes: [(name: String, run: @MainActor (KernelVaultModel) async -> Bool)] = [
            ("changer le code", { await $0.changeVaultCode(to: "nouveau-code-7") }),
            ("code d'un dossier", { await $0.setOwnCode("code-du-dossier-1", for: .image) }),
            ("retirer le code d'un dossier", { await $0.removeOwnCode(for: .image) }),
        ]
        for write in writes {
            let (model, service, _) = try await openedModel()
            await service.hold(.codeFinish)
            let writing = Task { await write.run(model) }
            await service.untilWaiting(at: .codeFinish)

            await model.leave().value
            let reopened = await model.unlock(code: "code-du-kernel-1")
            XCTAssertEqual(reopened, .opened, write.name)
            await service.refuseCodeFinish(with: .sessionRequired)
            await service.release(.codeFinish)
            let applied = await writing.value

            XCTAssertFalse(applied, write.name)
            XCTAssertTrue(model.isOpen, write.name)
            XCTAssertNotNil(model.masterKeyIfOpen, write.name)
            XCTAssertNil(model.lastError, write.name)
        }
    }

    /// Sans sortie entre-temps, la même réponse ferme le coffre et le dit.
    func test_aSettingRefusedForItsSession_stillClosesTheKernelItLeftFrom() async throws {
        let (model, service, _) = try await openedModel()
        await service.refuseCodeFinish(with: .sessionRequired)

        let applied = await model.changeVaultCode(to: "nouveau-code-7")

        XCTAssertFalse(applied)
        XCTAssertNil(model.masterKeyIfOpen)
        XCTAssertEqual(model.lastError, KernelVaultModel.message(for: KernelServiceError.sessionRequired))
    }

    func test_aCreationWithOneAlteredFolderKey_createsNothing() async throws {
        let (model, service) = try unopenedModel()
        await service.alterOneFolder()

        let outcome = await model.create(code: "code-du-kernel-1")

        XCTAssertEqual(outcome, .failed)
        let proofs = await service.proofs
        XCTAssertTrue(proofs.isEmpty, "rien n'est créé")
    }

    func test_aGatewayWithoutTrials_stillChangesTheCode() async throws {
        let (model, service, _) = try await openedModel()
        await service.forgetTrials()

        let changed = await model.changeVaultCode(to: "nouveau-code-7")

        XCTAssertTrue(changed)
        let proofs = await service.proofs
        XCTAssertEqual(proofs, [nil])
    }

    // MARK: - Éléments

    func test_takenNames_listsACategoryNotYetOpened_soANewNameNeverRepeatsIt() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "photo", categoryKey: ck)])
        XCTAssertNil(model.entries[.image])

        let taken = await model.takenNames(in: .image)

        XCTAssertEqual(taken, ["secret-photo.jpg"])
    }

    func test_delete_dropsOnlyTheDeletedThumbnail() async throws {
        let thumbnails = KernelThumbnailCache()
        let (model, _, _) = try await openedModel(thumbnails: thumbnails)
        let image = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).image { _ in }
        thumbnails.store(image, for: "kept")
        thumbnails.store(image, for: "gone")

        _ = await model.deletes(try Self.entry(id: "gone"))

        XCTAssertNotNil(thumbnails.image(for: "kept"))
        XCTAssertNil(thumbnails.image(for: "gone"))
    }

    /// Une liste partie avant une suppression rapporte encore l'élément : elle ne le ramène pas (#24586).
    func test_delete_duringAListingInFlight_neverBringsTheItemBack() async throws {
        let thumbnails = KernelThumbnailCache()
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(thumbnails: thumbnails, categoryKey: ck)
        let kept = try Self.sealedRow(id: "kept", categoryKey: ck)
        await service.serve(rows: [kept, try Self.sealedRow(id: "gone", categoryKey: ck)])
        await model.loadEntries(.image)
        let gone = try XCTUnwrap(model.entries[.image]?.first { $0.id == "gone" })
        await service.hold(.items)

        let listing = Task { await model.loadEntries(.image) }
        await service.untilWaiting(at: .items)
        let deleting = Task { await model.deletes(gone) }
        var waiting = 0
        for _ in 0..<200 where waiting < 2 {
            waiting = await service.waiting(at: .items)
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(model.entries[.image]?.map(\.id), ["kept"], "retiré sans attendre la relecture")
        await service.releaseOne(.items)
        _ = await listing.value

        XCTAssertEqual(model.entries[.image]?.map(\.id), ["kept"])
        XCTAssertNil(thumbnails.image(for: "gone"))
        await service.serve(rows: [kept])
        await service.release(.items)
        _ = await deleting.value
        XCTAssertEqual(model.entries[.image]?.map(\.id), ["kept"])
    }

    /// Une vidéo de réel se scelle PART PAR PART pendant l'envoi, quelques-unes à la fois (#26933) : chacune part une fois sous
    /// son rang, et leur suite s'ouvre en l'original.
    func test_add_sealsAndSendsEachPartOnce_andTheirSequenceOpensToTheOriginal() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        let plain = Data((0..<(KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart * 2 + 10)).map { UInt8(truncatingIfNeeded: $0) })

        let kept = await model.add(KernelIncoming(data: plain, name: "vague.mp4", mimeType: "video/mp4", category: .video, source: "publication"))

        XCTAssertTrue(kept)
        let allCreated = await service.created
        let created = try XCTUnwrap(allCreated.first)
        XCTAssertEqual(created.partCount, 3)
        XCTAssertEqual(created.cipherSize, KernelCrypto.cipherSize(plainSize: plain.count))
        let uploaded = await service.uploaded.sorted { $0.index < $1.index }
        XCTAssertEqual(uploaded.map(\.index), [0, 1, 2])
        let dek = try KernelCrypto.unwrapItemKey(created.wrappedDek, categoryKey: ck, clientItemId: created.clientItemId)
        XCTAssertEqual(try KernelCrypto.openParts(uploaded.map(\.bytes), dek: dek), plain)
    }

    /// #24641 — un élément ajouté paraît sans attendre de relecture, et une relecture ne le double pas.
    func test_add_showsTheItemWithoutWaiting_thenOneRereadingConfirmsIt() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        await service.serve(rows: [try Self.sealedRow(id: "avant", categoryKey: ck)])
        await model.loadEntries(.image)
        let before = await service.itemRequests.count

        let kept = await model.add(KernelIncoming(data: Data(repeating: 3, count: 64), name: "plage.jpg", mimeType: "image/jpeg",
                                                  category: .image, source: "publication"), relists: false)

        XCTAssertTrue(kept)
        XCTAssertEqual(model.entries[.image]?.map(\.manifest.name).first, "plage.jpg")
        XCTAssertEqual(model.entries[.image]?.count, 2)
        let after = await service.itemRequests.count
        XCTAssertEqual(after, before, "aucune relecture par élément")
        let shown = try XCTUnwrap(model.entries[.image]?.first)
        XCTAssertEqual(try KernelOpenedPage.manifest(of: shown.row, categoryKey: ck, depositKey: nil).name, "plage.jpg",
                       "la ligne montrée s'ouvre comme celle que servira la passerelle")
    }

    /// La validation passe côté serveur mais sa réponse se perd : le nouvel
    /// essai retrouve l'élément déjà validé, n'envoie plus rien et n'en crée
    /// pas un second.
    func test_add_commitResponseLost_retryFindsTheCommittedItem_andCreatesNoSecond() async throws {
        let (model, service, _) = try await openedModel()
        await service.loseNextCommitResponse()
        let incoming = KernelIncoming(data: Data(repeating: 3, count: 64), name: "plage.jpg", mimeType: "image/jpeg",
                                      category: .image, source: "publication")

        let firstTry = await model.add(incoming)
        let partsAfterFirst = await service.uploaded.count
        let retry = await model.add(incoming)

        XCTAssertFalse(firstTry, "la réponse perdue se dit")
        XCTAssertTrue(retry)
        let created = await service.created
        XCTAssertEqual(Set(created.map(\.clientItemId)).count, 1, "un seul élément, retrouvé par son identifiant client")
        let committed = await service.committed
        XCTAssertEqual(committed, ["item-1"])
        let uploaded = await service.uploaded
        XCTAssertEqual(uploaded.count, partsAfterFirst, "rien n'est renvoyé pour un élément déjà validé")
    }

    /// Un échec après la création laisse un élément en attente : le nouvel
    /// essai le reprend sous la même DEK au lieu d'en ouvrir un second.
    func test_add_failsAfterCreation_retryResumesTheSamePendingItem_underTheSameKey() async throws {
        let ck = KernelCrypto.randomKey()
        let (model, service, _) = try await openedModel(categoryKey: ck)
        let plain = Data(repeating: 9, count: 64)
        let incoming = KernelIncoming(data: plain, name: "plage.jpg", mimeType: "image/jpeg", category: .image, source: "publication")
        await service.hold(.uploadPart)
        let first = Task { await model.add(incoming) }
        await service.untilWaiting(at: .uploadPart)
        await model.scenePhaseChanged(.background)?.value
        await service.release(.uploadPart)
        let failed = await first.value
        XCTAssertFalse(failed)

        model.scenePhaseChanged(.active)
        let reopened = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(reopened, .opened)
        let resumed = await model.add(incoming)
        XCTAssertTrue(resumed)
        let created = await service.created
        XCTAssertEqual(created.count, 2)
        XCTAssertEqual(Set(created.map(\.clientItemId)).count, 1)
        let committed = await service.committed
        XCTAssertEqual(committed, ["item-1"])
        let uploaded = await service.uploaded
        let lastPart = try XCTUnwrap(uploaded.last)
        let dek = try KernelCrypto.unwrapItemKey(created[0].wrappedDek, categoryKey: ck, clientItemId: created[0].clientItemId)
        XCTAssertEqual(try KernelCrypto.openParts([lastPart.bytes], dek: dek), plain,
                       "les parts du nouvel essai s'ouvrent sous la DEK que la passerelle a gardée du premier")
    }

    /// Un fichier creux d'UN octet de trop, projeté sans être lu : `add` ne
    /// crée rien et n'envoie rien.
    func test_add_beyondThePartsThePassagewayAccepts_sendsNothing() async throws {
        XCTAssertEqual(KernelCrypto.partCount(plainSize: KernelCrypto.maxPlainSize), KernelCrypto.maxParts)
        let (model, service, _) = try await openedModel()
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-trop-\(UUID().uuidString)")
        XCTAssertTrue(FileManager.default.createFile(atPath: file.path, contents: nil))
        defer { try? FileManager.default.removeItem(at: file) }
        let handle = try FileHandle(forWritingTo: file)
        try handle.truncate(atOffset: UInt64(KernelCrypto.maxPlainSize + 1))
        try handle.close()
        let sparse = try Data(contentsOf: file, options: .alwaysMapped)

        let kept = await model.add(KernelIncoming(data: sparse, name: "trop.mp4", mimeType: "video/mp4", category: .video, source: "publication"))

        XCTAssertFalse(kept)
        let created = await service.created
        let uploaded = await service.uploaded
        XCTAssertTrue(created.isEmpty)
        XCTAssertTrue(uploaded.isEmpty)
    }

    /// Le verrouillage pendant l'envoi ARRÊTE la boucle : aucune part ne se
    /// scelle ni ne part après, rien n'est validé — la DEK ne survit pas à la sortie.
    func test_add_backgroundWhilePartsAreLeaving_sendsNoFurtherPart_andCommitsNothing() async throws {
        let (model, service, _) = try await openedModel()
        let plain = Data(repeating: 7, count: KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart * 5 + 10)
        await service.hold(.uploadPart)

        let adding = Task { await model.add(KernelIncoming(data: plain, name: "vague.mp4", mimeType: "video/mp4", category: .video, source: "publication")) }
        await service.untilWaiting(at: .uploadPart)
        await model.scenePhaseChanged(.background)?.value
        let leaving = await service.uploaded.count
        await service.release(.uploadPart)
        let kept = await adding.value

        XCTAssertFalse(kept)
        let uploaded = await service.uploaded
        XCTAssertEqual(uploaded.count, leaving, "seules les parts déjà en route sont arrivées")
        XCTAssertLessThanOrEqual(leaving, KernelItemTransfer.sendWidth)
        let committed = await service.committed
        XCTAssertTrue(committed.isEmpty)
        XCTAssertNil(model.lastError)
    }

    // MARK: - Compteur (N9, L2)

    func test_categoryCode_showsTheVaultCounter() async throws {
        let model = KernelVaultModel(service: MockKernelService(status: try Self.status(failures: 4, before: 1)), opaque: MockKernelOpaque())
        await model.refresh()

        XCTAssertEqual(model.lockInfo.failures, 4)
        XCTAssertEqual(model.lockInfo.attemptsBeforeNextConsequence, 1)
    }

    // MARK: - Pause (N4)

    func test_phase_whenThePauseIsOver_isLockedAgain() throws {
        let status = try Self.status(failures: 3, before: 2, lockedUntil: "2026-12-07T10:00:00.000Z")
        let after = ISO8601DateFormatter().date(from: "2026-12-07T10:00:01Z")!

        guard case .locked = KernelVaultModel.phase(for: status, isOpen: false, now: after) else {
            return XCTFail("la pause finie rend le pavé")
        }
    }

    func test_phase_duringThePause_isPaused() throws {
        let status = try Self.status(failures: 3, before: 2, lockedUntil: "2026-12-07T10:00:00.000Z")
        let before = ISO8601DateFormatter().date(from: "2026-12-07T09:59:59Z")!

        guard case .pausedUntil = KernelVaultModel.phase(for: status, isOpen: false, now: before) else {
            return XCTFail("pendant la pause, le pavé reste fermé")
        }
    }

    /// #24575 — hors ligne, la fin de la pause rend le pavé : l'écran ne reste pas figé à zéro.
    func test_pauseElapsed_offline_givesThePadBack() async throws {
        let (model, service, end) = try await pausedModel()
        await service.failStatusReads()

        await model.pauseElapsed(now: end.addingTimeInterval(1))

        XCTAssertEqual(model.phase, .locked(model.lockInfo))
    }

    func test_pauseElapsed_theGatewayExtendedThePause_staysPaused() async throws {
        let (model, service, end) = try await pausedModel()
        await service.serveStatus(try Self.status(failures: 5, before: 2, lockedUntil: "2099-01-02T00:00:00.000Z"))

        await model.pauseElapsed(now: end.addingTimeInterval(1))

        XCTAssertEqual(model.phase, .pausedUntil(end.addingTimeInterval(24 * 3_600), failures: 5))
    }

    /// Réveillé trop tôt, l'écran garde sa pause.
    func test_pauseElapsed_beforeTheEnd_offline_staysPaused() async throws {
        let (model, service, end) = try await pausedModel()
        await service.failStatusReads()

        await model.pauseElapsed(now: end.addingTimeInterval(-1))

        XCTAssertEqual(model.phase, .pausedUntil(end, failures: 3))
    }

    private func pausedModel() async throws -> (KernelVaultModel, MockKernelService, Date) {
        let status = try Self.status(failures: 3, before: 2, lockedUntil: "2099-01-01T00:00:00.000Z")
        let service = MockKernelService(status: status)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        let end = try XCTUnwrap(status.lockedUntil)
        XCTAssertEqual(model.phase, .pausedUntil(end, failures: 3))
        return (model, service, end)
    }

    // MARK: - Fabrique

    private func unopenedModel() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try Self.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try Self.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private func openedModel(thumbnails: KernelThumbnailCache = KernelThumbnailCache(),
                             backgroundTasks: any BackgroundTaskScheduling = RecordingBackgroundTasks(),
                             categoryKey: SymmetricKey? = nil) async throws
        -> (KernelVaultModel, MockKernelService, MockKernelOpaque) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let mk = KernelCrypto.randomKey()
        let grant = try Self.grant(exportKey: exportKey, masterKey: mk, categoryKey: categoryKey)
        let service = MockKernelService(status: try Self.status(failures: 0, before: 3), grant: grant)
        let opaque = MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel())
        let model = KernelVaultModel(service: service, opaque: opaque, thumbnails: thumbnails, backgroundTasks: backgroundTasks)
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        return (model, service, opaque)
    }

    private static let decoder = MeeshyCoders.decoder(.api)

    static func status(failures: Int, before: Int, lockedUntil: String? = nil, nextFailureDestroys: Bool = false) throws -> KernelStatus {
        let until = lockedUntil.map { "\"lockedUntil\":\"\($0)\"," } ?? ""
        let json = """
        {"state":"ACTIVE","ready":true,\(until)"consecutiveFailures":\(failures),"attemptsBeforeNextConsequence":\(before),
         "nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":\(nextFailureDestroys),
         "categories":[{"category":"IMAGE","mode":"INHERITED","itemCount":2},{"category":"VIDEO","mode":"INHERITED","itemCount":0},
                       {"category":"DOCUMENT","mode":"INHERITED","itemCount":0},{"category":"AUDIO","mode":"INHERITED","itemCount":0}]}
        """
        return try decoder.decode(KernelStatus.self, from: Data(json.utf8))
    }

    static func grant(exportKey: Data, masterKey: SymmetricKey, categoryKey: SymmetricKey? = nil) throws -> KernelSessionGrant {
        let wrappedMk = try KernelCrypto.wrapMasterKey(masterKey, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        let categories = try KernelCategory.allCases.map { category in
            let wrapped = try KernelCrypto.wrapCategoryKey(categoryKey ?? KernelCrypto.randomKey(), with: masterKey, category: category.rawValue)
            return "{\"category\":\"\(category.rawValue)\",\"mode\":\"INHERITED\",\"wrappedKey\":\"\(wrapped)\"}"
        }
        let json = """
        {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"VAULT",
         "wrappedMasterKey":"\(wrappedMk)","categories":[\(categories.joined(separator: ","))]}
        """
        return try decoder.decode(KernelSessionGrant.self, from: Data(json.utf8))
    }

    /// Une ligne scellée comme le serveur la rend : manifeste et vignette chiffrés sous la clé de catégorie.
    /// `dek` est la clé de l'élément : la passer permet de sceller aussi ses parts (`KernelCrypto.sealParts`).
    static func sealedRow(id: String, categoryKey: SymmetricKey, category: KernelCategory = .image,
                          createdAt: String = "2026-12-07T10:00:00.000Z",
                          dek: SymmetricKey = KernelCrypto.randomKey(), plainSize: Int = 10) throws -> KernelItemRow {
        let thumbnail = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).pngData { _ in }
        let manifest = KernelManifest(name: "secret-\(id).jpg", mimeType: "image/jpeg", plainSize: plainSize, thumbnail: thumbnail)
        let wrappedDek = try KernelCrypto.wrapItemKey(dek, categoryKey: categoryKey, clientItemId: "c-\(id)")
        let sealed = try KernelCrypto.sealManifest(manifest, dek: dek)
        let json = """
        {"id":"\(id)","clientItemId":"c-\(id)","category":"\(category.rawValue)","cipherSize":64,"partCount":1,
         "encryptedManifest":"\(sealed)","wrappedDek":"\(wrappedDek)","createdAt":"\(createdAt)"}
        """
        return try decoder.decode(KernelItemRow.self, from: Data(json.utf8))
    }

    /// Un élément scellé en plusieurs parts, et ses parts telles que la passerelle les sert.
    static func sealedItem(id: String, plain: Data, categoryKey: SymmetricKey) throws -> (KernelItemRow, [Data]) {
        let dek = KernelCrypto.randomKey()
        let manifest = KernelManifest(name: "\(id).mov", mimeType: "video/quicktime", plainSize: plain.count)
        let wrappedDek = try KernelCrypto.wrapItemKey(dek, categoryKey: categoryKey, clientItemId: "c-\(id)")
        let parts = try KernelCrypto.sealParts(plain, dek: dek)
        let json = """
        {"id":"\(id)","clientItemId":"c-\(id)","category":"IMAGE","cipherSize":\(KernelCrypto.cipherSize(plainSize: plain.count)),
         "partCount":\(parts.count),"encryptedManifest":"\(try KernelCrypto.sealManifest(manifest, dek: dek))",
         "wrappedDek":"\(wrappedDek)","createdAt":"2026-12-07T10:00:00.000Z"}
        """
        return (try decoder.decode(KernelItemRow.self, from: Data(json.utf8)), parts)
    }

    static func entry(id: String) throws -> KernelEntry {
        let json = """
        {"id":"\(id)","clientItemId":"c-\(id)","category":"IMAGE","cipherSize":64,"partCount":1,
         "encryptedManifest":"x","wrappedDek":"y","createdAt":"2026-12-07T10:00:00.000Z"}
        """
        let row = try decoder.decode(KernelItemRow.self, from: Data(json.utf8))
        return KernelEntry(id: id, row: row, manifest: KernelManifest(name: "\(id).jpg", mimeType: "image/jpeg", plainSize: 10))
    }
}

// MARK: - Doublures

@MainActor
final class RecordingBackgroundTasks: BackgroundTaskScheduling {
    nonisolated deinit {}
    private(set) var begun: [String] = []
    private(set) var ended: [UIBackgroundTaskIdentifier] = []
    private(set) var expirationHandlers: [@Sendable () -> Void] = []

    func beginTask(name: String, expirationHandler: (@Sendable () -> Void)?) -> UIBackgroundTaskIdentifier {
        begun.append(name)
        if let expirationHandler { expirationHandlers.append(expirationHandler) }
        return UIBackgroundTaskIdentifier(rawValue: begun.count)
    }

    func endTask(_ identifier: UIBackgroundTaskIdentifier) { ended.append(identifier) }
}

@MainActor
private final class AccountBox {
    nonisolated deinit {}
    var id: String? = "compte-a"
}

/// La progression d'une copie pour envoi, dans l'ordre où elle est dite.
@MainActor
final class ProgressRecord {
    var values: [Double] = []
}

/// Ce que l'accueil du Kernel remet à l'hôte, dans l'ordre.
@MainActor
final class PickRecord {
    var events: [KernelPickEvent] = []
}

actor MockKernelOpaque: KernelOpaqueClient {
    private let exportKey: String
    private(set) var registrations: [String] = []

    init(exportKey: String = Data(repeating: 1, count: 64).base64URLEncodedKernel()) {
        self.exportKey = exportKey
    }

    func startRegistration(code: String) async throws -> (state: String, request: String) {
        registrations.append(code)
        return ("reg-state", "reg-request")
    }

    func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String) {
        ("record", exportKey)
    }

    func startLogin(code: String) async throws -> (state: String, request: String) {
        ("login-state", "login-request")
    }

    func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)? {
        ("finish", exportKey)
    }
}

actor MockKernelService: KernelServiceProviding {
    private var currentStatus: KernelStatus
    private let grant: KernelSessionGrant?
    private(set) var lockedSessions: [String] = []
    private(set) var codeTargets: [String] = []
    private(set) var deleted: [String] = []

    init(status: KernelStatus, grant: KernelSessionGrant? = nil) {
        self.currentStatus = status
        self.grant = grant
    }

    func status() async throws -> KernelStatus {
        await pass(.status)
        if let statusFailure { throw statusFailure }
        return currentStatus
    }
    /// La relecture de l'état échoue, faute de réseau si rien d'autre n'est dit, tant que cette erreur tient.
    private var statusFailure: (any Error)?
    func failStatusReads(_ failing: Bool = true, with error: any Error = URLError(.notConnectedToInternet)) { statusFailure = failing ? error : nil }
    func serveStatus(_ status: KernelStatus) { currentStatus = status }
    /// Le prochain `unlockFinish` refuse le code avec cet état d'échec.
    private var unlockRejection: KernelServiceError?
    /// Les essais menés jusqu'au bout, avec leur session.
    private(set) var finishes: [(session: String?, isCancelled: Bool)] = []
    func rejectNextUnlock(with failure: KernelUnlockFailure) { unlockRejection = .wrongCode(failure) }
    func refuseNextUnlock(with error: KernelServiceError) { unlockRejection = error }
    /// Une époque par début de création ; `nil` : une passerelle qui ne la dit pas encore.
    private var setupEpochs: [Int?] = []
    private(set) var finishedEpochs: [Int?] = []
    func serveSetupEpochs(_ epochs: [Int?]) { setupEpochs = epochs }
    func setupStart(registrationRequest: String) async throws -> KernelSetupStarted {
        KernelSetupStarted(registrationResponse: "reg-response", epoch: setupEpochs.isEmpty ? nil : setupEpochs.removeFirst())
    }
    /// Les origines jointes aux requêtes qui font diffuser `kernel:state`.
    private(set) var origins: [String?] = []
    private var setupFinishError: Error?
    private var failingCodeTargets: Set<String> = []
    private var categoryGrant: KernelSessionGrant?

    func failSetupFinish(with error: Error?) { setupFinishError = error }
    func failCodeFinish(for target: String) { failingCodeTargets.insert(target) }
    /// La session dont se servait l'écriture a été révoquée entre-temps.
    private var codeFinishError: KernelServiceError?
    func refuseCodeFinish(with error: KernelServiceError?) { codeFinishError = error }
    /// La réponse d'une ouverture de CATÉGORIE (avec session) : sa clé enveloppée sous son propre code.
    func serveCategoryGrant(_ grant: KernelSessionGrant) { categoryGrant = grant }

    /// `true` : la clé arrive altérée à la passerelle ; `knowsTrials` faux : une passerelle d'avant #26067.
    private var altersWrappedKeys = false
    private var knowsTrials = true
    private(set) var proofs: [KernelCodeProof?] = []
    func alterWrappedKeys() { altersWrappedKeys = true }
    func forgetTrials() { knowsTrials = false }

    /// `true` : seule une clé de dossier arrive altérée à la création (#26438).
    private var altersOneFolder = false
    func alterOneFolder() { altersOneFolder = true }

    private func trial(of wrapped: String, categories: [KernelService.WrappedCategory]? = nil) -> KernelCodeTrial? {
        guard knowsTrials else { return nil }
        let received = categories?.map { row in
            altersOneFolder && row.category == .document ? KernelService.WrappedCategory(category: row.category, wrappedKey: String(row.wrappedKey.reversed())) : row
        }
        return KernelCodeTrial(wrappedKey: altersWrappedKeys ? String(wrapped.reversed()) : wrapped, loginResponse: "resp", trialToken: "trial", categories: received)
    }
    func setupTrial(_ proposal: KernelSetupProposal, startLoginRequest: String) async throws -> KernelCodeTrial? {
        trial(of: proposal.wrappedMasterKey, categories: proposal.categories)
    }
    func codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String,
                   startLoginRequest: String, session: String) async throws -> KernelCodeTrial? {
        trial(of: wrappedKey)
    }

    func setupFinish(_ proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?) async throws -> KernelSessionGrant {
        origins.append(origin)
        proofs.append(proof)
        finishedEpochs.append(proposal.epoch)
        codeKinds.append(proposal.codeKind)
        await pass(.setupFinish)
        if let setupFinishError { throw setupFinishError }
        guard let grant else { throw KernelServiceError.server(status: 500) }
        return grant
    }
    func unlockStart(target: String, startLoginRequest: String, session: String?) async throws -> KernelService.UnlockStarted {
        await pass(.unlockStart)
        return try MeeshyCoders.decoder(.api).decode(KernelService.UnlockStarted.self, from: Data("""
        {"loginId":"login-1","loginResponse":"resp","expiresAt":"2099-01-01T00:00:00.000Z"}
        """.utf8))
    }
    func unlockFinish(loginId: String, finishLoginRequest: String, session: String?) async throws -> KernelSessionGrant {
        finishes.append((session, Task.isCancelled))
        await pass(.unlockFinish)
        if let rejection = unlockRejection {
            unlockRejection = nil; throw rejection
        }
        if session != nil, let categoryGrant { return categoryGrant }
        guard let grant else { throw KernelServiceError.server(status: 500) }
        return grant
    }

    /// Une étape retenue attend `release(_:)` : la requête est partie, la réponse n'est pas encore là.
    enum Step: Hashable { case status, unlockStart, unlockFinish, setupFinish, items, downloadPart, uploadPart, delete, lock, codeFinish }

    private var held: Set<Step> = []
    /// Plusieurs requêtes peuvent attendre à la même étape (les récents interrogent les dossiers en parallèle).
    private var gates: [Step: [CheckedContinuation<Void, Never>]] = [:]
    private var waiters: [Step: [CheckedContinuation<Void, Never>]] = [:]

    func hold(_ step: Step) { held.insert(step) }

    func untilWaiting(at step: Step) async {
        guard gates[step, default: []].isEmpty else { return }
        await withCheckedContinuation { waiters[step, default: []].append($0) }
    }

    /// Combien de requêtes attendent EN MÊME TEMPS à cette étape.
    func waiting(at step: Step) -> Int { gates[step, default: []].count }

    func release(_ step: Step) {
        held.remove(step)
        gates.removeValue(forKey: step)?.forEach { $0.resume() }
    }

    /// Une seule requête repart, dans l'ordre d'arrivée ; les autres attendent encore.
    func releaseOne(_ step: Step) {
        guard !gates[step, default: []].isEmpty else { return }
        gates[step]?.removeFirst().resume()
    }

    private func pass(_ step: Step) async {
        guard held.contains(step) else { return }
        await withCheckedContinuation { continuation in
            gates[step, default: []].append(continuation)
            waiters.removeValue(forKey: step)?.forEach { $0.resume() }
        }
    }

    func holdUnlockFinish() { hold(.unlockFinish) }
    func untilUnlockFinishWaits() async { await untilWaiting(at: .unlockFinish) }
    func releaseUnlockFinish() { release(.unlockFinish) }

    /// Les lignes que `items` rend, et le contenu que `downloadPart` sert.
    private var rows: [KernelItemRow] = []
    private var partBytes = Data()
    /// Les parts d'un élément en plusieurs morceaux, par rang ; vide ⇒ `partBytes` pour chaque rang.
    private var partsByIndex: [Data] = []

    func serve(rows: [KernelItemRow], part: Data = Data()) {
        self.rows = rows
        self.partBytes = part
        self.partsByIndex = []
    }

    func serve(rows: [KernelItemRow], parts: [Data]) {
        self.rows = rows
        self.partsByIndex = parts
    }
    func unlockAbort(loginId: String) async -> KernelServiceError { .server(status: 200) }
    /// Une révocation retenue répond à l'annulation, comme une requête `URLSession` en vol.
    func lock(session: String) async {
        lockedSessions.append(session)
        await withTaskCancellationHandler {
            await pass(.lock)
        } onCancel: {
            Task { await self.release(.lock) }
        }
    }
    func codeStart(target: String, registrationRequest: String, session: String) async throws -> String {
        codeTargets.append(target)
        return "reg-response"
    }
    /// Les formes de code reçues à la création et aux changements, dans l'ordre (#22929).
    private(set) var codeKinds: [KernelCodeKind?] = []
    func codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?,
                    proof: KernelCodeProof?, codeKind: KernelCodeKind?) async throws -> KernelStatus {
        codeKinds.append(codeKind)
        origins.append(origin)
        proofs.append(proof)
        await pass(.codeFinish)
        if let codeFinishError { throw codeFinishError }
        if failingCodeTargets.contains(target) { throw KernelServiceError.server(status: 500) }
        return currentStatus
    }
    /// Ce que `createItem` et `uploadPart` ont reçu, dans l'ordre.
    private(set) var created: [(clientItemId: String, wrappedDek: String, cipherSize: Int, partCount: Int)] = []
    private(set) var uploaded: [(index: Int, bytes: Data)] = []

    func createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String,
                    cipherSize: Int, partCount: Int, session: String) async throws -> KernelService.CreatedItem {
        created.append((clientItemId, wrappedDek, cipherSize, partCount))
        let id = itemIds[clientItemId] ?? "item-\(itemIds.count + 1)"
        itemIds[clientItemId] = id
        return KernelService.CreatedItem(id: id, isCommitted: committed.contains(id))
    }
    /// Comme la passerelle : un `clientItemId` déjà vu rend SON élément.
    private var itemIds: [String: String] = [:]
    private(set) var committed: [String] = []
    /// La validation passe côté serveur, mais sa réponse se perd une fois.
    private var losesNextCommitResponse = false
    func loseNextCommitResponse() { losesNextCommitResponse = true }
    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws {
        uploaded.append((index, bytes))
        await pass(.uploadPart)
    }
    func commitItem(itemId: String, session: String) async throws {
        committed.append(itemId)
        guard !losesNextCommitResponse else {
            losesNextCommitResponse = false
            throw URLError(.timedOut)
        }
    }
    /// Chaque page demandée, et une passerelle qui annonce toujours une page suivante.
    private(set) var itemRequests: [(category: KernelCategory, cursor: String?)] = []
    private var endlessPages = false
    func serveEndlessPages() { endlessPages = true }

    private var failingItems: [KernelCategory: Error] = [:]
    /// La page d'un dossier échoue : réseau coupé, requête annulée.
    func failItems(of category: KernelCategory, with error: Error) { failingItems[category] = error }

    func items(category: KernelCategory, cursor: String?, session: String) async throws -> KernelService.ItemPage {
        itemRequests.append((category, cursor))
        await pass(.items)
        if let error: Error = failingItems[category] ?? (Task.isCancelled ? URLError(.cancelled) : nil) { throw error }
        return KernelService.ItemPage(items: rows.filter { $0.category == category }, nextCursor: endlessPages ? "more" : nil)
    }
    func downloadPart(itemId: String, index: Int, session: String) async throws -> Data {
        await pass(.downloadPart)
        return partsByIndex.indices.contains(index) ? partsByIndex[index] : partBytes
    }
    func deleteItem(itemId: String, session: String) async throws {
        await pass(.delete)
        deleted.append(itemId)
    }
    func attempts(session: String) async throws -> [KernelAttemptRow] { [] }

    private(set) var erasePasswords: [String] = []
    private var eraseRefusal: KernelServiceError?
    /// La passerelle refuse les effacements suivants.
    func refuseErase(with error: KernelServiceError?) { eraseRefusal = error }

    func destroy(accountPassword: String) async throws {
        erasePasswords.append(accountPassword)
        if let eraseRefusal { throw eraseRefusal }
    }
}
