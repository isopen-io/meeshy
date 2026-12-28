import Foundation

/// Les routes de l'ajout sans code qu'une OUVERTURE appelle (#25158) : la clé d'un dossier, le réglage, la conversion.
extension KernelService: KernelDepositServiceProviding {
    /// Le plus d'éléments par appel de conversion, de relevé ou de retrait.
    public static let depositBatch = 100

    struct DepositSettingBody: Encodable {
        let requiresCode: Bool
        let settingSeal: String
        let version: Int
        let origin: String?
    }

    struct DepositConvertBody: Encodable {
        let items: [KernelConvertedDeposit]
        let unreadable: [String]
    }

    public func writeDepositKey(folder: String, publicKey: String, sealedPrivateKey: String, session: String) async throws -> KernelDepositPair {
        let data = try await send(MeEndpoint.kernelDepositKeys, method: "POST",
                                  json: ["folder": folder, "publicKey": publicKey, "sealedPrivateKey": sealedPrivateKey], session: session)
        return try decode(KernelDepositPair.self, data)
    }

    public func writeDepositSetting(requiresCode: Bool, settingSeal: String, version: Int, session: String,
                                    origin: String?) async throws -> KernelDepositSettingReply {
        let body = DepositSettingBody(requiresCode: requiresCode, settingSeal: settingSeal, version: version, origin: origin)
        return try decode(KernelDepositSettingReply.self, try await send(MeEndpoint.kernelDepositSetting, method: "PUT", json: body, session: session))
    }

    public func unconvertedDeposits(after id: String?, session: String) async throws -> [KernelUnconvertedDeposit] {
        var query = [URLQueryItem(name: "limit", value: String(Self.depositBatch))]
        if let id { query.append(URLQueryItem(name: "after", value: id)) }
        return try decode([KernelUnconvertedDeposit].self,
                          try await send(MeEndpoint.kernelDepositsUnconverted, method: "GET", query: query, session: session))
    }

    public func convertDeposits(_ items: [KernelConvertedDeposit], unreadable: [String], session: String) async throws {
        _ = try await send(MeEndpoint.kernelDepositsConvert, method: "POST", json: DepositConvertBody(items: items, unreadable: unreadable), session: session)
    }

    public func discardDeposits(_ ids: [String], session: String) async throws {
        _ = try await send(MeEndpoint.kernelDepositsDiscard, method: "POST", json: ["ids": ids], session: session)
    }
}
