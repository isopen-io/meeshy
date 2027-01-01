import Foundation
@testable import MeeshySDK

/// Une passerelle qui ne connaît que les routes de l'ajout sans code, avec la loi de la vraie : un sceau reconnu rend un
/// nouveau jeton et garde les parts, un élément gardé ne se rejoue pas.
actor FakeDepositRoute: KernelDepositSending {
    struct Row {
        let id: String
        let request: KernelDepositRequest
        var state = "PENDING"
        var token = ""
        var parts: [Int: Data] = [:]
    }

    enum Call: Equatable { case start, part(Int), commit, abandon }

    private(set) var rows: [Row] = []
    private(set) var calls: [Call] = []
    /// Les appels, les parts d'un même envoi rangées par numéro : elles partent ensemble, leur ordre d'arrivée n'est pas promis.
    var callsWithPartsInOrder: [Call] {
        calls.reduce(into: []) { ordered, call in
            guard case .part(let number) = call else { return ordered.append(call) }
            let place = ordered.lastIndex { if case .part(let other) = $0 { other <= number } else { true } }
            ordered.insert(call, at: place.map { $0 + 1 } ?? 0)
        }
    }
    private var failures: [(after: Call, error: any Error, isDone: Bool, times: Int)] = []
    private var tokens = 0
    private var onStart: @Sendable () async -> Void = {}

    /// `error` à cet appel, `times` fois. `isDone` : la passerelle a fait le travail, seule sa réponse se perd.
    func fail(_ call: Call, with error: any Error, isDone: Bool = false, times: Int = 1) { failures.append((call, error, isDone, times)) }
    func whenStarting(_ hook: @escaping @Sendable () async -> Void) { onStart = hook }

    var requests: [KernelDepositRequest] { rows.map(\.request) }
    var kept: [Row] { rows.filter { $0.state == "DEPOSITED" } }

    private func through<T>(_ call: Call, _ work: () throws -> T) throws -> T {
        calls.append(call)
        guard let index = failures.firstIndex(where: { $0.after == call && $0.times > 0 }) else { return try work() }
        failures[index].times -= 1
        if failures[index].isDone { _ = try work() }
        throw failures[index].error
    }

    func startDeposit(_ request: KernelDepositRequest) async throws -> KernelDepositTicket {
        await onStart()
        return try through(.start) {
            tokens += 1
            let token = "jeton-\(tokens)"
            guard let index = rows.firstIndex(where: { $0.request.clientItemId == request.clientItemId }) else {
                rows.append(Row(id: "d\(rows.count)", request: request, token: token))
                return KernelDepositTicket(id: rows[rows.count - 1].id, state: "PENDING", depositToken: token)
            }
            guard rows[index].state == "PENDING" else { return KernelDepositTicket(id: rows[index].id, state: rows[index].state, depositToken: nil) }
            guard rows[index].request.depositSeal == request.depositSeal else { throw KernelServiceError.server(status: 409) }
            rows[index].token = token
            return KernelDepositTicket(id: rows[index].id, state: "PENDING", depositToken: token)
        }
    }

    func uploadDepositPart(id: String, index: Int, bytes: Data, token: String) throws {
        try through(.part(index)) { rows[try live(id, token)].parts[index] = bytes }
    }

    func commitDeposit(id: String, token: String) throws {
        try through(.commit) { rows[try live(id, token)].state = "DEPOSITED" }
    }

    func abandonDeposit(id: String, token: String) throws {
        try through(.abandon) { _ = rows.remove(at: try live(id, token)) }
    }

    private func live(_ id: String, _ token: String) throws -> Int {
        guard let index = rows.firstIndex(where: { $0.id == id && $0.state == "PENDING" && $0.token == token }) else {
            throw KernelServiceError.depositTokenInvalid
        }
        return index
    }
}
