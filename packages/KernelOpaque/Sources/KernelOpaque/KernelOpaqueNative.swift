import Foundation

/// La façade Swift du client OPAQUE natif de My Kernel. Les fonctions UniFFI
/// (`kernel_opaque_ffi.swift`, générées) font l'Argon2id (64 Mio) : on les
/// appelle hors du fil principal.
///
/// L'app la branche sur `KernelOpaqueClient` (MeeshySDK) par une extension
/// d'une ligne, une fois la release du XCFramework publiée (voir Package.swift).
public struct KernelOpaqueNative: Sendable {
    public init() {}

    public func startRegistration(code: String) async throws -> (state: String, request: String) {
        try await Task.detached(priority: .userInitiated) {
            let r = try KernelOpaque.startRegistration(password: code)
            return (r.clientRegistrationState, r.registrationRequest)
        }.value
    }

    public func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String) {
        try await Task.detached(priority: .userInitiated) {
            let r = try KernelOpaque.finishRegistration(password: code, clientRegistrationState: state, registrationResponse: response)
            return (r.registrationRecord, r.exportKey)
        }.value
    }

    public func startLogin(code: String) async throws -> (state: String, request: String) {
        try await Task.detached(priority: .userInitiated) {
            let r = try KernelOpaque.startLogin(password: code)
            return (r.clientLoginState, r.startLoginRequest)
        }.value
    }

    /// `nil` quand le code est faux.
    public func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)? {
        try await Task.detached(priority: .userInitiated) {
            guard let r = try KernelOpaque.finishLogin(password: code, clientLoginState: state, loginResponse: response) else { return nil }
            return (r.finishLoginRequest, r.exportKey)
        }.value
    }
}
