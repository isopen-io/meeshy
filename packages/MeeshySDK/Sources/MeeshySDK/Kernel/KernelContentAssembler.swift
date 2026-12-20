import Foundation

/// Le contenu en clair d'un élément, reconstitué part après part dans un tampon de sa
/// taille EXACTE (#25159) : les parts arrivent dans n'importe quel ordre, chacune ouverte
/// seule (`KernelCrypto.openPart`), et rien ne tient la concaténation des parts scellées.
/// La taille vient du manifeste, scellé sous la même DEK : une part qui ne la remplit pas
/// exactement est refusée.
public struct KernelContentAssembler: Sendable {
    public let plainSize: Int
    public let partCount: Int
    private var buffer: Data
    private var placed: [Bool]

    public init(plainSize: Int) throws {
        guard plainSize >= 0, plainSize <= KernelCrypto.maxPlainSize else { throw KernelCrypto.Failure.malformed }
        self.plainSize = plainSize
        self.partCount = KernelCrypto.partCount(plainSize: plainSize)
        self.buffer = Data(count: plainSize)
        self.placed = Array(repeating: false, count: partCount)
    }

    public var isComplete: Bool { !placed.contains(false) }

    /// Le nombre d'octets en clair que la part `part` doit apporter.
    public func expectedSize(ofPart part: Int) -> Int {
        let partPlain = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        return max(0, min(partPlain, plainSize - part * partPlain))
    }

    public mutating func place(_ plain: Data, part: Int) throws {
        guard part >= 0, part < partCount, plain.count == expectedSize(ofPart: part) else {
            throw KernelCrypto.Failure.malformed
        }
        let offset = part * KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        buffer.withUnsafeMutableBytes { destination in
            plain.withUnsafeBytes { source in
                guard let target = destination.baseAddress, let origin = source.baseAddress else { return }
                (target + offset).copyMemory(from: origin, byteCount: source.count)
            }
        }
        placed[part] = true
    }

    public func finish() throws -> Data {
        guard isComplete else { throw KernelCrypto.Failure.malformed }
        return buffer
    }
}
