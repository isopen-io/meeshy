import Foundation
import os

// MARK: - Plusieurs comptes sur l'appareil (#8286)
//
// Chaque compte a ses jetons dans le trousseau, sous des clés qui portent son
// identifiant (`meeshy_token_<id>`, `meeshy_session_token_<id>`,
// `meeshy_user_<id>`). Un seul est ACTIF (`activeUserId`) ; les autres, quand
// ils sont GARDÉS, y dorment et se reprennent sans mot de passe.
//
// Quitter un compte — pour un autre ou pour en ajouter un — passe par la MÊME
// sortie que la déconnexion (`leaveActiveSession`) : sockets, services, caches,
// files et brouillons partent, parce qu'ils sont partagés par l'appareil et ne
// doivent rien laisser au compte suivant. Seuls les jetons du compte quitté
// SURVIVENT quand il est gardé ; sinon sa session est fermée côté passerelle.

extension AuthManager {

    // MARK: - Connexion

    @discardableResult
    public func login(username: String, password: String) async -> LoginOutcome {
        await login(username: username, password: password, keepSignedIn: true)
    }

    /// `keepSignedIn` — la case « Rester connecté sur cet appareil », proposée
    /// au compte SUPPLÉMENTAIRE (`offersKeepSignedIn`). Elle part au serveur
    /// (`rememberDevice`) et reste attachée au compte : un compte non gardé
    /// est fermé quand on le quitte.
    ///
    /// #10463 — refusée pendant un changement de compte, qui seul pose la
    /// session entrante ; une session rendue pendant qu'il s'engage est
    /// refermée côté passerelle.
    @discardableResult
    public func login(username: String, password: String, keepSignedIn: Bool) async -> LoginOutcome {
        guard !isSwitchingAccount else {
            errorMessage = AccountSwitchUnderway().errorDescription
            return .failed
        }
        isLoading = true
        errorMessage = nil
        requires2FA = false
        twoFactorToken = nil
        pendingKeepSignedIn = keepSignedIn
        defer { isLoading = false }

        do {
            let data = try await authService.login(username: username, password: password, rememberDevice: keepSignedIn)
            if let pending = data.pendingEmailVerification(typedIdentifier: username) {
                pendingKeepSignedIn = nil
                return .verificationRequired(pending)
            }
            if data.requires2FA == true {
                self.requires2FA = true
                self.twoFactorToken = data.twoFactorToken
                return .twoFactorRequired
            }
            guard let token = data.token, let user = data.user else {
                throw MeeshyError.server(statusCode: 0, message: "Response missing token/user data")
            }
            try installClosingRefused(EmailProvenSession(
                token: token, sessionToken: data.sessionToken, user: user, origin: .login))
            return .authenticated
        } catch {
            pendingKeepSignedIn = nil
            if let refusal = LoginRefusal(error: error) { return .refused(refusal) }
            errorMessage = (error as? MeeshyError)?.errorDescription ?? error.localizedDescription
            return .failed
        }
    }

    /// Le choix d'une connexion en cours, rendu UNE fois à la session qu'elle ouvre.
    func takePendingKeepSignedIn() -> Bool? {
        defer { pendingKeepSignedIn = nil }
        return pendingKeepSignedIn
    }

    // MARK: - Le compte actif

    /// L'identifiant du compte ACTIF, posé AVANT `isAuthenticated = true` et
    /// retiré avant `isAuthenticated = false`. C'est lui — et non
    /// `currentUser`, absent quand le profil en cache est illisible — qui dit
    /// à quelle base locale des messages la session appartient (#8656).
    public var activeAccountId: String? { activeUserId }

    /// Le compte tel que l'appareil range ses données : utilisateur +
    /// environnement (#8656, #8674).
    func accountKey(for userId: String?) -> MessageStoreAccountKey? {
        MessageStoreAccountKey(userId: userId, serverOrigin: MeeshyConfig.shared.persistedServerOrigin)
    }

    // MARK: - Ce que l'appareil garde

    /// Ce compte peut-il être repris sans mot de passe ?
    public func hasPreservedSession(for userId: String) -> Bool {
        keychain.load(forKey: tokenKey(for: userId), account: nil) != nil
    }

    /// Un AUTRE compte que l'actif garde-t-il sa session ? C'est ce qui fait
    /// proposer « Rester connecté sur cet appareil » : le premier compte est
    /// gardé sans question.
    public var offersKeepSignedIn: Bool {
        let active = activeUserId
        return savedAccounts.contains { $0.id != active && hasPreservedSession(for: $0.id) }
    }

    // MARK: - Changer de compte

    /// Passe au compte `userId` SANS mot de passe s'il est gardé. Rend `false`
    /// sans rien toucher sinon : l'appelant présente alors la connexion.
    ///
    /// #10463 — refuse pendant un autre changement de compte, et ne pose rien
    /// sur une session que la sortie n'a pas démontée (même loi que
    /// `switchToProvenAccount`).
    @discardableResult
    public func switchAccount(to userId: String) async -> Bool {
        guard userId != activeUserId else { return true }
        // #10482 — le compte touché pendant le retrait du compte actif est
        // ouvert une fois le retrait fini, jamais démonté par lui.
        guard await awaitActiveAccountRetirementEnd() else { return false }
        guard !isSwitchingAccount else { return false }
        guard hasPreservedSession(for: userId) else { return false }
        isSwitchingAccount = true
        defer { isSwitchingAccount = false }
        await suspendActiveSession()
        // Mesuré au simulateur : `false` puis `true` dans le MÊME tour du
        // MainActor, et un `onChange(of: isAuthenticated)` SwiftUI n'y voit
        // AUCUNE transition — les sockets ne se rouvraient pas et l'écran du
        // compte quitté restait monté. Une image à l'état « sorti » (écran
        // neutre, `isSwitchingAccount`) laisse chaque observateur la voir.
        _ = await cancellableSleep(for: .milliseconds(150))
        guard !isAuthenticated else { return false }
        // #21244 — l'environnement du compte qui revient est appliqué AVANT
        // tout le reste : son cache est rangé sous cette origine, et son jeton
        // ne part que vers le serveur qui l'a émis.
        let previousOrigin = applyEnvironment(ofAccount: userId)
        // #8674 — le cache du compte qui revient est rendu AVANT que la session
        // ne s'ouvre : le premier écran le lit, jamais un cache vide.
        await CacheAccountBinder.shared.bind(accountKey(for: userId)).value
        // Une session s'est posée pendant la liaison du cache : c'est un REFUS,
        // pas un trousseau vide. Elle reste ouverte, son environnement et son
        // cache lui reviennent.
        if Self.refusesSessionReplacement(
            currentlyAuthenticated: isAuthenticated, currentActiveUserId: activeUserId, newUserId: userId
        ) {
            MeeshyConfig.shared.applyServerOrigin(previousOrigin)
            await CacheAccountBinder.shared.bind(accountKey(for: activeUserId)).value
            return false
        }
        // Le trousseau du compte demandé s'est vidé pendant la bascule.
        guard installStoredSession(for: userId) else {
            CacheAccountBinder.shared.bind(nil)
            activeUserId = nil
            isAuthenticated = false
            return false
        }
        return true
    }

    // MARK: - L'environnement d'un compte (#21244)

    /// Applique l'environnement de `userId` et rend l'origine d'avant.
    @discardableResult
    func applyEnvironment(ofAccount userId: String) -> String {
        MeeshyConfig.shared.adoptEnvironment(of: savedAccounts.first { $0.id == userId })
    }

    // MARK: - Sept sessions gardées en production (#21244)

    /// Le compte d'une session qui vient de s'ouvrir est enregistré dans SON
    /// environnement ; une connexion de production au-delà de sept sessions
    /// gardées ferme la moins récemment utilisée, son compte restant listé.
    func recordOpenedSession(of user: MeeshyUser, origin: SessionOrigin, isTokenRotation: Bool) {
        upsertSavedAccount(from: user, keepsSession: origin == .restored ? nil : takePendingKeepSignedIn())
        guard origin != .restored, !isTokenRotation else { return }
        let evicted = Set(KeptSessionLimit.evictions(among: savedAccounts, incomingId: user.id, isKept: { hasPreservedSession(for: $0) }))
        let release = KeptSessionRelease(keychain: keychain)
        for account in savedAccounts where evicted.contains(account.id) && account.id != activeUserId {
            guard let token = release.release(account) else { continue }
            AuthServerLogout.recordPendingClosure(userId: account.id, token: token, serverOrigin: account.serverOrigin, keychain: keychain)
            Task { [weak self] in
                guard let self else { return }
                await AuthServerLogout.endSession(of: self, leavingUserId: account.id, token: token, serverOrigin: account.serverOrigin)
            }
        }
    }

    /// Attend la fin d'un changement de compte (#10463). `false` si la tâche
    /// appelante est annulée pendant l'attente : rien ne doit alors suivre.
    func awaitAccountSwitchEnd() async -> Bool {
        while isSwitchingAccount {
            do {
                try await Task.sleep(for: .milliseconds(20))
            } catch {
                return false
            }
        }
        return true
    }

    /// Quitte le compte actif SANS l'oublier : l'appareil revient à l'écran de
    /// connexion, qui liste les comptes (« Ajouter un compte »). Sa session est
    /// gardée s'il l'a demandé, fermée sinon.
    public func suspendActiveSession() async {
        guard let outgoing = activeUserId else { return }
        let keeps = savedAccounts.first { $0.id == outgoing }?.keepsSession ?? true
        await leaveActiveSession(endingIt: !keeps)
        isAuthenticated = false
    }

    // MARK: - Sortie de session

    /// P1 quiesce-then-purge, commun à la déconnexion et au changement de
    /// compte. `endingIt: false` garde les jetons du compte quitté dans le
    /// trousseau ; tout le reste part dans les deux cas. Ne bascule PAS
    /// `isAuthenticated` : c'est à l'appelant de le faire, en dernier.
    func leaveActiveSession(endingIt: Bool) async {
        // #10463 — EN ENTRANT : le compte quitté reste actif pendant les
        // attentes ci-dessous, et un rafraîchissement qui reviendrait là
        // rouvrirait ses sockets. Aucun ne commence, aucun en vol ne se pose.
        sessionGeneration &+= 1
        activeSessionExits += 1
        defer { activeSessionExits -= 1 }
        // U3 — drop any in-flight optimistic profile guard so it can't leak onto
        // the next user's profile after a re-login.
        pendingOptimisticProfile = nil
        // T15b — HTTP cache purge AVANT le guard : l'état déconnecté ne doit
        // jamais laisser de bodies REST (conversations, messages) d'un compte
        // au repos sur disque, quel que soit le chemin de logout emprunté.
        APIClient.shared.clearHTTPCache()
        // outbox-02 — ce qui reste GRAVÉ par les versions antérieures (#24933)
        // ne porte ni `userId` ni jeton : traduit au démarrage suivant, un
        // PATCH /users/me du compte A s'appliquerait au profil du compte B.
        // La garde SUIT la file au lieu de disparaître avec elle.
        SettingsQueueMigration.discardEngravedActions()
        // #10710 — l'instantané de la vitrine porte le solde et les achats du
        // compte sortant, sans scoping userId : le suivant ne l'hérite pas.
        PackShopSnapshotStore.shared.clearAll()
        guard let userId = activeUserId else {
            // sync-04 — les watermarks de delta-sync sont per-user en
            // UserDefaults globaux : sans reset, le compte suivant hérite du
            // checkpoint sortant. Avec un compte actif, c'est la liaison du
            // cache ci-dessous qui les met de côté ou les efface (#8674).
            ConversationSyncEngine.shared.resetSyncCheckpoints()
            currentUser = nil
            return
        }

        // P1 D-7 — SessionSnapshot wipe en PREMIER : si l'app crash ici, les
        // extensions (NSE, Widget) ne re-lisent pas les credentials sortants.
        SessionSnapshotStore.wipe()

        // D5.hygiene — token captured BEFORE any wipe; #18942 — closure recorded and lease taken BEFORE the hooks.
        let outgoingToken = APIClient.shared.authToken
        if endingIt {
            let sessionEnd = outgoingToken.map { SessionEnd(of: self, leavingUserId: userId, token: $0) }
            await SessionEndingHooks.shared.runAll()
            if let sessionEnd {
                Task { await sessionEnd.run() }
            } else {
                Logger.auth.warning("logout(): no authToken snapshot available — skipping server-side logout call")
            }
        }

        // P1 quiesce — stop accepting new mutations BEFORE purging stores.
        MessageSocketManager.shared.disconnect()
        SocialSocketManager.shared.disconnect()

        NotificationCoordinator.shared.reset(purgingDeliveredNotifications: SessionExitNotificationPolicy.purgesDelivered(endingIt: endingIt, retiringActiveAccount: isRetiringActiveAccount))
        NotificationToastManager.shared.reset()
        PushNotificationManager.shared.resetSession()
        await BlockService.shared.reset()
        StoryService.shared.reset()
        // E9 — le brouillon de story et la queue de publication appartiennent
        // au compte sortant : le compte suivant ne doit ni les voir, ni les
        // publier sous sa session.
        StoryDraftStore.shared.clear()
        await StoryPublishQueue.shared.clearAll()
        await ConversationStore.shared.reset()
        await UserCategoryStore.shared.reset()
        UserPreferencesManager.shared.resetSession()
        FriendshipCache.shared.clear()
        // A5 — le curseur de séquence est per-user.
        Task { await SyncSeqTracker.shared.reset() }

        if endingIt {
            [tokenKey(for: userId), sessionTokenKey(for: userId), userKey(for: userId), tokenDateUDKey(for: userId)]
                .forEach { keychain.delete(forKey: $0, account: nil) }
            // #25158 — ce que l'appareil retenait pour ajouter au Kernel sans code.
            KernelDepositPinKeychain(keychain: keychain).erase(for: userId)
        }
        // La file des réglages vient d'être vidée : une édition optimiste en
        // attente ne sera jamais confirmée, sa garde ne doit pas survivre.
        keychain.delete(forKey: pendingProfileKey(for: userId), account: nil)

        activeUserId = nil
        currentUser = nil
        APIClient.shared.authToken = nil
        APIClient.shared.registeredSessionToken = nil

        // D3 — le cache vivant est vidé, AWAITED pour que le router ne voie
        // pas isAuthenticated=false avant. #8674 — un compte GARDÉ (jetons
        // encore au trousseau : changement de compte, ajout d'un compte) voit
        // son cache et son point de reprise mis de côté jusqu'à son retour ;
        // un compte déconnecté (jetons effacés ci-dessus) les perd.
        await CacheAccountBinder.shared.bind(nil).value
        // sync-04 — le point de reprise vient d'être mis de côté avec le cache
        // (ou effacé avec lui) : plus rien du compte quitté ne reste global.
        ConversationSyncEngine.shared.resetSyncCheckpoints()

        // T15b — seconde purge HTTP (un store disque bufferisé peut atterrir
        // après la première).
        APIClient.shared.clearHTTPCache()
    }

    // MARK: - Reprise d'une session gardée

    /// Rend `userId` actif depuis ses jetons du trousseau. `false` si le
    /// trousseau n'a rien, ou si la reprise est refusée (#10463) : pendant un
    /// changement de compte, qui seul pose la session entrante, ou par-dessus
    /// la session ouverte d'un AUTRE compte (`refusesSessionReplacement`).
    func restoreStoredSession(for userId: String) -> Bool {
        guard !isSwitchingAccount else { return false }
        return installStoredSession(for: userId)
    }

    /// La reprise elle-même — appelée directement par le seul changement de
    /// compte, qui tient `isSwitchingAccount` et a démonté la session sortante.
    func installStoredSession(for userId: String) -> Bool {
        guard !Self.refusesSessionReplacement(
            currentlyAuthenticated: isAuthenticated,
            currentActiveUserId: activeUserId,
            newUserId: userId
        ) else {
            Logger.auth.error("Refused to restore another user's session over the open session")
            return false
        }
        guard let token = keychain.load(forKey: tokenKey(for: userId), account: nil) else { return false }
        activeUserId = userId
        let sessionToken = keychain.load(forKey: sessionTokenKey(for: userId), account: nil)

        // Show cached user immediately — authenticate from cache before any
        // network call so the UI never blanks. A corrupt entry is dropped so
        // the background revalidation below repopulates it.
        if let userJSON = keychain.load(forKey: userKey(for: userId), account: nil),
           let userData = userJSON.data(using: .utf8) {
            do {
                let user = try JSONDecoder().decode(MeeshyUser.self, from: userData)
                currentUser = user
                updateSavedAccountActivity(from: user)
            } catch {
                Logger.auth.error("Failed to decode cached user for userId \(userId, privacy: .public): \(error.localizedDescription, privacy: .public) — dropping corrupt cache entry")
                keychain.delete(forKey: userKey(for: userId), account: nil)
            }
        }

        // U3-cont'd — reload any optimistic-profile guard left pending by a
        // kill+relaunch BEFORE the background revalidation below can run.
        pendingOptimisticProfile = loadPendingProfileFromKeychain(userId: userId)

        APIClient.shared.authToken = token
        // Le jeton de session suit le JWT (#4213).
        APIClient.shared.registeredSessionToken = sessionToken
        sessionOrigin = .restored
        // #8674 — sans effet quand le cache est déjà le sien (démarrage à
        // froid, changement de compte qui l'a déjà rendu).
        CacheAccountBinder.shared.bind(accountKey(for: userId))
        isAuthenticated = true
        warmSessionScopedCaches()

        // Proactive refresh, detached: a slow network must never hold the
        // splash hostage (APIClient's reactive 401-refresh covers the rest).
        if Self.isTokenExpired(token, now: Date()), sessionToken != nil, NetworkMonitor.shared.isOnline {
            Task { [weak self] in
                do {
                    _ = try await self?.refreshSession(force: false)
                } catch {
                    Logger.auth.warning("Proactive session refresh failed: \(error.localizedDescription, privacy: .public)")
                }
            }
        }

        // Background revalidation (stale-while-revalidate for the profile).
        // Auth failures surface a re-auth state; the saved account is kept.
        let generation = sessionGeneration
        Task { [weak self] in
            guard let self else { return }
            do {
                let user = try await self.authService.me()
                guard self.activeUserId == userId, self.sessionGeneration == generation,
                      !self.isLeavingActiveSession else { return }
                self.updateUserAfterRevalidation(user, userId: userId, generation: generation)
            } catch let error as MeeshyError {
                switch error {
                case .auth:
                    self.requireReauthentication(userId: userId, generation: generation)
                case .network, .server, .message, .media, .forbidden, .rejected, .unknown:
                    break
                }
            } catch {
                // Cancellation / unknown — preserve session.
            }
        }
        return true
    }

    // MARK: - Saved accounts persistence

    func loadSavedAccounts() {
        savedAccounts = savedAccountsFormat.load(fallbackOrigin: MeeshyConfig.shared.persistedServerOrigin)
    }

    func persistSavedAccounts() {
        savedAccountsFormat.save(savedAccounts)
    }

    private var savedAccountsFormat: SavedAccountsFormat {
        SavedAccountsFormat(keychain: keychain, key: savedAccountsUDKey)
    }

    /// `keepsSession` absent garde le choix déjà fait — `true` pour un compte neuf.
    func upsertSavedAccount(from user: MeeshyUser, keepsSession: Bool? = nil) {
        savedAccounts = SavedAccountsFormat.upserting(
            user, keepsSession: keepsSession, serverOrigin: MeeshyConfig.shared.persistedServerOrigin, into: savedAccounts)
        persistSavedAccounts()
    }

    /// Update lastActiveAt without resetting the token saved-at date. Rien n'est réécrit quand le compte
    /// est déjà le PLUS RÉCENT sous la même identité (#11558) — pas « en tête » : une mise à jour ne
    /// retrie pas la liste en mémoire, et A → B → A laissait A derrière B.
    func updateSavedAccountActivity(from user: MeeshyUser) {
        if savedAccounts.showsAsMostRecent(user) { return }
        upsertSavedAccount(from: user)
    }

    func removeFromSavedAccounts(userId: String) {
        savedAccounts.removeAll { $0.id == userId }
        persistSavedAccounts()
    }
}
