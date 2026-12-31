import Foundation

extension DiskCacheStore {
    // MARK: - Purge sélective (mesure et destruction ciblées)
    //
    // Ajouts pour la purge par type × domaine des Réglages. Le store est
    // indexé par `SHA256(url)` et ne connaît aucun domaine métier : c'est
    // l'appelant qui fournit la liste d'URLs qu'il a su attribuer (cf.
    // `CacheMediaAttribution`). Ces primitives ne font donc que deux choses —
    // MESURER ce que pèsent des clés données, et les DÉTRUIRE.

    /// Octets réellement occupés sur disque par `urlStrings`.
    ///
    /// Mesuré fichier par fichier, jamais estimé : une URL dont le fichier
    /// n'est pas (ou plus) en cache compte pour zéro. C'est ce qui permet à
    /// l'UI d'annoncer une taille exacte avant purge plutôt qu'un ordre de
    /// grandeur.
    public func diskBytes(forURLs urlStrings: Set<String>) async -> Int {
        var total = 0
        for urlString in urlStrings {
            let path = entryURL(for: urlString).path
            total += partials.partial(for: Self.fileKey(for: urlString)).map { Int($0.bytes) } ?? 0
            guard let size = (try? fileManager.attributesOfItem(atPath: path))?[.size] as? Int else { continue }
            total += size
        }
        return total
    }

    /// Octets occupés par les fichiers que `urlStrings` ne couvre PAS.
    ///
    /// C'est le résidu « non attribué » : des médias bien présents sur disque
    /// dont l'entité porteuse (post, story, message) a quitté le cache GRDB.
    /// Plus personne ne peut les rattacher à un domaine, mais ils occupent une
    /// place réelle — les taire donnerait une somme des cases inférieure à la
    /// taille du cache, ce que l'utilisateur constaterait immédiatement.
    ///
    /// Le sidecar `.pins.json` est exclu du décompte, comme dans `estimatedDiskBytes()`.
    public func unattributedDiskBytes(excluding urlStrings: Set<String>) async -> Int {
        unattributedItems(excluding: urlStrings).reduce(0) { $0 + $1.bytes }
    }

    private func unattributedItems(excluding urlStrings: Set<String>) -> [DiskCacheInventory.Item] {
        let known = Set(urlStrings.flatMap { MediaCacheFileName.all(for: $0) })
        return inventory.items().filter { !known.contains($0.fileName) }
    }

    /// Détruit les entrées de `urlStrings`, en ANNULANT d'abord tout
    /// téléchargement en vol pour ces clés.
    ///
    /// Sans cette annulation, une purge lancée pendant qu'un média se
    /// télécharge est silencieusement défaite : la tâche réseau se termine
    /// après la suppression et son `save()` réécrit le fichier. L'utilisateur
    /// voit alors le cache regrossir tout seul juste après avoir vidé une
    /// case — le pire des symptômes, parce qu'il ressemble à un bug de mesure
    /// et non à une purge incomplète.
    ///
    /// L'annulation est coopérative : `URLSession.data(from:)` honore
    /// l'annulation de la `Task`, et le `save()` qui suit ne s'exécute pas.
    /// On retire l'entrée du registre AVANT d'annuler pour qu'un appelant
    /// concurrent ne récupère pas une tâche déjà condamnée.
    @discardableResult
    public func purge(urls urlStrings: Set<String>) async -> Int {
        urlStrings.reduce(0) { freed, urlString in
            abandonTransfer(of: Self.fileKey(for: urlString))
            return freed + erase(urlString)
        }
    }

    /// **L'unique effacement d'une entrée** : fichier (ancien nom compris), octets en
    /// mémoire, image décodée à toutes ses tailles, épingle, tête amorcée et début d'un
    /// téléchargement interrompu. Il ne touche pas au transfert en vol, qui l'appelle
    /// lui-même quand sa réponse interdit la garde ; `purge(urls:)` l'annule d'abord. Rend les octets libérés sur le disque.
    @discardableResult
    func erase(_ urlString: String) -> Int {
        erasures &+= 1
        let fileKey = Self.fileKey(for: urlString)
        let files = MediaCacheFileName.all(for: urlString).map(diskFilePath(for:))
        let freed = files.reduce(0) { $0 + (((try? fileManager.attributesOfItem(atPath: $1.path))?[.size] as? Int) ?? 0) }
        for file in files { fileManager.removeItemLogging(at: file, context: "cache erase", logger: logger) }
        forgetInMemory(fileKey)
        let interrupted = inFlightTasks[fileKey] == nil ? partials.remove(fileKey) : 0
        // Un pin conservé re-protégerait le futur re-téléchargement de la même clé.
        loadPinsIfNeeded()
        if pinExpiries.removeValue(forKey: fileKey) != nil { persistPins() }
        dropHeads([urlString])
        return freed + interrupted
    }

    /// À relever AVANT un travail long dont on veut garder le résultat.
    public var erasureMark: Int { erasures }

    /// Garde des octets dérivés d'un média, sauf si le cache a effacé quelque chose
    /// depuis `mark` : une affiche tirée pendant l'effacement ne le défait pas.
    public func store(_ data: Data, for key: String, unlessErasedSince mark: Int) async {
        guard erasures == mark else { return }
        await store(data, for: key)
    }

    private func forgetInMemory(_ fileKey: String) {
        memoryCache.removeObject(forKey: fileKey as NSString)
        fileTimestamps.removeValue(forKey: fileKey)
        DecodedBitmapStore.removeVariants(fileKey: fileKey)
    }

    /// Détruit tout ce que `urlStrings` ne couvre PAS (le résidu non attribué).
    @discardableResult
    public func purgeUnattributed(excluding urlStrings: Set<String>) async -> Int {
        unattributedItems(excluding: urlStrings).reduce(0) { freed, victim in
            abandonTransfer(of: victim.fileName)
            erasures &+= 1
            forgetInMemory(victim.fileName)
            evict(victim, context: "purge résidu non attribué")
            return freed + victim.bytes
        }
    }
}
