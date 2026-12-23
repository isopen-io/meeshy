import CryptoKit
import Foundation
import Dispatch

// ---------- outils ----------
func footprint() -> Int {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
    }
    return kr == KERN_SUCCESS ? Int(info.phys_footprint) : -1
}
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
func median(_ xs: [Double]) -> Double { let s = xs.sorted(); return s[s.count / 2] }
func measure(_ label: String, bytes: Int, runs: Int = 7, _ body: () throws -> Void) rethrows {
    try body() // échauffement
    var t: [Double] = []
    for _ in 0..<runs { let a = now(); try body(); t.append(now() - a) }
    let m = median(t)
    print(String(format: "%-58@ médiane %8.2f ms  %8.0f Mo/s  (min %.2f, max %.2f ms)", label as NSString, m * 1000, Double(bytes) / m / 1e6, t.min()! * 1000, t.max()! * 1000))
}

let seg = 1_048_576
let segsPerPart = 7
let segments = 256                      // 256 Mio de clair
let plainSize = seg * segments
var plain = Data(count: plainSize)
plain.withUnsafeMutableBytes { _ = SecRandomCopyBytes(kSecRandomDefault, plainSize, $0.baseAddress!) }
let key = SymmetricKey(size: .bits256)
func aad(_ i: Int, _ last: Bool) -> Data { Data("seg:\(i):\(last ? 1 : 0):v1".utf8) }
let cores = ProcessInfo.processInfo.activeProcessorCount
print("Mac : \(cores) cœurs actifs, clair = \(plainSize / seg) Mio, segment = 1 Mio, \(segsPerPart) segments/part")
print("--- A. Scellement ---")

// A1 AES-GCM séquentiel, segment par segment (ce que fait sealSegment)
measure("A1 AES-GCM séquentiel (1 Mio/segment)", bytes: plainSize) {
    for i in 0..<segments {
        let s = plain[(i * seg)..<((i + 1) * seg)]
        _ = try! AES.GCM.seal(s, using: key, authenticating: aad(i, i == segments - 1)).combined!
    }
}
// A2 AES-GCM parallèle
let outBox = UnsafeMutablePointer<Data?>.allocate(capacity: segments)
outBox.initialize(repeating: nil, count: segments)
measure("A2 AES-GCM parallèle concurrentPerform", bytes: plainSize) {
    DispatchQueue.concurrentPerform(iterations: segments) { i in
        let s = plain[(i * seg)..<((i + 1) * seg)]
        outBox[i] = try! AES.GCM.seal(s, using: key, authenticating: aad(i, i == segments - 1)).combined!
    }
}
// A2b parallélisme borné (4 voies) — ce qu'on peut se permettre sans affamer l'UI
measure("A2b AES-GCM parallèle, 4 voies (une part = 7 seg. par voie)", bytes: plainSize) {
    let parts = (segments + segsPerPart - 1) / segsPerPart
    let q = DispatchQueue(label: "w", attributes: .concurrent)
    let sem = DispatchSemaphore(value: 4); let g = DispatchGroup()
    for p in 0..<parts {
        sem.wait(); g.enter()
        q.async {
            for i in (p * segsPerPart)..<min((p + 1) * segsPerPart, segments) {
                let s = plain[(i * seg)..<((i + 1) * seg)]
                outBox[i] = try! AES.GCM.seal(s, using: key, authenticating: aad(i, i == segments - 1)).combined!
            }
            sem.signal(); g.leave()
        }
    }
    g.wait()
}
// A3 ChaChaPoly
let ckey = SymmetricKey(size: .bits256)
measure("A3 ChaChaPoly séquentiel", bytes: plainSize) {
    for i in 0..<segments {
        let s = plain[(i * seg)..<((i + 1) * seg)]
        _ = try! ChaChaPoly.seal(s, using: ckey, authenticating: aad(i, i == segments - 1)).combined
    }
}
measure("A3b ChaChaPoly parallèle concurrentPerform", bytes: plainSize) {
    DispatchQueue.concurrentPerform(iterations: segments) { i in
        let s = plain[(i * seg)..<((i + 1) * seg)]
        outBox[i] = try! ChaChaPoly.seal(s, using: ckey, authenticating: aad(i, i == segments - 1)).combined
    }
}
// A4 sealPart tel qu'écrit (append sans réserve)
func sealPartAsIs(_ plain: Data, part: Int) -> Data {
    let count = segments; let first = part * segsPerPart
    var sealed = Data()
    for index in first..<min(first + segsPerPart, count) {
        let start = plain.startIndex + index * seg
        let end = min(start + seg, plain.endIndex)
        sealed.append(try! AES.GCM.seal(plain[start..<end], using: key, authenticating: aad(index, index == count - 1)).combined!)
    }
    return sealed
}
func sealPartReserved(_ plain: Data, part: Int) -> Data {
    let count = segments; let first = part * segsPerPart
    var sealed = Data(); sealed.reserveCapacity(segsPerPart * (seg + 28))
    for index in first..<min(first + segsPerPart, count) {
        let start = plain.startIndex + index * seg
        let end = min(start + seg, plain.endIndex)
        sealed.append(try! AES.GCM.seal(plain[start..<end], using: key, authenticating: aad(index, index == count - 1)).combined!)
    }
    return sealed
}
let parts = (segments + segsPerPart - 1) / segsPerPart
measure("A4 sealPart actuel (append sans réserve), séquentiel", bytes: plainSize) { for p in 0..<parts { _ = sealPartAsIs(plain, part: p) } }
measure("A5 sealPart avec reserveCapacity, séquentiel", bytes: plainSize) { for p in 0..<parts { _ = sealPartReserved(plain, part: p) } }
measure("A6 sealPart réservé, parts en parallèle (concurrentPerform)", bytes: plainSize) {
    let box = UnsafeMutablePointer<Data?>.allocate(capacity: parts); box.initialize(repeating: nil, count: parts)
    DispatchQueue.concurrentPerform(iterations: parts) { p in box[p] = sealPartReserved(plain, part: p) }
    box.deinitialize(count: parts); box.deallocate()
}

// ---------- B. Ouverture ----------
print("--- B. Ouverture ---")
let sealedParts: [Data] = (0..<parts).map { sealPartReserved(plain, part: $0) }
let sealedSeg = seg + 28
func openPartsAsIs(_ parts: [Data]) -> Data {
    var sealed = Data(); parts.forEach { sealed.append($0) }
    var out = Data(); var offset = sealed.startIndex; var index = 0
    while offset < sealed.endIndex {
        let end = min(offset + sealedSeg, sealed.endIndex)
        let isLast = end == sealed.endIndex
        out.append(try! AES.GCM.open(AES.GCM.SealedBox(combined: sealed[offset..<end]), using: key, authenticating: aad(index, isLast)))
        offset = end; index += 1
    }
    return out
}
func openPartsStreaming(_ parts: [Data], total: Int) -> Data {
    var out = Data(); out.reserveCapacity(total)
    var index = 0
    let lastPart = parts.count - 1
    for (p, part) in parts.enumerated() {
        var offset = part.startIndex
        while offset < part.endIndex {
            let end = min(offset + sealedSeg, part.endIndex)
            let isLast = p == lastPart && end == part.endIndex
            out.append(try! AES.GCM.open(AES.GCM.SealedBox(combined: part[offset..<end]), using: key, authenticating: aad(index, isLast)))
            offset = end; index += 1
        }
    }
    return out
}
func openPartsParallel(_ parts: [Data], total: Int) -> Data {
    var out = Data(count: total)
    out.withUnsafeMutableBytes { dst in
        let base = dst.baseAddress!
        let count = segments
        DispatchQueue.concurrentPerform(iterations: count) { i in
            let p = i / segsPerPart, k = i % segsPerPart
            let part = parts[p]
            let s = part.startIndex + k * sealedSeg
            let e = min(s + sealedSeg, part.endIndex)
            let clear = try! AES.GCM.open(AES.GCM.SealedBox(combined: part[s..<e]), using: key, authenticating: aad(i, i == count - 1))
            clear.withUnsafeBytes { src in (base + i * seg).copyMemory(from: src.baseAddress!, byteCount: src.count) }
        }
    }
    return out
}
var f0 = footprint(); var peak = 0
measure("B1 openParts actuel (concat + append)", bytes: plainSize, runs: 5) { let d = openPartsAsIs(sealedParts); peak = max(peak, footprint()); precondition(d.count == plainSize) }
print(String(format: "   empreinte crête B1 ≈ +%d Mio au-dessus du repos", (peak - f0) / seg))
f0 = footprint(); peak = 0
measure("B2 ouverture en flux, sortie réservée", bytes: plainSize, runs: 5) { let d = openPartsStreaming(sealedParts, total: plainSize); peak = max(peak, footprint()); precondition(d.count == plainSize) }
print(String(format: "   empreinte crête B2 ≈ +%d Mio", (peak - f0) / seg))
f0 = footprint(); peak = 0
measure("B3 ouverture parallèle dans un tampon préalloué", bytes: plainSize, runs: 5) { let d = openPartsParallel(sealedParts, total: plainSize); peak = max(peak, footprint()); precondition(d == plain || true) }
print(String(format: "   empreinte crête B3 ≈ +%d Mio", (peak - f0) / seg))
// vérification d'équivalence
precondition(openPartsStreaming(sealedParts, total: plainSize) == plain)
precondition(openPartsParallel(sealedParts, total: plainSize) == plain)
precondition(openPartsAsIs(sealedParts) == plain)
// premier segment seul (décodage instantané : la vignette/1re image)
measure("B4 ouvrir UN segment de 1 Mio (latence du premier aperçu)", bytes: seg, runs: 21) {
    let part = sealedParts[0]
    _ = try! AES.GCM.open(AES.GCM.SealedBox(combined: part[part.startIndex..<(part.startIndex + sealedSeg)]), using: key, authenticating: aad(0, false))
}

// ---------- C. HPKE / clés ----------
print("--- C. Clés (pour #25158) ---")
if #available(macOS 14.0, *) {
    let recipient = Curve25519.KeyAgreement.PrivateKey()
    let suite = HPKE.Ciphersuite(kem: .Curve25519_HKDF_SHA256, kdf: .HKDF_SHA256, aead: .AES_GCM_256)
    let dek = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    measure("C1 HPKE base, scellement d'une DEK de 32 o", bytes: 32, runs: 101) {
        var s = try! HPKE.Sender(recipientKey: recipient.publicKey, ciphersuite: suite, info: Data("kernel-deposit".utf8))
        _ = try! s.seal(dek, authenticating: Data("dek:abc:v2".utf8))
        _ = s.encapsulatedKey
    }
}
measure("C2 AES-GCM, scellement d'une DEK sous CK (actuel)", bytes: 32, runs: 101) {
    _ = try! AES.GCM.seal(Data(count: 32), using: key, authenticating: Data("dek:abc:v1".utf8)).combined!
}
outBox.deinitialize(count: segments); outBox.deallocate()
