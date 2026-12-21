import CryptoKit
import Foundation
// Zone tampon : copie du clair (clone APFS vs copie octet à octet), lecture lue vs projetée,
// scellement depuis le fichier et écriture des parts scellées, puis effacement.
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
let dir = URL(fileURLWithPath: CommandLine.arguments[1]); let mode = CommandLine.arguments[2]
let mib = 1_048_576, seg = mib, spp = 7, sealedSeg = seg + 28
let size = (Int(CommandLine.arguments[3]) ?? 512) * mib
let src = dir.appendingPathComponent("source.bin")
func aad(_ i: Int, _ last: Bool) -> Data { Data("seg:\(i):\(last ? 1 : 0):v1".utf8) }
let key = SymmetricKey(size: .bits256)
switch mode {
case "prepare":
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var d = Data(count: size); d.withUnsafeMutableBytes { _ = SecRandomCopyBytes(kSecRandomDefault, size, $0.baseAddress!) }
    try! d.write(to: src)
case "clone":
    let dst = dir.appendingPathComponent("staged-clone.bin"); try? FileManager.default.removeItem(at: dst)
    let t = now(); try! FileManager.default.copyItem(at: src, to: dst)   // clonefile(2) sur APFS
    print(String(format: "clone APFS (FileManager.copyItem) %d Mio : %.2f ms", size / mib, (now() - t) * 1000))
    try! FileManager.default.removeItem(at: dst)
case "bytecopy":
    let dst = dir.appendingPathComponent("staged-copy.bin"); try? FileManager.default.removeItem(at: dst)
    let t = now(); let d = try! Data(contentsOf: src); try! d.write(to: dst)
    print(String(format: "copie lue+écrite %d Mio : %.0f ms", size / mib, (now() - t) * 1000))
    try! FileManager.default.removeItem(at: dst)
case "read", "mapped":
    let t = now()
    let d = mode == "read" ? try! Data(contentsOf: src) : try! Data(contentsOf: src, options: .alwaysMapped)
    let opened = now() - t
    // premier segment scellé (le premier pourcentage visible)
    _ = try! AES.GCM.seal(d[0..<seg], using: key, authenticating: aad(0, false)).combined!
    let first = now() - t
    let segs = (size + seg - 1) / seg
    for i in 1..<segs { _ = try! AES.GCM.seal(d[(i * seg)..<min((i + 1) * seg, size)], using: key, authenticating: aad(i, i == segs - 1)).combined! }
    print(String(format: "%@ : ouverture %.1f ms, 1er segment scellé à %.1f ms, tout scellé (séquentiel) %.0f ms", mode, opened * 1000, first * 1000, (now() - t) * 1000))
case "sealtofiles":
    // scelle depuis le fichier projeté vers des parts sur disque (la zone tampon), 4 parts en parallèle
    let out = dir.appendingPathComponent("cipher"); try? FileManager.default.removeItem(at: out)
    try! FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let t = now()
    let d = try! Data(contentsOf: src, options: .alwaysMapped)
    let segs = (size + seg - 1) / seg; let parts = (segs + spp - 1) / spp
    let width = Int(CommandLine.arguments[4]) ?? 4
    let q = DispatchQueue(label: "seal", attributes: .concurrent); let sem = DispatchSemaphore(value: width); let g = DispatchGroup()
    for p in 0..<parts {
        sem.wait(); g.enter()
        q.async {
            var part = Data(); part.reserveCapacity(spp * sealedSeg)
            for i in (p * spp)..<min((p + 1) * spp, segs) {
                part.append(try! AES.GCM.seal(d[(i * seg)..<min((i + 1) * seg, size)], using: key, authenticating: aad(i, i == segs - 1)).combined!)
            }
            try! part.write(to: out.appendingPathComponent(String(format: "part-%03d", p)))
            sem.signal(); g.leave()
        }
    }
    g.wait()
    let sealed = now() - t
    let t2 = now(); try! FileManager.default.removeItem(at: out)
    print(String(format: "scellé vers parts sur disque, %d voies, %d Mio : %.0f ms (%.0f Mo/s), effacement %.1f ms", width, size / mib, sealed * 1000, Double(size) / sealed / 1e6, (now() - t2) * 1000))
default: break
}
