import CryptoKit
import Foundation
// Un seul passage par processus : l'empreinte crête se lit par /usr/bin/time -l.
let seg = 1_048_576, spp = 7, sealedSeg = seg + 28
let segments = Int(CommandLine.arguments[2]) ?? 256
let total = seg * segments
let key = SymmetricKey(size: .bits256)
func aad(_ i: Int, _ last: Bool) -> Data { Data("seg:\(i):\(last ? 1 : 0):v1".utf8) }
// parts scellées écrites une fois sur disque puis relues (comme reçues du réseau, une Data par part)
let dir = URL(fileURLWithPath: CommandLine.arguments[3])
let parts = (segments + spp - 1) / spp
if CommandLine.arguments[1] == "prepare" {
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var plain = Data(count: total)
    plain.withUnsafeMutableBytes { _ = SecRandomCopyBytes(kSecRandomDefault, total, $0.baseAddress!) }
    let keyData = key.withUnsafeBytes { Data($0) }
    try! keyData.write(to: dir.appendingPathComponent("key"))
    for p in 0..<parts {
        var out = Data(); out.reserveCapacity(spp * sealedSeg)
        for i in (p * spp)..<min((p + 1) * spp, segments) {
            out.append(try! AES.GCM.seal(plain[(i * seg)..<((i + 1) * seg)], using: key, authenticating: aad(i, i == segments - 1)).combined!)
        }
        try! out.write(to: dir.appendingPathComponent("part-\(p)"))
    }
    exit(0)
}
let k = SymmetricKey(data: try! Data(contentsOf: dir.appendingPathComponent("key")))
func load(_ p: Int) -> Data { try! Data(contentsOf: dir.appendingPathComponent("part-\(p)")) }
// « arrive » rejoue l'app après L1/L2 (KernelVaultModel.content(of:)) : les parts arrivent une à une, 4 en vol,
// chacune ouverte seule puis rangée à sa place dans un tampon de la taille du contenu, et lâchée aussitôt.
let received: [Data] = CommandLine.arguments[1] == "arrive" ? [] : (0..<parts).map(load)
let t0 = Date()
var result = 0
switch CommandLine.arguments[1] {
case "asis":
    var sealed = Data(); received.forEach { sealed.append($0) }
    var out = Data(); var offset = sealed.startIndex; var index = 0
    while offset < sealed.endIndex {
        let end = min(offset + sealedSeg, sealed.endIndex)
        out.append(try! AES.GCM.open(AES.GCM.SealedBox(combined: sealed[offset..<end]), using: k, authenticating: aad(index, end == sealed.endIndex)))
        offset = end; index += 1
    }
    result = out.count
case "stream":
    var out = Data(); out.reserveCapacity(total); var index = 0
    for (p, part) in received.enumerated() {
        var offset = part.startIndex
        while offset < part.endIndex {
            let end = min(offset + sealedSeg, part.endIndex)
            out.append(try! AES.GCM.open(AES.GCM.SealedBox(combined: part[offset..<end]), using: k, authenticating: aad(index, p == parts - 1 && end == part.endIndex)))
            offset = end; index += 1
        }
    }
    result = out.count
case "tofile":
    // ouverture segment par segment vers un fichier : la mémoire ne dépend plus de la taille
    let url = dir.appendingPathComponent("clear.out")
    FileManager.default.createFile(atPath: url.path, contents: nil)
    let h = try! FileHandle(forWritingTo: url); var index = 0
    for (p, part) in received.enumerated() {
        var offset = part.startIndex
        while offset < part.endIndex {
            let end = min(offset + sealedSeg, part.endIndex)
            try! h.write(contentsOf: try! AES.GCM.open(AES.GCM.SealedBox(combined: part[offset..<end]), using: k, authenticating: aad(index, p == parts - 1 && end == part.endIndex)))
            offset = end; index += 1
        }
    }
    try! h.close(); result = (try! FileManager.default.attributesOfItem(atPath: url.path)[.size] as! Int)
    try? FileManager.default.removeItem(at: url)
case "arrive":
    var out = Data(count: total)
    let lock = NSLock(), inFlight = DispatchSemaphore(value: 4)
    out.withUnsafeMutableBytes { buffer in
        let base = buffer.baseAddress!
        DispatchQueue.concurrentPerform(iterations: parts) { p in
            inFlight.wait(); defer { inFlight.signal() }
            let part = load(p)
            var plain = Data(); plain.reserveCapacity(spp * seg)
            var offset = part.startIndex; var index = p * spp
            while offset < part.endIndex {
                let end = min(offset + sealedSeg, part.endIndex)
                plain.append(try! AES.GCM.open(AES.GCM.SealedBox(combined: part[offset..<end]), using: k, authenticating: aad(index, p == parts - 1 && end == part.endIndex)))
                offset = end; index += 1
            }
            lock.lock(); plain.withUnsafeBytes { base.advanced(by: p * spp * seg).copyMemory(from: $0.baseAddress!, byteCount: $0.count) }; lock.unlock()
        }
    }
    result = out.count
default: break
}
print(String(format: "%@ : %d Mio ouverts en %.0f ms", CommandLine.arguments[1], result / seg, Date().timeIntervalSince(t0) * 1000))
