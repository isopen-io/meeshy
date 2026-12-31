import Foundation

/// **Les codes de chats d'UN compte** (#20764) : son PIN principal, le code de chacun de ses chats, son code de recherche,
/// ce qu'il a rangé dans son Kernel, sa biométrie, ses essais comptés et les ouvertures qu'il vient d'accorder. Deux
/// comptes du même appareil n'en partagent rien.
///
/// `account` vaut `nil` quand personne n'est connecté : tout chat qu'un compte de l'appareil protège le reste, et rien ne
/// s'ouvre ni ne se change.
@MainActor
final class ConversationLockSpace {
    nonisolated deinit {}

    let account: String?
    private(set) var lockedConversationIds: Set<String> = []

    private let device: ConversationLockDevice
    private let vault: ConversationLockVault
    private let inheritance: SharedLockInheritance
    /// Une valeur montrée à l'écran va changer.
    private let willChange: @MainActor () -> Void
    /// Le jeu des chats protégés ou rangés a changé.
    private let announce: @MainActor () -> Void

    /// La liste persistée a-t-elle été lue, données protégées disponibles ? Tant que non, rien ne la réécrit.
    private var hasLoadedLockedIds = false
    /// La liste en mémoire vient-elle d'une LECTURE (liste persistée, miroir ou coffre) ? Tant que non, toute conversation
    /// peut être sous PIN.
    private(set) var knowsLockedIds = false
    /// Un espace se crée à sa première lecture, parfois pendant un rendu : il n'annonce rien avant d'avoir été lu.
    private var isReady = false
    private var knownMasterPin: Bool?
    private var knownBiometricUnlock: Bool?
    /// Premier niveau vide : pas encore lu.
    private var knownProtectedCode: ConversationPinCredential??
    private var knownKernelIds: Set<String>?
    private var openingPasses: [String: Date] = [:]

    init(account: String?, device: ConversationLockDevice, inheritance: SharedLockInheritance,
         willChange: @escaping @MainActor () -> Void, announce: @escaping @MainActor () -> Void) {
        self.account = account
        self.device = device
        self.inheritance = inheritance
        self.willChange = willChange
        self.announce = announce
        if let account {
            vault = AccountLockVault(device: device.vault, account: account, readsSharedCodes: { inheritance.isAwaited(by: account) })
        } else {
            vault = UnclaimedLockVault(device: device.vault)
        }
        load()
        isReady = true
    }

    /// Ce qu'un code avait ouvert se referme ; les verrous restent (#26829).
    func closeOpenings() { openingPasses.removeAll() }

    // MARK: - Le PIN principal

    /// Lu au trousseau au PREMIER besoin (#11558) : le gestionnaire est construit pendant le rendu des premières lignes de
    /// la liste, et la valeur ne sert qu'au geste de verrouillage et aux Réglages.
    var masterPinConfigured: Bool {
        if let knownMasterPin { return knownMasterPin }
        let configured = hasMasterPin()
        knownMasterPin = configured
        return configured
    }

    func hasMasterPin() -> Bool { vault.read(ConversationLockKey.masterPin) != nil }

    func setMasterPin(_ pin: String) -> Bool {
        guard store(pin, under: ConversationLockKey.masterPin) else { return false }
        noteMasterPin(true)
        return true
    }

    func attemptMasterPin(_ pin: String) -> PinAttemptOutcome { attempt(pin, against: ConversationLockKey.masterPin) }

    var offersMasterPinRemoval: Bool { knowsLockedIds && lockedConversationIds.isEmpty }

    func forceRemoveMasterPin() {
        erase(ConversationLockKey.masterPin)
        noteMasterPin(false)
        removeProtectedCode()
        disableBiometricUnlock()
    }

    private func noteMasterPin(_ configured: Bool) {
        willChange()
        knownMasterPin = configured
    }

    // MARK: - Le code de chaque chat

    /// La liste LUE fait foi. Tant qu'elle est inconnue (#12655), le code que le trousseau tient pour la conversation la
    /// verrouille aussi. Personne de connecté et rien de lisible : tout est verrouillé, aucun compte ne peut dire le contraire.
    func isLocked(_ conversationId: String) -> Bool {
        guard !knowsLockedIds else { return lockedConversationIds.contains(conversationId) }
        return account == nil || lockedConversationIds.contains(conversationId)
            || vault.read(ConversationLockKey.lock(conversationId)) != nil
    }

    func mayBeLocked(_ conversationId: String) -> Bool { !knowsLockedIds || isLocked(conversationId) }

    var contentLockedConversationIds: Set<String> { readContentLockedIds ?? lockedConversationIds }

    var readContentLockedIds: Set<String>? {
        knowsLockedIds ? lockedConversationIds : vault.lockedConversationIds().map { lockedConversationIds.union($0) }
    }

    var contentLocks: ConversationContentLocks {
        ConversationContentLocks(isKnown: knowsLockedIds, ids: contentLockedConversationIds)
    }

    /// La conversation n'entre dans la liste qu'une fois son code écrit : la liste reste un sous-ensemble des codes du
    /// trousseau, ce que la reconstruction suppose.
    func setLock(conversationId: String, pin: String) -> Bool {
        guard store(pin, under: ConversationLockKey.lock(conversationId)) else { return false }
        openingPasses[conversationId] = nil
        replaceLockedIds(lockedConversationIds.union([conversationId]))
        device.purgeDeliveredBanners(conversationId)
        return true
    }

    func attemptLock(conversationId: String, pin: String) -> PinAttemptOutcome {
        let outcome = attempt(pin, against: ConversationLockKey.lock(conversationId))
        if outcome == .granted { openingPasses[conversationId] = device.now() }
        return outcome
    }

    func removeLock(conversationId: String) {
        guard account != nil else { return }
        let kept = kernelIds
        if kept.contains(conversationId) { saveKernelIds(kept.subtracting([conversationId])) }
        erase(ConversationLockKey.lock(conversationId))
        openingPasses[conversationId] = nil
        replaceLockedIds(lockedConversationIds.subtracting([conversationId]))
    }

    /// La liste, et les codes que le trousseau tient hors d'elle : liste inconnue, elle seule ne dit pas tout.
    func removeAllLocks() {
        guard account != nil else { return }
        lockedConversationIds.union(vault.lockedConversationIds() ?? []).forEach { erase(ConversationLockKey.lock($0)) }
        openingPasses.removeAll()
        vault.delete(ConversationLockKey.kernelIds)
        knownKernelIds = nil
        replaceLockedIds([], wipingAll: true)
    }

    // MARK: - Ce que ce compte range dans son Kernel (#26777)

    var kernelConversationIds: Set<String> {
        let locked = contentLockedConversationIds
        guard !locked.isEmpty else { return [] }
        let ranged = kernelIds.intersection(locked)
        return ranged.isEmpty || !device.hasKernel() ? [] : ranged
    }

    /// Un trousseau scellé ne dit pas ce que le Kernel range : un chat protégé peut alors en être (#26800). Personne de
    /// connecté : un chat protégé peut être rangé chez l'un des comptes.
    func mayBeInKernel(_ conversationId: String) -> Bool {
        guard mayBeLocked(conversationId) else { return false }
        let ranged = kernelIds
        return (knownKernelIds == nil || !knowsLockedIds || ranged.contains(conversationId)) && device.hasKernel()
    }

    func moveToKernel(_ conversationId: String) -> Bool {
        guard device.hasKernel(), isLocked(conversationId),
              saveKernelIds(kernelIds.intersection(contentLockedConversationIds).union([conversationId])) else { return false }
        openingPasses[conversationId] = nil
        device.purgeDeliveredBanners(conversationId)
        return true
    }

    func removeFromKernel(_ conversationId: String) -> Bool {
        guard kernelConversationIds.contains(conversationId) else { return false }
        return saveKernelIds(kernelIds.subtracting([conversationId]))
    }

    func releaseKernelConversations() {
        guard !kernelIds.isEmpty else { return }
        saveKernelIds([])
    }

    /// Le Kernel ouvert vaut le code du chat, pour UNE ouverture.
    func admitFromKernel(_ conversationId: String) {
        guard kernelConversationIds.contains(conversationId) else { return }
        openingPasses[conversationId] = device.now()
    }

    func removeLocksOutsideKernel() {
        let removable = removableLockIds
        guard removable != contentLockedConversationIds else { return removeAllLocks() }
        removable.forEach { removeLock(conversationId: $0) }
    }

    var removableLockIds: Set<String> { contentLockedConversationIds.subtracting(kernelConversationIds) }

    /// Lue au premier besoin. Le trousseau scellé répond « rien » sans le savoir : cette lecture-là ne se retient pas, ni
    /// celle que personne ne signe.
    private var kernelIds: Set<String> {
        if let knownKernelIds { return knownKernelIds }
        guard let account else { return [] }
        let stored = vault.read(ConversationLockKey.kernelIds).flatMap(KernelShelfFormat.decode)
        let ids = stored.map { KernelShelfFormat.ids(in: $0, of: account) } ?? []
        if stored != nil || device.isProtectedDataAvailable() { knownKernelIds = ids }
        return ids
    }

    @discardableResult
    private func saveKernelIds(_ ids: Set<String>) -> Bool {
        guard let stored = KernelShelfFormat.encode(ids), vault.write(stored, for: ConversationLockKey.kernelIds) else { return false }
        willChange()
        knownKernelIds = ids
        announce()
        return true
    }

    // MARK: - Le code qui montre les chats protégés (#26798)

    /// Lu au premier besoin, puis à chaque frappe de la recherche. Le trousseau scellé répond « rien » sans le savoir :
    /// cette lecture-là ne se retient pas.
    var protectedCode: ConversationPinCredential? {
        if let knownProtectedCode { return knownProtectedCode }
        let stored = vault.read(ConversationLockKey.protectedCode).flatMap(ConversationPinCredential.decode)
        if stored != nil || device.isProtectedDataAvailable() { knownProtectedCode = .some(stored) }
        return stored
    }

    func setProtectedCode(_ code: String) -> Bool {
        guard let credential = ProtectedChatsCode.credential(for: code),
              vault.write(credential.encoded, for: ConversationLockKey.protectedCode) else { return false }
        willChange()
        knownProtectedCode = .some(credential)
        announce()
        return true
    }

    func removeProtectedCode() {
        erase(ConversationLockKey.protectedCode)
        willChange()
        knownProtectedCode = .some(nil)
    }

    // MARK: - La porte (#11386)

    func admitsOpening(_ conversationId: String) -> Bool {
        guard isLocked(conversationId) else { return true }
        guard let grantedAt = openingPasses.removeValue(forKey: conversationId) else { return false }
        let age = device.now().timeIntervalSince(grantedAt)
        return age >= 0 && age < ConversationLockManager.openingPassLifetime
    }

    // MARK: - Biométrie (#11388)

    var biometricUnlockEnabled: Bool {
        if let knownBiometricUnlock { return knownBiometricUnlock }
        let enabled = vault.read(ConversationLockKey.biometricState) != nil
        knownBiometricUnlock = enabled
        return enabled
    }

    /// L'activer exige le PIN principal : un téléphone laissé déverrouillé ne suffit pas à remplacer les codes par un
    /// visage. L'état d'enrôlement est noté au même instant.
    func enableBiometricUnlock(authorizedBy masterPin: String) -> PinAttemptOutcome {
        let outcome = attemptMasterPin(masterPin)
        guard outcome == .granted, let enrollment = device.biometrics.enrollmentState() else { return outcome }
        noteBiometricUnlock(vault.write(enrollment.base64EncodedString(), for: ConversationLockKey.biometricState))
        return outcome
    }

    func disableBiometricUnlock() {
        vault.delete(ConversationLockKey.biometricState)
        noteBiometricUnlock(false)
    }

    /// Un visage ou un doigt ajouté depuis l'activation désactive la biométrie au lieu d'ouvrir.
    func unlockWithBiometrics(conversationId: String, reason: String) async -> Bool {
        guard isLocked(conversationId), let enrolled = vault.read(ConversationLockKey.biometricState) else { return false }
        guard device.biometrics.enrollmentState()?.base64EncodedString() == enrolled else {
            disableBiometricUnlock()
            return false
        }
        guard await device.biometrics.authenticate(reason: reason) else { return false }
        openingPasses[conversationId] = device.now()
        return true
    }

    private func noteBiometricUnlock(_ enabled: Bool) {
        willChange()
        knownBiometricUnlock = enabled
    }

    // MARK: - Essais et coffre

    private func throttleKey(_ key: String) -> String { key + ConversationLockKey.throttleSuffix }

    private func attempt(_ pin: String, against key: String) -> PinAttemptOutcome {
        guard let stored = vault.read(key), let credential = ConversationPinCredential.decode(stored) else {
            return .rejected(retryIn: 0)
        }
        let moment = device.now()
        let recorded = throttle(for: key)
        let current = recorded.anchored(at: moment)
        if current != recorded { saveThrottle(current, for: key) }
        let wait = current.retryDelay(at: moment)
        guard wait <= 0 else { return .throttled(retryIn: wait) }
        guard credential.matches(pin) else {
            let failed = current.recordingFailure(at: moment)
            saveThrottle(failed, for: key)
            return .rejected(retryIn: failed.retryDelay(at: moment))
        }
        vault.delete(throttleKey(key))
        if credential.needsUpgrade(toIterations: device.iterations) { store(pin, under: key) }
        return .granted
    }

    @discardableResult
    private func store(_ pin: String, under key: String) -> Bool {
        guard let credential = ConversationPinCredential.derive(pin: pin, iterations: device.iterations),
              vault.write(credential.encoded, for: key) else { return false }
        vault.delete(throttleKey(key))
        return true
    }

    private func erase(_ key: String) {
        vault.delete(key)
        vault.delete(throttleKey(key))
    }

    private func throttle(for key: String) -> ConversationPinThrottle {
        vault.read(throttleKey(key)).flatMap { try? JSONDecoder().decode(ConversationPinThrottle.self, from: Data($0.utf8)) }
            ?? ConversationPinThrottle()
    }

    private func saveThrottle(_ throttle: ConversationPinThrottle, for key: String) {
        guard let data = try? JSONEncoder().encode(throttle) else { return }
        vault.write(String(decoding: data, as: UTF8.self), for: throttleKey(key))
    }

    // MARK: - La liste persistée et son miroir

    /// Lit la liste, si elle ne l'a pas déjà été. Données protégées indisponibles : ni lecture de `.standard`, ni écriture
    /// du miroir, la liste en mémoire reprend le miroir s'il se lit.
    ///
    /// Une liste écrite l'est toujours, vide comprise : une clé ABSENTE ne dit pas « aucun verrou » mais « jamais écrite »
    /// ou « illisible » (`CFPreferences` sert encore le domaine vide d'avant le premier déverrouillage). Le miroir fait
    /// alors foi et ne se réécrit pas. Sans miroir non plus, les codes du trousseau reconstruisent la liste ; un trousseau
    /// qui ne s'énumère pas la laisse inconnue, sans rien écrire.
    func load() {
        guard !hasLoadedLockedIds else { return }
        guard let account else { return loadUnclaimed() }
        guard device.isProtectedDataAvailable() else {
            if let mirrored = mirroredIds(of: account) { adopt(mirrored, persisting: false) }
            return
        }
        if let stored = device.defaults.stringArray(forKey: ConversationLockDevice.lockedIdsKey(account)) {
            adopt(Set(stored), persisting: true)
            device.mirror.write(lockedConversationIds, for: account)
            return
        }
        if let mirrored = mirroredIds(of: account) { return adopt(mirrored, persisting: true) }
        guard device.mirror.read(account) == .absent, let inVault = vault.lockedConversationIds() else { return }
        adopt(inVault, persisting: true)
        device.mirror.write(lockedConversationIds, for: account)
    }

    /// Personne n'est connecté : ce que tous les comptes de l'appareil protègent, sans rien écrire.
    private func loadUnclaimed() {
        guard let inVault = vault.lockedConversationIds() else { return }
        adopt(inVault.union(inheritance.isSettled ? [] : inheritance.sharedIds() ?? []), persisting: false)
    }

    private func mirroredIds(of account: String) -> Set<String>? {
        switch device.mirror.read(account) {
        case .ids(let ids): return Set(ids)
        case .unreadable: return nil
        case .absent: return inheritance.isAwaited(by: account) ? inheritance.sharedIds() : nil
        }
    }

    /// Une liste LUE. Devenue connue, ou changée, elle s'annonce : le widget masquait jusque-là un autre jeu.
    private func adopt(_ ids: Set<String>, persisting: Bool) {
        let changes = isReady && (!knowsLockedIds || ids != lockedConversationIds)
        if changes { willChange() }
        lockedConversationIds = ids
        knowsLockedIds = true
        if persisting { hasLoadedLockedIds = true }
        if changes { announce() }
    }

    /// Une liste qui n'a pas été LUE ne se réécrit pas : elle effacerait les verrous qu'elle ignore. Lever TOUS les verrous
    /// est une intention, pas une lecture : elle s'écrit toujours.
    private func replaceLockedIds(_ ids: Set<String>, wipingAll: Bool = false) {
        willChange()
        lockedConversationIds = ids
        defer { announce() }
        guard let account, hasLoadedLockedIds || wipingAll else { return }
        hasLoadedLockedIds = true
        knowsLockedIds = true
        device.defaults.set(ids.sorted(), forKey: ConversationLockDevice.lockedIdsKey(account))
        device.mirror.write(ids, for: account)
    }
}
