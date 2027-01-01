import MeeshyE2EE
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26945 — l'app réinstallée, le Kernel revient sur l'iPhone, scellé, sans qu'on ouvre rien.
@MainActor
final class KernelGatheringTests: XCTestCase {
    private func parts() -> KernelSealedParts {
        let root = URL.temporaryDirectory.appending(path: "kernel-gather-\(UUID().uuidString)", directoryHint: .isDirectory)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        return KernelSealedParts(root: root, room: { _ in .max })
    }

    private func reads(_ gateway: KernelGatewayDouble) -> Int { gateway.tape.filter { $0.hasPrefix("GET ") && $0.contains("/parts/") }.count }

    /// Un Kernel déjà rempli, ouvert sur un iPhone qui n'en a rien.
    /// Un compte de données neuf, à ce seul témoin.
    private func meter() throws -> KernelGathering.Meter {
        let name = "kernel.gathering.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { UserDefaults().removePersistentDomain(forName: name) }
        return KernelGathering.Meter(defaults: defaults)
    }

    /// Relancer l'app ne rend pas la part de données mobiles déjà prise.
    func test_theMeteredShare_outlivesTheApp() throws {
        let name = "kernel.gathering.\(UUID().uuidString)", defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        KernelGathering.Meter(defaults: defaults).spend(80)
        let relaunched = KernelGathering.Meter(defaults: defaults)
        XCTAssertFalse(relaunched.allows(30, within: 100))
        XCTAssertTrue(relaunched.allows(20, within: 100))
        XCTAssertTrue(relaunched.allows(30, within: nil))
    }

    private func freshPhone(holding names: [String], limit: Int? = nil) async throws -> (KernelPhone, KernelVaultModel, KernelGathering) {
        let gateway = KernelGatewayDouble()
        let writer = try await KernelPhone(gateway).openKernel()
        for name in names { _ = await writer.add(.photo(name)) }
        let phone = KernelPhone(gateway, parts: parts())
        let model = try await phone.openKernel()
        let gathering = KernelGathering(pace: .zero, meter: try meter(), meteredLimit: { limit })
        model.gathering = gathering
        await model.loadEntries(.image)
        gateway.forgetTape()
        return (phone, model, gathering)
    }

    func test_everythingComesBack_andOpensWithoutTheNetwork() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a", "b", "c"])
        gathering.start(with: model)
        await gathering.pass?.value
        XCTAssertEqual(reads(phone.gateway), 3)
        phone.gateway.forgetTape()
        for entry in model.entries[.image] ?? [] { _ = try await model.content(of: entry) }
        XCTAssertEqual(reads(phone.gateway), 0)
    }

    func test_whatIsHere_isNotFetchedAgain() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a", "b"])
        gathering.start(with: model)
        await gathering.pass?.value
        phone.gateway.forgetTape()
        gathering.start(with: model)
        await gathering.pass?.value
        XCTAssertEqual(reads(phone.gateway), 0)
    }

    func test_leavingTheKernel_stopsIt() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a", "b"])
        gathering.start(with: model)
        let pass = gathering.pass
        await model.leave().value
        await pass?.value
        XCTAssertNil(gathering.pass)
        XCTAssertEqual(reads(phone.gateway), 0)
    }

    /// Des données mobiles : au-delà de sa part, rien ne se télécharge sans qu'on le demande.
    func test_onAMeteredNetwork_itStaysWithinItsLimit() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a", "b"], limit: 1)
        gathering.start(with: model)
        await gathering.pass?.value
        XCTAssertEqual(reads(phone.gateway), 0)
    }

    /// Fermer puis rouvrir ne rend pas la part de données mobiles déjà prise.
    func test_reopening_doesNotGiveTheMeteredShareBack() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a", "b"], limit: 100)
        gathering.start(with: model)
        await gathering.pass?.value
        gathering.stop()
        gathering.start(with: model)
        await gathering.pass?.value
        XCTAssertEqual(reads(phone.gateway), 1)
    }

    /// Un dossier refermé pendant qu'une de ses parts arrive : elle ne s'ouvre plus et n'entre pas.
    func test_aFolderClosedMeanwhile_isNotFetchedFurther() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a", "b"])
        phone.gateway.during("GET /me/kernel/items/:id/parts/:n") {
            DispatchQueue.main.sync { MainActor.assumeIsolated { model.closeCategories([.image]) } }
        }
        gathering.start(with: model)
        await gathering.pass?.value
        XCTAssertEqual(reads(phone.gateway), 1)
    }

    func test_someoneReading_goesFirst() async throws {
        let (phone, model, gathering) = try await freshPhone(holding: ["a"])
        await gathering.yielding {
            gathering.start(with: model)
            try? await Task.sleep(for: .milliseconds(100))
            XCTAssertEqual(reads(phone.gateway), 0)
        }
        await gathering.pass?.value
        XCTAssertEqual(reads(phone.gateway), 1)
    }
}
