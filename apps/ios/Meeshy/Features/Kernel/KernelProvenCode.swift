import CryptoKit
import Foundation
import MeeshySDK

/// **Un changement de code que la passerelle a déjà prouvé**, prêt à remplacer l'ancien.
struct KernelProvenCode {
    let target: String
    let mode: KernelCategoryMode
    /// L'enregistrement OPAQUE ; `nil` : le dossier revient au code du Kernel.
    let record: String?
    let wrappedKey: String
    let proof: KernelCodeProof?
    let kind: KernelCodeKind?

    /// Le nouveau code ouvre une fois AVANT d'être posé (#26067) : s'il n'ouvre pas, l'ancien reste.
    static func own(_ code: String, kind: KernelCodeKind?, door: KernelCodeDoor, session: String, service: any KernelServiceProviding,
                    opaque: KernelOpaqueClient) async throws -> KernelProvenCode? {
        let reg = try await opaque.startRegistration(code: code)
        let response = try await service.codeStart(target: door.target, registrationRequest: reg.request, session: session)
        let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: response)
        guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return nil }
        let wrapped = try door.wrap(exportKey: exportKey)
        let login = try await opaque.startLogin(code: code)
        let trial = try await service.codeTrial(target: door.target, mode: door.mode, registrationRecord: fin.record, wrappedKey: wrapped,
                                                startLoginRequest: login.request, session: session)
        let proof = try await trial?.prove(door, code: code, state: login.state, with: opaque)
        return KernelProvenCode(target: door.target, mode: door.mode, record: fin.record, wrappedKey: wrapped, proof: proof, kind: kind)
    }

    /// Le dossier rend son code : la clé reçue par la passerelle se rouvre AVANT de remplacer l'ancienne (#26438).
    static func inherited(folder: String, key: SymmetricKey, masterKey: SymmetricKey, session: String,
                          service: any KernelServiceProviding) async throws -> KernelProvenCode? {
        let wrapped = try KernelCrypto.wrapCategoryKey(key, with: masterKey, category: folder)
        let trial = try await service.codeTrial(target: folder, mode: .inherited, registrationRecord: "", wrappedKey: wrapped,
                                                startLoginRequest: "", session: session)
        let proof = try trial?.proveReturned(folder: folder, key: key, masterKey: masterKey)
        return KernelProvenCode(target: folder, mode: .inherited, record: nil, wrappedKey: wrapped, proof: proof, kind: nil)
    }

    func post(session: String, origin: String, service: any KernelServiceProviding) async throws {
        _ = try await service.codeFinish(target: target, mode: mode, registrationRecord: record, wrappedKey: wrappedKey,
                                         session: session, origin: origin, proof: proof, codeKind: kind)
    }
}

/// Un coffre neuf : ses clés tirées ici, et sa création déjà prouvée par la passerelle.
struct KernelProvenVault {
    let masterKey: SymmetricKey
    let keys: [KernelCategory: SymmetricKey]
    let proposal: KernelSetupProposal
    let proof: KernelCodeProof?

    static func create(_ code: String, kind: KernelCodeKind?, service: any KernelServiceProviding, opaque: KernelOpaqueClient) async throws -> KernelProvenVault? {
        let reg = try await opaque.startRegistration(code: code)
        let started = try await service.setupStart(registrationRequest: reg.request)
        let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: started.registrationResponse)
        guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return nil }
        let mk = KernelCrypto.randomKey()
        let door = KernelCodeDoor.vault(masterKey: mk)
        let keys = Dictionary(uniqueKeysWithValues: KernelCategory.allCases.map { ($0, KernelCrypto.randomKey()) })
        // Dans l'ordre des dossiers, pas celui d'un dictionnaire.
        let wrapped = try KernelCategory.allCases.compactMap { category in
            try keys[category].map { KernelService.WrappedCategory(category: category, wrappedKey: try KernelCrypto.wrapCategoryKey($0, with: mk, category: category.rawValue)) }
        }
        let proposal = KernelSetupProposal(registrationRecord: fin.record, wrappedMasterKey: try door.wrap(exportKey: exportKey),
                                           categories: wrapped, epoch: started.epoch, codeKind: kind)
        let login = try await opaque.startLogin(code: code)
        let trial = try await service.setupTrial(proposal, startLoginRequest: login.request)
        let proof = try await trial?.prove(door, code: code, state: login.state, with: opaque)
        try trial?.proveFolders(keys, masterKey: mk)
        return KernelProvenVault(masterKey: mk, keys: keys, proposal: proposal, proof: proof)
    }
}
