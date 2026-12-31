import CryptoKit
import Foundation
import MeeshySDK

/// **Un changement de code que la passerelle a déjà prouvé**, prêt à remplacer l'ancien.
struct KernelProvenCode {
    let change: KernelCodeChange
    let proof: KernelCodeProof?
    let kind: KernelCodeKind?

    /// Le nouveau code ouvre une fois AVANT d'être posé (#26067) : s'il n'ouvre pas, l'ancien reste. `epoch` : celle du coffre, à
    /// laquelle s'attache la copie qui permettra au code du Kernel de remplacer celui-ci (#26902).
    static func own(_ code: String, kind: KernelCodeKind?, door: KernelCodeDoor, epoch: Int?, session: String, service: any KernelServiceProviding,
                    opaque: KernelOpaqueClient) async throws -> KernelProvenCode? {
        let reg = try await opaque.startRegistration(code: code)
        let response = try await service.codeStart(target: door.target, registrationRequest: reg.request, session: session)
        let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: response)
        guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return nil }
        let wrapped = try door.wrap(exportKey: exportKey)
        let login = try await opaque.startLogin(code: code)
        let change = KernelCodeChange(target: door.target, mode: door.mode, registrationRecord: fin.record, wrappedKey: wrapped,
                                      recoveryKey: try door.recoveryKey(epoch: epoch))
        let trial = try await service.codeTrial(change, startLoginRequest: login.request, session: session)
        let proof = try await trial?.prove(door, code: code, state: login.state, with: opaque)
        return KernelProvenCode(change: change, proof: proof, kind: kind)
    }

    /// Le dossier rend son code : la clé reçue par la passerelle se rouvre AVANT de remplacer l'ancienne (#26438).
    static func inherited(folder: String, key: SymmetricKey, masterKey: SymmetricKey, session: String,
                          service: any KernelServiceProviding) async throws -> KernelProvenCode? {
        let wrapped = try KernelCrypto.wrapCategoryKey(key, with: masterKey, category: folder)
        let change = KernelCodeChange(target: folder, mode: .inherited, registrationRecord: nil, wrappedKey: wrapped)
        let trial = try await service.codeTrial(change, startLoginRequest: "", session: session)
        let proof = try trial?.proveReturned(folder: folder, key: key, masterKey: masterKey)
        return KernelProvenCode(change: change, proof: proof, kind: nil)
    }

    func post(session: String, origin: String, service: any KernelServiceProviding) async throws {
        _ = try await service.codeFinish(change, session: session, origin: origin, proof: proof, codeKind: kind)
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
