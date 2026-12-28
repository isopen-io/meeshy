import Foundation
import MeeshyCore

/// UNE LECTURE PARTAGÉE (#26653) — des appelants simultanés attendent la même requête, et son résultat sert encore
/// `freshness` secondes à ceux qui arrivent juste après.
///
/// - Une lecture ratée ne se garde pas : l'appelant suivant en relance une.
/// - `forget()` jette le résultat gardé ET détache la lecture en vol : qui vient d'apprendre un changement ne reçoit
///   jamais une réponse partie avant lui.
/// - `scope` (le jeton du compte, par exemple) sépare les lectures : rien de ce qu'un compte a lu ne sert à un autre.
public final class SharedRead<Value: Sendable>: Sendable {

    private struct State {
        var generation: UInt64 = 0
        var forgets: UInt64 = 0
        var scope = ""
        var inFlight: Task<Value, Error>?
        var kept: Kept?
    }

    private struct Kept {
        let value: Value
        let at: Date
    }

    private enum Claim {
        case kept(Value)
        case reading(Task<Value, Error>)
    }

    private let state = Locked<State>(uncheckedState: State())
    private let freshness: TimeInterval
    private let now: @Sendable () -> Date

    public init(freshness: TimeInterval, now: @escaping @Sendable () -> Date = { Date() }) {
        self.freshness = freshness
        self.now = now
    }

    public func value(scope: String = "", fetch: @escaping @Sendable () async throws -> Value) async throws -> Value {
        switch claim(scope: scope, fetch: fetch) {
        case .kept(let value): return value
        case .reading(let task): return try await task.value
        }
    }

    /// Comme `value`, et une réponse partie avant un `forget()` ne se rend pas : la lecture repart, une fois. Un autre
    /// compte arrivé entre-temps n'est pas servi à celui qui attendait.
    public func current(scope: String = "", fetch: @escaping @Sendable () async throws -> Value) async throws -> Value {
        let before = state.mutateUnchecked { $0.forgets }
        let served = try await value(scope: scope, fetch: fetch)
        let isOutdated = state.mutateUnchecked { $0.scope == scope && $0.forgets != before }
        return isOutdated ? try await value(scope: scope, fetch: fetch) : served
    }

    public func forget() {
        state.mutateUnchecked { state in
            state.generation &+= 1
            state.forgets &+= 1
            state.inFlight = nil
            state.kept = nil
        }
    }

    private func claim(scope: String, fetch: @escaping @Sendable () async throws -> Value) -> Claim {
        let instant = now()
        return state.mutateUnchecked { state in
            if state.scope != scope {
                state.scope = scope
                state.generation &+= 1
                state.inFlight = nil
                state.kept = nil
            }
            if let inFlight = state.inFlight { return .reading(inFlight) }
            if let kept = state.kept, instant.timeIntervalSince(kept.at) < freshness, instant >= kept.at {
                return .kept(kept.value)
            }
            let generation = state.generation
            let task = Task<Value, Error> { [self] in
                do {
                    let value = try await fetch()
                    settle(value, generation: generation)
                    return value
                } catch {
                    settle(nil, generation: generation)
                    throw error
                }
            }
            state.inFlight = task
            return .reading(task)
        }
    }

    private func settle(_ value: Value?, generation: UInt64) {
        let instant = now()
        state.mutateUnchecked { state in
            guard state.generation == generation else { return }
            state.inFlight = nil
            state.kept = value.map { Kept(value: $0, at: instant) }
        }
    }
}
