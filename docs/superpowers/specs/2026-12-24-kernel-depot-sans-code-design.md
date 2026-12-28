# My Kernel : ajouter sans code, lire avec le code

Spécification du 2026-12-24, **révision 3** (deux audits adversariaux intégrés). Issue : #25158. Source : `docs/superpowers/specs/2026-12-23-kernel-messages-conversations-design.md` (D5, lot 5) et `docs/product/kernel-attachements/conception.md` (§ 5.3, § 5.4).

Ce document prescrit. Trois développeurs (passerelle, iOS, Android) doivent pouvoir travailler sans se parler : chaque octet, chaque route et chaque écran est fixé ici. L'état des tâches vit dans les issues, pas ici.

Convention : **[lu]** = lu dans le code à la date du document. **[mesuré]** = exécuté. **[supposé]** = à prouver par le témoin nommé avant de s'y fier.

**Statut de la révision.** Deux audits adversariaux, deux fois « accepté sous conditions ». Le premier, sur la révision 1 : quatre bloquants (B1 à B4) et vingt-trois autres points, annexe A. Le second, sur la révision 2 : trois bloquants (C1 à C3) et dix-sept autres points, annexe B. Les trois bloquants sont corrigés dans le corps : **C1**, une part effacée sous un élément déjà gardé → § 6.4, route D ; **C2**, le retour arrière par l'image → § 6.2 ; **C3**, le refus sans fin par le plafond d'écritures → § 6.4, § 6.6, § 7. La révision 3 retire plus qu'elle n'ajoute : cinq mécaniques de la révision 2 disparaissent (fin de l'annexe B). **Ces corrections sont écrites, pas encore relues par l'auditeur** : la révision 3 lui repasse avant la première ligne de code. Aucun fichier de code n'est modifié par ce document.

Le web n'a pas de client Kernel (seulement la page de destruction) : hors périmètre, #25160.

## 0. La demande

1. Ajouter au Kernel sans taper le code. Voir, lire, envoyer et retirer demandent toujours le code.
2. Un réglage « Demander le code à chaque ajout ». Activé, le flux actuel est gardé à l'identique : pavé à chaque ajout, mêmes écrans, mêmes appels, même scellement sous CK.
3. Sur un autre appareil du même compte, on réutilise LE MÊME code. Jamais un second coffre, jamais une seconde clé. Ce qu'un appareil dépose se lit sur tous les autres après ce code. Un mauvais code ne donne accès à rien.

## 1. Spécification suivie et modèle de menace

| Sujet | Référence |
|---|---|
| Scellement du dépôt | HPKE, RFC 9180, mode base (§ 5.1.1), API à un coup (§ 6.1). Suite : DHKEM(X25519, HKDF-SHA256) `0x0020`, HKDF-SHA256 `0x0001`, AES-256-GCM `0x0002` |
| Implémentation | libsignal 0.106.2 : `PublicKey.seal` / `PrivateKey.open` (Swift), `ECPublicKey.seal` / `ECPrivateKey.open` (Kotlin). Aucune primitive maison |
| Scellements symétriques | AES-256-GCM déjà en place (`KernelCrypto.seal`, nonce 12 ‖ chiffré ‖ étiquette 16) [lu] |
| Racine | code → OPAQUE (RFC 9807) → KEK → MK → CK(dossier) → DEK [lu `conception.md` § 5.3] |

**Mesuré le 2026-12-24** avec `@signalapp/libsignal-client` 0.106.2 sous Node 22 (même cœur Rust que Swift et Kotlin ; hors dépôt) :

- clé publique sérialisée = 33 octets, premier octet `0x05` ; clé privée = 32 octets ; scellé d'une DEK de 32 octets = **81 octets**, premier octet `0x01` (octet de type), soit 1 + 32 (`enc`) + 32 + 16 ; la clé publique se recalcule depuis la privée ;
- `info` changé, `associatedData` changé, un octet changé, octet de type changé : l'ouverture est refusée ;
- **vecteur officiel** : l'entrée `mode 0, kem_id 32, kdf_id 1, aead_id 2` de `test-vectors.json` du CFRG (dépôt `cfrg/draft-irtf-cfrg-hpke`, commit `b1f7cb0c`, SHA-256 du fichier `61fc662f…b3ede6`) s'ouvre : `0x01 ‖ enc ‖ ct` de la première encryption, avec `skRm`, `info`, `aad`, rend `pt`. La deuxième encryption (séquence 1) est refusée : l'API est bien à un coup ;
- **implémentation indépendante** (`@hpke/core` 1.10.1 + `@hpke/dhkem-x25519` 1.8.1) : ce qu'elle scelle, libsignal l'ouvre, et l'inverse, avec la même composition `0x01 ‖ enc ‖ ct`.

Ces mesures valent pour Node. La parité Swift et Kotlin reste [supposé] : c'est le fichier de vecteurs de § 2.3 qui la prouve, sur chaque plateforme.

| Attaquant | Ce qu'il peut | Couvert ? |
|---|---|---|
| Serveur compromis ou malveillant | Lire la base, remplacer une clé, forger un dépôt LISIBLE (il connaît la clé publique), changer le réglage, mentir sur le coffre ou l'époque, rejouer, retenir | Lecture : oui. Substitution de clé : oui (§ 3). Bascule du réglage : oui pour un appareil qui a vu la version récente (§ 7). Faux dépôt : marqué, pas empêché (§ 11). Rétention : non |
| Téléphone volé déverrouillé, sans le code | Ajouter (mode par défaut). Rien lire, rien lister, rien retirer | Oui : l'appareil ne garde aucun secret du Kernel |
| Voleur du jeton de compte, sans l'appareil | Déposer des éléments ILLISIBLES jusqu'aux plafonds (il n'a que `keyId`, pas la clé publique). Rien lire | Borné (§ 6.6), nettoyé d'un geste (§ 8) |
| Attaquant réseau | Rien de plus que TLS ne laisse | Oui |
| Appareil compromis (root, jailbreak) | Remplacer l'épingle | Non |

## 2. Hiérarchie des clés

```
code ─OPAQUE→ KEK → MK → CK(dossier) ──AES-GCM──→ dsk(dossier)      clé privée de dépôt, scellée
                           │                       dpk(dossier)      clé publique, servie puis ÉPINGLÉE
                           │
   ajout avec code :       └─AES-GCM→ DEK          `wrappedDek`, AAD `dek:<clientItemId>:v1`   (inchangé)
   ajout sans code :  dpk ──HPKE──→ DEK            `depositSeal`
   dépôt converti :   CK ──AES-GCM→ DEK            `wrappedDek`, AAD `dek-deposited:<clientItemId>:v1`
```

Une paire de dépôt par dossier (`IMAGE`, `VIDEO`, `DOCUMENT`, `AUDIO`, `KEPT`) et par époque du coffre. « Époque » désigne partout `KernelVault.epoch` (`status.epoch`, `grant.epoch`), jamais le compteur local `KernelVaultModel.epoch` d'iOS, que ce document appelle « compteur local ».

**Écart assumé avec D5.** La spécification du 2026-12-23 demande une clé publique « authentifiée sous MK ». Ici la clé privée est scellée sous **CK**, et c'est CK qui authentifie la publique. Raison : un dossier à code propre a sa CK sous MK + code du dossier. Sous MK seule, qui connaît le code du coffre sans celui du dossier pourrait poser une paire et lire les dépôts de ce dossier. CK étant elle-même sous MK (ou sous MK + code du dossier), l'exigence de D5 est tenue, par un chaînon de plus.

**Hors périmètre : la copie automatique de D5.** Elle veut un `clientItemId` déterministe (HMAC sous une clé dérivée de MK) et un état `REMOVED`. MK n'existe pas sur un appareil verrouillé : un dépôt sans code ne peut pas calculer cet identifiant. Ce document ne traite que l'ajout VOULU par l'utilisateur, à identifiant aléatoire (§ 6.4). La copie automatique sans code est un autre lot, avec sa propre issue.

### 2.1 Octets exacts

Tout est en base64url sans remplissage. Les chaînes d'AAD sont en UTF-8, champs dans l'ordre, séparés par `|`. Aucun champ ne peut contenir `|` : `vaultId` = 24 hexadécimaux minuscules ; `epoch` = entier décimal sans zéro de tête ; `folder` = l'une des cinq valeurs en majuscules ; `clientItemId` = `^[A-Za-z0-9_-]{1,128}$` [lu `kernel-kept-store.ts`] ; `keyId` = 43 caractères base64url.

**`vaultId` et `epoch` d'une AAD viennent TOUJOURS du bloc `deposit` du grant de l'ouverture en cours (§ 6.3), ou de l'épingle pour sceller un dépôt.** Jamais du statut en mémoire, jamais d'une valeur vide ou par défaut : un constructeur d'AAD qui reçoit un `vaultId` hors du format ci-dessus lève une erreur.

| Objet | Octets | Sur le fil |
|---|---|---|
| `publicKey` (dpk) | `PublicKey.serialize()` : 33 octets, `0x05` ‖ X25519 | 44 caractères |
| `keyId` (empreinte) | SHA-256 des 33 octets de `publicKey`, entier, non tronqué | 43 caractères |
| `sealedPrivateKey` | `KernelCrypto.seal(PrivateKey.serialize() (32 octets), clé = CK, AAD = "deposit-sk:v1\|<vaultId>\|<epoch>\|<folder>\|<keyId>")` : 60 octets | 80 caractères |
| `depositSeal` | `dpk.seal(DEK (32 octets), info = "meeshy-kernel/deposit-dek/v1", associatedData = "deposit-dek:v1\|<vaultId>\|<epoch>\|<folder>\|<clientItemId>\|<keyId>")` : 81 octets | **108 caractères** |
| `wrappedDek` d'un dépôt converti | `KernelCrypto.seal(DEK, clé = CK, AAD = "dek-deposited:<clientItemId>:v1")` : 60 octets | 80 caractères |
| `settingSeal` | `KernelCrypto.seal("deposit-setting:v1\|<vaultId>\|<epoch>\|<version>\|<ALLOWED ou CODE_REQUIRED>", clé = MK, AAD = "deposit-setting:v1")` | ≤ 256 caractères |

Le manifeste et les parts ne changent pas : scellés sous la DEK, AAD `manifest:v1` et `seg:<index>:<isLast>:v1` [lu].

### 2.2 Distinguer un dépôt d'un `wrappedDek`

Trois verrous, aucun ne remplace l'autre :

1. **Le champ.** Un dépôt porte `depositSeal` et `depositKeyId` ; un élément ajouté avec le code porte `wrappedDek`. Jamais les deux.
2. **La longueur.** `depositSeal` = 108 caractères, `wrappedDek` = 80. La passerelle refuse toute autre longueur (`^[A-Za-z0-9_-]{108}$`, et `isSealedKey` inchangé).
3. **L'état.** Un élément déposé a `state = 'DEPOSITED'`, pour toujours. Un élément ajouté avec le code a `state = 'COMMITTED'`. **Aucune écriture ne fait passer une ligne de `DEPOSITED` à `COMMITTED`** (§ 6.4, table des routes existantes). L'AAD du dépôt converti (`dek-deposited:`) diffère de celle d'un ajout avec code (`dek:`) : la passerelle ne peut pas faire passer un dépôt pour un ajout fait avec le code, elle n'a pas CK.

### 2.3 Vecteurs communs

Fichier unique : `packages/shared/fixtures/kernel-deposit.vectors.json`, lu par les trois plateformes comme `kernel-crypto.vectors.json` l'est déjà [lu].

- `keyId` : `publicKeyHex` → `keyId`.
- `aad` : champs → chaîne exacte, pour les trois AAD et le texte du réglage. Un `vaultId` vide ou mal formé → erreur.
- `sealedPrivateKey` : `categoryKeyHex`, champs, `sealed` → `privateKeyHex`.
- `depositSeal` : `privateKeyHex`, champs, `sealed` → `dekHex`. Une entrée par plateforme qui a scellé (`sealedBy: node | ios | android`), plus une entrée `sealedBy: hpke-js` figée, produite par l'implémentation indépendante de § 1. Chaque plateforme ouvre TOUTES les entrées : c'est le test croisé iOS ↔ Android, et les tests des trois plateformes exigent les quatre (2026-12-24). `ios` et `android` viennent du `KernelDepositBox` livré, compilé hors appareil sous Linux : Swift lié à libsignal 0.106.2 construite au tag, Kotlin sur la JVM avec libsignal 0.86.5. La version livrée d'Android n'ouvre donc les quatre que dans `android.yml`, et aucun de ces sceaux ne vient d'un téléphone : cela reste à la recette sur appareil. Android ouvre en plus ce qu'il scelle lui-même avec une seconde implémentation, écrite sur la JDK et vérifiée sur le vecteur du CFRG et l'entrée `hpke-js` (`HpkeReference.kt`).
- Négatifs : chaque champ de l'AAD changé un par un, `info` changé, un octet du scellé changé, octet de type changé → l'ouverture échoue.
- `convertedWrap` et `settingSeal` : entrée, `sealed` → clair.
- **Vecteur officiel** : l'entrée `mode 0, kem_id 32, kdf_id 1, aead_id 2` de `test-vectors.json` du CFRG, première encryption, recopiée avec le commit et l'empreinte du fichier (§ 1). On compose `0x01 ‖ enc ‖ ct` et on appelle `open` avec `skRm`, `info`, `aad` → `pt`. Cette combinaison n'est PAS dans l'annexe A de la RFC 9180 : la source du brouillon n'y porte que sept suites, dont aucune X25519 + AES-256-GCM [lu `draft-irtf-cfrg-hpke.md` au même commit ; le texte publié de la RFC n'a pas été relu]. [mesuré sur Node ; supposé sur Swift et Kotlin. Si le vecteur échoue sur une plateforme, on s'arrête et on le dit.]

## 3. Substitution de clé : l'épingle

Le serveur sert les clés publiques. Un serveur malveillant peut en servir une à lui. Règle :

> **Un appareil ne scelle un dépôt que pour une clé ÉPINGLÉE. Il n'épingle qu'à une ouverture, après avoir prouvé que la clé publique servie est celle de la clé privée scellée sous CK.**

La preuve, pour un dossier dont CK est en mémoire :

1. ouvrir `sealedPrivateKey` sous CK avec l'AAD de § 2.1 (elle contient `keyId`, et le `vaultId` et l'`epoch` du grant) ;
2. recalculer la clé publique depuis la privée, la comparer en temps constant à `publicKey` ;
3. vérifier `keyId == SHA-256(publicKey)`.

Les trois réussissent → on épingle. Une seule échoue → on n'épingle pas, on efface l'épingle de ce dossier, on journalise sans secret, et ce dossier reste sur le code (§ 4, « pas de rotation »). Seul qui connaît le code peut fabriquer un `sealedPrivateKey` qui s'ouvre sous CK : la clé publique est donc authentifiée par le code.

Une clé servie par `GET /me/kernel` ne sert JAMAIS à sceller. Le statut ne sert que `keyId`, pour comparer.

**Où vit l'épingle.** Une entrée par compte, clé `kernel.deposit.pin.v1`, en deux moitiés qui n'ont pas la même durée de vie :

```json
{ "vaultId": "…", "epoch": 3,
  "keys": { "IMAGE": "<publicKey>", "VIDEO": "…", "KEPT": "…" },
  "setting": { "seal": "<dernier settingSeal vérifié, ou null>", "requiresCode": false, "version": 2 } }
```

- iOS : Keychain, par `KeychainManager.shared.save(_:forKey:account:)` (espace de noms par compte [lu]), accessibilité `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` [lu `KeychainManager.swift:97`] : l'épingle ne part ni dans une sauvegarde ni vers un autre appareil.
- Android : `KeystoreSecureStore` (`apps/android/core/datastore/…/KeystoreSecureStore.kt`) [lu ; son isolement par compte est supposé, témoin en § 12].

Ce n'est pas un secret. Le Keychain et le Keystore sont choisis pour l'INTÉGRITÉ : qui remplace l'épingle lit les dépôts futurs.

**Les clés (`vaultId`, `epoch`, `keys`) s'effacent** : à la déconnexion du compte ; quand un statut RELU dit `state != ACTIVE`, ou un `vaultId` ou une `epoch` différents de l'épingle ; quand un grant porte un autre `vaultId` ou une autre `epoch` (les clés de l'ancien couple sont effacées AVANT d'épingler celles du nouveau, jamais mélangées) ; pour un dossier dont la preuve échoue.

**Un statut ne juge que l'épingle du compte sous lequel il a été demandé.** Le compte peut changer pendant la lecture : l'état rendu est alors celui d'un autre Kernel, et il effacerait l'épingle ou durcirait le réglage du mauvais compte. Un tel état ne s'écrit nulle part et ne se montre pas : ni sa pause, ni « indisponible ». L'écran qui l'attendait offre « Réessayer », qui lit le Kernel du compte présent. iOS relève le compte avant l'appel et le relit après (`KernelVaultModel`, `KernelDepositor`). Android le vérifie dans l'épingle remise au coffre (`KernelDepositPins.of(compte) { … }`, `KernelDepositPinStore.isCurrent`) : l'écran du Kernel, la feuille et la porte sont couverts ensemble.

**Une épingle que l'appareil refuse d'écrire ne laisse pas l'ancienne en vigueur.** Ce qui fait foi devient sa version stricte : aucune clé, le code exigé à chaque ajout, et TOUS les retraits dus, ceux que l'appareil tient encore compris — les effacer laisserait dans le Kernel un message supprimé. Tant que l'appareil refuse, elle ne vit qu'en mémoire, et chaque lecture ou écriture retente de l'enregistrer ; la déconnexion l'efface aussi (iOS : `KernelDepositPinKeychain` ; Android : `KernelDepositPins`). L'ancienne quitte aussi l'appareil : au prochain lancement, aucune clé n'est épinglée et le code se demande. Seule exception, un retrait dû : il ne vit que dans cet enregistrement, qui reste donc entier jusqu'à la prochaine écriture acceptée, et l'état relu avant un ajout sans code dit s'il faut le code. iOS le fait aussi (`drop`, #26581), avec une prudence de plus : il n'efface que ce qu'il a pu lire, car un trousseau illisible un moment ne dit pas « rien d'écrit ».

**Aucun événement socket n'efface l'épingle par lui-même.** `kernel:state` ne fait qu'invalider le statut en mémoire (§ 9.1) et provoquer sa relecture ; c'est la relecture qui décide. L'appareil qui crée un coffre reçoit son propre écho `created`, parfois après avoir épinglé : il l'absorbe (`expectOwnEcho`) [lu `KernelPanelLock.swift`], et même un écho non absorbé ne détruit rien, puisque le statut relu porte le `vaultId` et l'époque de l'épingle.

**La mémoire du réglage (`setting`) survit à l'effacement des clés.** Elle ne s'efface qu'à la déconnexion du compte, ou à une ouverture où son `seal` ne s'ouvre plus sous la MK de cette ouverture : c'est alors un autre coffre (§ 7).

**Elle ne s'efface pas** : au verrouillage, à l'arrière-plan, au changement de code du coffre ou d'un dossier (CK ne change pas : la passerelle met à jour la même ligne, les clients réenveloppent la même CK [lu `finishCodeChange`]).

**À chaque ouverture**, la paire vérifiée du grant remplace l'épingle du dossier. L'ouverture est la seule source de vérité.

## 4. Approvisionnement

**Première écriture gagne, le perdant adopte.** Même intention que `ensureKeptFolderKey` [lu] ; le mécanisme d'écriture est prescrit en § 6.4, route A.

À chaque ouverture (grant du coffre, grant d'un dossier à code propre, fin de création), pour chaque dossier dont CK est en mémoire :

1. **Avant `narrowKeys`, sans réseau.** Lire `vaultId` et `epoch` dans `grant.deposit` (§ 6.3). Si `grant.deposit` manque, si son `epoch` diffère de `grant.epoch` ou si son `vaultId` est mal formé : ne rien épingler, flux du code. Appliquer la règle du réglage (§ 7). Pour chaque paire portée par le grant : preuve de § 3, puis épingle.
2. **Dossier sans paire, réglage qui n'exige pas le code.** Toujours avant `narrowKeys`, sans réseau : tirer une paire (`PrivateKey.generate()`), sceller la privée sous CK, puis **rouvrir ce qu'on vient de sceller et rejouer sur sa propre paire la preuve de § 3** : une paire qui ne la passe pas n'est jamais envoyée. Puis, en tâche détachée : `POST /me/kernel/deposit-keys`. La réponse est TOUJOURS la paire que la base porte.
   - C'est la nôtre (`publicKey` et `sealedPrivateKey` égaux, octet pour octet, à ce qu'on a envoyé) : on épingle sans rouvrir.
   - C'est celle d'un autre appareil : preuve de § 3 si CK est encore en mémoire, puis épingle ; sinon rien, la prochaine ouverture le fera.
3. **Le réglage exige le code** → l'étape 1 seulement (locale). On ne tire rien et on n'envoie rien (§ 9.3).

**L'approvisionnement ne fait jamais échouer ni attendre l'ouverture ou la garde.** Un échec de la route A (réseau, `429`, `503`) se journalise et s'arrête là : le dossier reste sur le code jusqu'à la prochaine ouverture. **On n'épingle pas après un verrouillage** : la tâche relève le compteur local du modèle au départ et n'écrit l'épingle que s'il n'a pas bougé. Pour que la promesse « une fois sur cet appareil » tienne, la fermeture d'une garde attend la tâche d'approvisionnement en vol, 3 secondes au plus, avant `lock` ; ce délai n'existe pas en mode code, où rien n'est en vol.

| Cas | Ce qui se passe |
|---|---|
| Coffre neuf | `setupFinish` ne change pas d'appel. Son grant porte `deposit.vaultId` et `deposit.epoch` : l'étape ci-dessus tourne juste après `adopt`, AVANT `refresh` [lu : `create` appelle `adopt` puis `refresh`], sans lire le statut |
| Coffre existant | Approvisionné à la prochaine ouverture par un client à jour |
| Dossier à code propre | Approvisionné à l'ouverture de SON code. Avant, pas d'épingle : l'ajout vers ce dossier demande les codes |
| Dossier `KEPT` | Approvisionné quand sa clé de dossier existe et est en mémoire |
| Deux appareils en même temps | Une seule paire est écrite (transaction, § 6.4). L'autre reçoit la gagnante et l'adopte. Les deux épingles sont égales |
| Changement de code (coffre ou dossier) | Rien. CK ne change pas, la paire et les épingles restent |
| Réglage désactivé depuis cet appareil | Dès la réussite de la route B, coffre ouvert : étapes 1 et 2 pour chaque dossier dont CK est en mémoire. Le prochain ajout ne demande pas le code |
| Destruction puis recréation | Époque + 1, même `vaultId`, même ligne `KernelVault` [lu `startSetup`]. Les lignes de clés de l'ancienne époque sont déjà effacées [lu `finishSetup`, `kernel-erase.ts`]. **Le réglage repart au défaut** : `beginErasure` ET la réactivation de `startSetup` effacent `depositRequiresCodeAt`, `depositSettingSeal`, `depositSettingVersion` (§ 6.1). Les clés épinglées s'effacent (§ 3). Code une fois dans le nouveau coffre |

**Pas de rotation de la paire dans une époque. Aucune exception.** La paire d'un dossier s'écrit une fois et ne change plus jusqu'à la destruction du coffre. Une paire servie qui ne passe pas la preuve de § 3 laisse le dossier sur le code pour le reste de l'époque : rien ne la remplace en v1. Un parcours honnête ne peut pas en produire une — l'appareil vérifie sa paire avant de l'envoyer (étape 2), CK ne change pas à un changement de code, et une époque neuve repart sans paire. Il reste le serveur malveillant ou une base abîmée : c'est de la disponibilité (§ 11.3, § 11.16). La réparation de la révision 2 (`replaces`, `depositKeyTouch`, `KERNEL_DEPOSIT_KEY_IN_USE`) est retirée : elle protégeait un cas que la vérification avant envoi ferme, et une preuve boguée sur une seule plateforme aurait fait tourner la paire à chaque ouverture.

## 5. Multi-appareil : un coffre, un code, une clé par dossier

Cinq invariants, chacun tenu par la passerelle ET vérifié par l'appareil :

1. **Un compte a UN coffre.** `startSetup` refuse `VAULT_EXISTS` s'il existe un coffre actif [lu]. Un second appareil voit `ACTIVE` + `ready` et montre le pavé du code, jamais l'assistant de création [lu `KernelVaultModel.phase`].
2. **Le second appareil ne tire jamais de MK ni de CK.** Il les reçoit scellées et les ouvre avec le code. Le même code, donc la même MK, donc les mêmes CK.
3. **Une paire de dépôt par dossier et par époque, écrite une fois.** Tout appareil la reçoit dans son grant et la prouve sous la CK du dossier. Ce qu'un appareil dépose est scellé pour cette clé unique, donc lisible par tous les appareils qui ouvrent avec le code.
4. **Un dépôt nomme sa clé.** `keyId` et `epoch` sont contrôlés à la création ET à la validation du dépôt (§ 6.4, routes C et E) contre la ligne du dossier : aucun élément ne devient `DEPOSITED` sous une clé que la base ne porte plus.
5. **Mauvais code : rien.** OPAQUE échoue, rien n'est servi, l'échelle des échecs s'applique comme aujourd'hui.

Avant sa première ouverture, un appareil n'a pas d'épingle : son premier ajout demande le code UNE fois, avec la ligne « Une fois sur cet appareil, puis plus pour ajouter. ». Ensuite il dépose sans code.

## 6. Passerelle

### 6.1 Prisma (`packages/shared/prisma/schema.prisma`)

Que des champs optionnels. Aucune donnée à migrer pour ces champs ; les index, eux, ont un préalable (ci-dessous).

| Modèle | Champ | Sens |
|---|---|---|
| `KernelVault` | `depositRequiresCodeAt DateTime?` | absent = ajout sans code permis (défaut) ; présent = code exigé depuis. **Effacé, avec les deux champs ci-dessous, par `beginErasure` et par la réactivation de `startSetup`** : la ligne du coffre survit à la destruction [lu], le réglage non |
| | `depositSettingSeal String?`, `depositSettingVersion Int?` | le réglage authentifié sous MK et son compteur |
| `KernelCategoryKey` | `depositPublicKey String?`, `depositSealedPrivateKey String?`, `depositKeyId String?` | la paire du dossier et son empreinte. Sur la ligne existante : l'effacement d'époque la couvre sans site à ajouter |
| `KernelItem` | `depositSeal String?`, `depositKeyId String?` | DEK scellée HPKE et l'empreinte visée. **`depositKeyId` présent = dépôt non converti** : c'est le discriminant de tous les filtres |
| | `depositTokenHash String?`, `depositExpiresAt DateTime?`, `depositPartSizes Int[]` | jeton de dépôt (SHA-256), échéance, octets reçus par part (créé à `partCount` zéros). Tant qu'une ligne attend sa place, `depositTokenHash` porte cette attente au lieu d'une empreinte, ajout avec code compris (§ 6.6) |
| | `depositUnreadableAt DateTime?` | un appareil ouvert n'a pas su l'ouvrir (§ 8) |

Un index `[vaultId, depositKeyId]` s'ajoute sur `KernelItem` (comptes de la boîte). Il ne se pose PAS au déploiement : les index du Kernel arrivent par la migration nommée `2026-12-06-kernel-contact-alias-friend-suggestion-indexes` (#22266) [lu], qui le porte depuis le lot 1. Elle est idempotente ; **elle se rejoue sur chaque environnement avant d'y ouvrir l'interrupteur**, base déjà migrée comprise. [non vérifié : ce qui est posé sur staging et production. Le lot 2 relève `getIndexes` sur staging et l'écrit dans son issue.] Deux unicités portent ce document : `[vaultId, clientItemId]` sur `KernelItem` (« un seul élément par identifiant » [lu `insertItem`]) et `[vaultId, category]` sur `KernelCategoryKey` (« une seule ligne de clé par dossier » [lu `schema.prisma`]). **Le lot 2 n'est pas promu sur une base où l'un de ces deux index manque.** Poser le second sur une base qui porte des doublons demande de les retirer d'abord : sur la production, c'est une migration de données, qui attend le feu vert du porteur (#9223).

`KernelItem.state` reçoit la valeur `'DEPOSITED'`. `wrappedDek` reste requis ; une ligne de dépôt non convertie y porte `""`, que personne n'ouvre et qu'aucune liste ne sert (`isSealedKey("")` est faux).

| Ligne | `state` | `depositKeyId` | `wrappedDek` |
|---|---|---|---|
| Ajout avec code, en cours | `PENDING` | absent | 80 caractères |
| Ajout avec code, gardé | `COMMITTED` | absent | 80 caractères |
| Dépôt en cours | `PENDING` | présent | `""` |
| Déposé, non converti | `DEPOSITED` | présent | `""` |
| Déposé, converti | `DEPOSITED` | absent | 80 caractères |

Toutes les lectures actuelles filtrent `state: 'COMMITTED'` [lu `kernel-kept-store.ts`, `KernelVaultService.status`] : une ligne `DEPOSITED` leur est invisible par construction.

### 6.2 Fichiers, écritures, interrupteur

`KernelVaultService.ts` fait 988 lignes : on n'y touche que le statut, le grant, les trois méthodes de la table « routes existantes » de § 6.4, dont le corps part dans `kernel-deposit-store.ts`, et les deux littéraux de `beginErasure` et de `startSetup` qui effacent le réglage (§ 6.1). Nouveaux : `services/kernel/KernelDepositService.ts`, `services/kernel/kernel-deposit-store.ts`, `routes/me/kernel-deposits.ts`, `services/kernel/kernel-deposit-notice.ts`, `utils/kernel-deposit-budget.ts`, `services/kernel/kernel-deposit-rollback.ts` et sa commande `services/kernel/kernelDepositRollbackCli.ts` (ci-dessous). Ajoutés après les audits du lot 2 : `services/kernel/kernel-room.ts` (la place, § 6.6), `services/kernel/kernel-turns.ts` (la file) et `services/kernel/kernel-deposit-gate.ts` (les index), ci-dessous. Constantes, schémas Zod et constructeurs d'AAD : `packages/shared/types/kernel-deposit.ts`.

**Toute écriture conditionnelle de ce document suit UNE règle** (`services/kernel/kernel-writes.ts` [lu]) :

1. Elle passe par **`settledWrite`** : une transaction, dont les conflits (`P2034`) se rejouent. Jamais un `updateMany` hors transaction : Prisma 6 sur MongoDB y lit les `_id` puis écrit sans refiltrer, donc deux écritures « conditionnelles » réussissent toutes les deux [lu, #22272]. [Lot 2, mesuré : sur un jeu de réplicas, le client 6.19.3 ouvre de lui-même une transaction pour un `updateMany`, et le conflit départage. La règle reste : elle ne dépend pas de ce que fait la version du client, et elle seule rejoue le conflit au lieu de le rendre en erreur.]
2. « Ce champ n'a pas de valeur » s'écrit **`unset('champ')`**. `{ champ: null }` ne trouve pas un champ ABSENT, et un champ optionnel jamais écrit est absent [lu, #22267]. « Ce champ a telle valeur » s'écrit par égalité avec la valeur LUE, jamais par « non nul ».
3. **Après l'écriture, on RELIT la ligne et on répond ce que la base porte.** Le compte rendu par l'écriture ne sert qu'à choisir le code de retour.
4. Rien à relire (ligne partie, conflits épuisés) : erreur rejouable, `503 KERNEL_UNAVAILABLE` + `Retry-After: 2`, ou l'erreur d'état qui convient (`404`, `410`). **Jamais une réponse fabriquée.**
5. **Une transaction à plusieurs écritures s'arrête à la première dont le compte est nul** : elle rend ce compte, et rien de ce qui suit n'est tenté. `settledWrite` ne rend qu'un compte ; c'est celui de l'écriture qui a décidé.
6. **Une suppression retire la LIGNE d'abord, sous condition (état et valeur lus), puis les fichiers, et seulement si le compte vaut 1.** Cela vaut pour l'abandon (route F), le retrait groupé (route I), le remplacement, le balayage et la purge du retour arrière. L'ordre inverse détruit le contenu d'une ligne qu'une autre requête vient de valider, de convertir ou de reprendre. Un arrêt entre les deux laisse des fichiers sans ligne (§ 11.14) : du chiffré sans clé, jamais un élément gardé sans contenu.

**Quelle ligne fait foi.** Une fonction unique, `depositKeyRow(vaultId, folder, epoch)`, sert TOUS les sites (statut, grant, routes A, C, E) : elle lit les lignes `KernelCategoryKey` de ce coffre, de ce dossier et de cette époque (`findMany`, `take: 2`). **Exactement une : c'est elle. Zéro ou plusieurs : le dossier n'a pas de dépôt** (`409 KERNEL_DEPOSIT_NOT_READY`, aucune paire servie, on journalise, il reste sur le code). L'unicité exigée en § 6.1 rend « plusieurs » impossible ; la règle reste, parce qu'elle échoue du bon côté si l'index venait à manquer. Une base à doublons n'a donc jamais de dépôt dans ces dossiers, et un changement de code qui n'écrirait qu'une des lignes [lu `finishCodeChange`, `findFirst`] ne peut rendre aucun dépôt inaccessible.

**Une demande de place à la fois par coffre** (`kernel-turns.ts`). Dans une passerelle, les créations d'un même coffre passent l'une après l'autre : une file pour les dépôts (route C), une autre pour les ajouts avec code, qui n'attendent donc jamais derrière des dépôts. Un tour dure cinq secondes au plus ; ensuite la demande suivante commence, et la première finit de son côté. Deux coffres ne s'attendent pas. **La file a une longueur maximale : 300 demandes sans réponse par compte**, ce qu'il peut commencer de dépôts en une heure (§ 6.6). Une demande compte dès son arrivée, avant la première lecture du coffre, et jusqu'à sa réponse, même son tour passé : une base qui ne répond plus les retient dans ces lectures, avant leur tour. Au-delà : `503 KERNEL_UNAVAILABLE` + `Retry-After: 2`, sans rien lire ni écrire (#26565). **Aucun plafond ne dépend de cette file** : elle épargne la base. Entre deux passerelles, c'est le recompte de § 6.6 qui départage.

**Interrupteur : `KERNEL_DEPOSIT_ENABLED`** (sans guillemets dans les composes, plus le gabarit `.env` de staging). **Il coupe la création de dépôts, jamais leur lecture.**

**Ouvert, il ne suffit pas : les deux index uniques de § 6.1 doivent être en place** (`kernel-deposit-gate.ts`). La passerelle les lit au démarrage. S'il en manque un, s'il est partiel, ou si la lecture échoue, les dépôts restent fermés exactement comme à `false`, et le journal du serveur nomme ce qui manque. Elle ne crée aucun index : c'est le travail de la migration nommée (#22266). Tant qu'ils manquent, elle les relit au plus une fois par minute, au fil des demandes : la migration jouée, les dépôts ouvrent sans redémarrage.

| À `false`, ou index absent | |
|---|---|
| Routes A, C, D, E | `503 KERNEL_UNAVAILABLE`, sans `Retry-After` |
| `status.deposit.available` | `false` : les appareils passent par le code |
| Grant (`deposit.keys`), listes (lignes `DEPOSITED`), routes B, F, G, H, I | **inchangés** : ce qui est déposé reste lisible, convertible, retirable |

**Déploiement.** Le lot 2 se déploie avec l'interrupteur à `false`. On ne l'ouvre que lorsque plus aucune instance d'avant le lot 2 ne sert l'environnement : une passerelle d'avant ne connaît ni l'état `DEPOSITED` ni les lignes de dépôt.

**Retour arrière.** C'est l'interrupteur, jamais l'image. Une passerelle d'avant le lot 2 fait deux dégâts. Elle filtre `COMMITTED` partout : elle cache les éléments déposés sans rien dire. Et elle prend un dépôt en cours pour un ajout avec code : son `createItem` retrouve la ligne par `[vaultId, clientItemId]` et la rend telle quelle, l'appareil envoie ses parts, son `commitItem` valide sans condition [lu] — la ligne finit `COMMITTED` avec `wrappedDek: ""`, annoncée « gardé », illisible pour toujours. On ne revient donc à une telle image qu'après ces trois pas, dans l'ordre, par `docker exec <passerelle> node dist/src/services/kernel/kernelDepositRollbackCli.js` (sous `src/`, parce que l'image ne porte que `dist/` : une commande sous `scripts/` n'y serait pas) :

1. l'interrupteur est à `false` sur l'environnement (la commande refuse de continuer sinon) : plus aucun dépôt ne se crée ni ne se valide ;
2. tous les dépôts en cours (`state: 'PENDING'`, `depositKeyId` présent) sont effacés, ligne d'abord puis parts (règle 6) — c'est la fonction du balayage, sans délai ;
3. `kernelItem.count({ OR: [{ state: 'DEPOSITED' }, { NOT: unset('depositKeyId') }] })` vaut 0. Le résultat est écrit dans l'issue.

Compte non nul : il reste des éléments déposés, qui sont des données d'utilisateur ; on ne les efface pas, on corrige en avançant. La commande sort en erreur tant que le compte n'est pas 0. Elle est livrée au lot 2 avec son témoin (§ 12).

Une passerelle d'avant l'attente de place (§ 6.6) peut aussi reprendre et valider un ajout avec code resté en attente, sans effacer cette attente. Au retour de la nouvelle, `state` fait foi : une ligne gardée n'attend rien, compte toujours dans le quota, et se rend telle quelle quand on la redemande.

### 6.3 Statut, grant, capacité

Signal de capacité du client : en-tête **`X-Kernel-Deposits: 1`**, posé par les clients à jour sur toutes leurs requêtes Kernel. Un client sans l'en-tête est « ancien ».

`GET /me/kernel` (coffre actif et prêt) sert déjà `vaultId` et `epoch` [lu]. Il gagne :

```json
"deposit": { "available": true, "requiresCode": false, "settingVersion": 2, "unconverted": 0,
  "folders": [{ "folder": "IMAGE", "keyId": "…" }] }
```

Son absence dit « serveur ancien » (même motif que `supportedFolders` [lu]). `unconverted` = nombre de lignes `DEPOSITED` à `depositKeyId` présent et `depositUnreadableAt` absent.

`categories[].itemCount` et `folders[].itemCount` : **le compte servi est le nombre de lignes que CE client recevrait**. Avec l'en-tête : `COMMITTED` + `DEPOSITED`. Sans : `COMMITTED` seul. Raison : iOS relit tant que le compte servi dépasse le nombre de lignes lues (`KernelFeed.needsListing`) [lu].

**Le grant** de `setup/finish` et de `unlock/finish` — cible coffre ET cible dossier — gagne :

```json
"deposit": { "vaultId": "…", "epoch": 3,
  "requiresCode": false, "settingSeal": "…", "settingVersion": 2,
  "keys": [{ "folder": "IMAGE", "keyId": "…", "publicKey": "…", "sealedPrivateKey": "…" }] }
```

- **`deposit.vaultId` et `deposit.epoch` sont l'unique source des AAD pendant une ouverture** (§ 2.1). Le grant d'aujourd'hui ne porte que `sessionToken`, `expiresAt`, `epoch` [lu passerelle, `KernelService.swift`, `KernelWire.kt`] : sans ce bloc, un coffre neuf n'a aucun `vaultId` à sa portée avant `refresh`.
- L'appareil exige `deposit.epoch == grant.epoch`. Le `refresh` qui suit toute ouverture [lu] compare le statut à l'épingle : un écart efface les clés (§ 3).
- Réglage jamais écrit : `requiresCode: false`, `settingSeal: null`, `settingVersion: 0`, ici comme dans la réponse de la route B (`KernelDepositSettingReply`). La clé est toujours présente ; un client traite `null` et l'absence de même (§ 7).
- `keys`, cible coffre : les paires des dossiers hérités et de `KEPT`. **La paire d'un dossier à code propre ne sort qu'à l'ouverture de CE dossier**, comme sa clé aujourd'hui [lu]. Cible dossier : la paire de ce dossier.
- Les anciens clients ignorent ces champs [lu : `ignoreUnknownKeys` côté Kotlin ; Swift ignore les clés inconnues].

### 6.4 Routes

Toutes sous `/api/v1`, `fastify.authenticate`, `sendSuccess` / `sendError`, `Cache-Control: no-store`. Code d'erreur = `KERNEL_<ERREUR>`. Jamais de 401 pour le coffre. Toute écriture conditionnelle suit la règle de § 6.2.

**A. `POST /me/kernel/deposit-keys`** — session Kernel requise (`X-Kernel-Session`), accès au dossier requis (`requireCategoryAccess` ; `KEPT` : clé du dossier prête).
Corps : `{ folder, publicKey (44), sealedPrivateKey (80) }`.
Refus : réglage « code exigé » → `403 KERNEL_DEPOSIT_CODE_REQUIRED` ; pas de ligne qui fait foi → `409 KERNEL_DEPOSIT_NOT_READY`.
- `settledWrite` sur la ligne qui fait foi, filtre `{ id, vaultId, category, epoch }` + `unset('depositPublicKey')`, pose `depositPublicKey`, `depositSealedPrivateKey`, `depositKeyId`. Première écriture gagne ; il n'y en a pas de seconde (§ 4).
- Puis, toujours : relire la ligne. Réponse 200 : `{ folder, keyId, publicKey, sealedPrivateKey, created }`, lus dans la base ; `created` = « c'est la paire du corps ». La ligne relue n'a pas de paire → `503` rejouable.

Débit : 30 par heure et par compte. Aucun événement socket.

**B. `PUT /me/kernel/deposit-setting`** — session du COFFRE requise.
Corps : `{ requiresCode, settingSeal, version, origin? }`, `version` entier de 1 à 2 147 483 647. La passerelle lit `depositSettingVersion` (absent = 0) : `version` doit lui être **strictement supérieure**, pas forcément de 1 — après une restauration de base, l'appareil connaît une version plus haute que celle servie, et « la plus haute connue + 1 » doit passer. Puis `settledWrite` sur le coffre, filtre `{ id, state: 'ACTIVE', epoch }` + `depositSettingVersion` égal à la valeur lue (absent : par `unset`).
Réponse 200, relue : `{ requiresCode, settingSeal, settingVersion }`. Version trop basse, ou condition fausse : `409 KERNEL_DEPOSIT_SETTING_CONFLICT` avec les mêmes trois champs, courants.
Effet, seulement si le mode a changé : `kernel:state` avec `reason: 'deposit-setting-changed'`, `epoch`, `origin`.

**C. `POST /me/kernel/deposits`** — authentification du COMPTE seule. Aucune session Kernel.
Corps : `{ clientItemId, folder, epoch, keyId, depositSeal (108), encryptedManifest, cipherSize, partCount }`. Mêmes validations que `createItem` pour les quatre champs communs [lu].
Réponse 200 : `{ id, state, partCount, depositToken?, depositExpiresAt? }`. **Jamais** de `wrappedDek`, de `depositSeal` ni de manifeste dans une réponse de dépôt.

| Situation | Réponse |
|---|---|
| Fonction coupée, ou index unique absent (§ 6.2) | `503 KERNEL_UNAVAILABLE`, sans `Retry-After` |
| La ligne a changé cinq fois de suite pendant la demande, l'attente a trop duré (§ 6.6), la file du compte est pleine (§ 6.2), ou les conflits d'écriture n'ont pas cessé | `503 KERNEL_UNAVAILABLE` + `Retry-After: 2` : redemander, avec le même sceau |
| Réglage « code exigé » | `403 KERNEL_DEPOSIT_CODE_REQUIRED` |
| `epoch` ≠ époque du coffre, ou `keyId` ≠ `depositKeyId` de la ligne qui fait foi | `409 KERNEL_DEPOSIT_KEY_MISMATCH` |
| Dossier sans paire, ou `KEPT` pas prêt | `409 KERNEL_DEPOSIT_NOT_READY` |
| Coffre en pause après des échecs, au début de la demande ou au moment d'accepter | `423 KERNEL_LOCKED` |
| Pas de coffre / détruit | `404 KERNEL_NO_VAULT` / `410 KERNEL_VAULT_DESTROYED` |
| Plafonds de § 6.6 | `429 KERNEL_DEPOSIT_BUDGET_EXCEEDED` + `Retry-After` (budget de jetons, ou vingt dépôts en cours), `409 KERNEL_DEPOSIT_INBOX_FULL` (boîte), ou `409 KERNEL_QUOTA_EXCEEDED` (quota) |
| `clientItemId` neuf | crée `PENDING`, rend un jeton. La ligne naît avec un `_id` tiré d'avance et son `storageKey` (`kernel/<vaultId>/<id>`) dans la MÊME écriture — jamais en deux temps comme `createItem` aujourd'hui [lu], où une panne entre les deux laisse un `storageKey` vide. Deux créations simultanées : l'unicité tranche, le perdant relit la gagnante et retombe sur une ligne ci-dessous |
| Existe, dépôt en cours, **même** `depositSeal` (chaîne égale) | même élément, jeton NEUF (écriture conditionnelle sur l'empreinte lue : l'ancien meurt), les parts déjà écrites restent. Un `storageKey` vide y est réparé. **Jeton expiré** : l'élément reprend une place parmi les dépôts en cours et dans la boîte ; refusé, il redevient tel qu'il était, parts comprises, et reprendra. **Une demande plus récente a pris le jeton pendant que celle-ci attendait** : `409 KERNEL_DEPOSIT_IN_PROGRESS`, un jeton rendu ne meurt pas sous une demande plus ancienne |
| Existe, dépôt en cours, autre `depositSeal`, jeton encore valide | `409 KERNEL_DEPOSIT_IN_PROGRESS`. L'appareil passe par le code, et `createItem` remplace la ligne (§ 7) |
| Existe, dépôt en cours, autre `depositSeal`, jeton expiré, ou ligne qui attend sa place depuis plus de dix secondes | **remplacement** (ci-dessous), jeton neuf |
| Existe, ajout avec code en cours (`PENDING`, `depositKeyId` absent) | `409 KERNEL_DEPOSIT_IN_PROGRESS`. **La ligne n'est jamais touchée par un dépôt.** L'appareil reprend par le code (§ 7) |
| Existe, `DEPOSITED` ou `COMMITTED`, même dossier | `200 { id, state }` sans jeton : déjà gardé |
| Existe, autre dossier | `400 KERNEL_INVALID_INPUT` |

**Le remplacement d'une ligne de dépôt en cours.** L'ancienne ligne ne s'efface qu'au moment où la nouvelle est acceptée, dans la même transaction (#26565).

1. *Écrire la nouvelle ligne, en attente* (§ 6.6). Elle a un `_id` neuf, tiré d'avance, donc un préfixe de stockage neuf, et son `storageKey` est posé dans la même écriture. L'ancienne garde le `clientItemId`, que l'index unique ne laisse porter qu'à une ligne ; la nouvelle porte un identifiant provisoire (`attente:<_id>`) qu'aucun appareil ne peut demander : un `clientItemId` n'a pas de deux-points.
2. *Attendre sa place*, comme toute création. L'ancienne ne compte pas contre elle.
3. *Accepter, dans UNE transaction* : relire que la nouvelle attend toujours ; supprimer l'ancienne (filtre `{ id, vaultId, state: 'PENDING', depositSeal: <la chaîne lue> }`) ; puis donner à la nouvelle son `clientItemId` et l'empreinte de son jeton. Suppression au compte nul : la transaction s'arrête là (§ 6.2, règle 5), la nouvelle ligne est retirée, et on relit pour répondre selon la table.
4. *Après la transaction seulement*, retirer les parts de l'ancienne ligne (règle 6). Un échec ici va au journal du serveur : l'élément est accepté.

Pour la route C, le filtre porte EN PLUS `depositTokenHash` et `depositExpiresAt` lus : une reprise au même sceau, passée entre la lecture et l'acceptation, garde sa ligne et son jeton.

**Refusée, ou arrêtée en chemin, la nouvelle ligne n'a rien coûté** : l'ancienne garde ses parts et son jeton, et se finit ou se reprend au même sceau sans rien renvoyer. Une ligne restée en attente ne se trouve par aucun appareil et part au balayage.

Conséquences voulues : une fois la nouvelle acceptée, l'ancien écrivain, qui tient l'ancien `id` et l'ancien jeton, ne trouve plus rien ; une écriture en vol ne peut pas se poser sous le nouveau préfixe ; un élément validé ne mêle jamais deux DEK.

Un seul écrivain vivant par élément. Le client garde le `depositSeal` qu'il a calculé à côté de la DEK, en mémoire, pour ses nouveaux essais (HPKE est aléatoire : resceller donne un autre sceau).

**Un `_id` ne porte qu'UNE DEK, pour toujours.** Une reprise au même sceau garde la ligne ; tout autre sceau, et toute reprise par le code, crée une ligne neuve, donc un `_id` et un préfixe neufs. Et un `_id` supprimé ne revient jamais. La route D s'appuie sur ces deux faits.

**`clientItemId` d'un dépôt = UUID tiré au hasard sur l'appareil**, comme aujourd'hui [lu `KernelVaultModel+Items.swift`, `KernelKeptDraft.swift:95`, `KernelFeed.kt`]. Un identifiant dérivé d'une donnée publique y est interdit : la réponse « déjà gardé » deviendrait un oracle de présence dans le coffre.

**D. `PUT /me/kernel/deposits/:id/parts/:n`**, **E. `POST /me/kernel/deposits/:id/commit`**, **F. `DELETE /me/kernel/deposits/:id`** — authentification du compte + en-tête **`X-Kernel-Deposit: <depositToken>`**.

**Deux conditions, toujours les deux** : l'élément appartient au coffre du compte authentifié (recherche par `{ id, vaultId: <coffre de l'appelant> }`, jamais par `id` seul), ET l'empreinte du jeton est celle de la ligne (comparaison en temps constant). Un jeton présenté sous un autre compte ne trouve rien.

Le jeton : 32 octets aléatoires en base64url, rendu une fois, gardé en SHA-256 sur l'élément. Il vaut 15 minutes, repoussées à chaque part acceptée. Il n'a pas d'autre échéance : D et E relisent l'état à chaque appel, c'est cela qui le borne. Il n'autorise QUE : écrire les parts de CET élément tant qu'il est un dépôt en cours, le valider, l'abandonner. Il ne lit rien, ne liste rien, ne retire rien de validé. La validation le tue.

**D et E relisent l'état à chaque appel** : coffre `ACTIVE`, époque du coffre égale à celle de la ligne, réglage qui n'exige pas le code, fonction ouverte. Sinon les refus de la route C (`410`, `409 KERNEL_DEPOSIT_KEY_MISMATCH`, `403 KERNEL_DEPOSIT_CODE_REQUIRED`, `503`). Un jeton obtenu avant l'activation du réglage, ou avant une destruction, n'écrit et ne valide plus rien.

- **D.** Mêmes bornes que les parts actuelles (8 Mio, `n < partCount`). En trois temps.
  1. *Réserver*, avant d'écrire le fichier : `settledWrite`, filtre `{ id, vaultId, state: 'PENDING', depositTokenHash, depositPartSizes: <tableau lu> }`, plus un `depositExpiresAt` encore à venir (une part ne ranime pas un jeton expiré) ; pose `depositPartSizes[n]` = octets reçus et repousse `depositExpiresAt`. **La somme des parts reçues ne dépasse jamais `cipherSize`**, le palier gardé par la ligne : dépassement → `400 KERNEL_INVALID_INPUT`. Compte nul : la ligne a bougé, on relit et on recommence ; essais épuisés → `503` rejouable.
  2. *Écrire* le fichier sous `kernel/<vaultId>/<id>/<n>`.
  3. *Une seule question après l'écriture* : existe-t-il encore une ligne `KernelItem` de cet `_id` dans ce coffre ? **Oui → `200 { part }`, et le fichier reste, quels que soient l'état de la ligne et son jeton.** Non → le fichier est retiré, `403 KERNEL_DEPOSIT_TOKEN_INVALID`.

  **Il n'y a aucun plafond du nombre d'écritures d'une part.** Renvoyer une part l'écrase : la place prise ne grandit pas, les octets restent bornés par le palier, le débit par le limiteur global de la passerelle (300 requêtes par minute et par adresse, Redis, ouvert quand Redis est muet) [lu `registerGlobalRateLimiter`] — comme la route de parts sous session, qui n'en a pas non plus [lu].

  Pourquoi le temps 3 ne regarde ni l'état ni le jeton (C1). La clé de stockage ne dépend que de l'`_id`. Un envoi lent peut finir APRÈS son propre rejeu et après la validation : la ligne est alors `DEPOSITED`, son jeton effacé. Retirer le fichier à ce moment-là détruirait la part d'un élément annoncé « gardé ». Or une écriture en retard sous un `_id` vivant est la même part, sous la même DEK : l'écraser ne coûte rien. Le seul fichier à retirer est celui d'un `_id` qui n'existe plus — élément remplacé, abandonné, balayé ou effacé — et celui-là ne reviendra pas.
- **E.** Toutes les parts présentes, sinon `400 KERNEL_INVALID_INPUT`. La ligne de clé qui fait foi porte le `depositKeyId` de l'élément, sinon `409 KERNEL_DEPOSIT_KEY_MISMATCH` (une lecture suffit : la paire ne change pas dans une époque, § 4). Chercher les parts peut durer : coffre, époque, réglage et jeton se relisent ensuite, juste avant de garder. Puis UNE écriture conditionnelle : passer l'élément à `DEPOSITED`, filtre `{ id, vaultId, epoch, state: 'PENDING', depositTokenHash }`, poser `committedAt`, effacer le jeton. Réponse relue : `{ id, state }`. Aucun événement socket, aucune notification. Si la réponse se perd, le jeton est mort : l'appareil rappelle la route C, qui répond « déjà gardé ».
- **F.** Dépôt en cours seulement. La ligne d'abord, sous condition (`{ id, vaultId, state: 'PENDING', depositTokenHash }`) ; les parts ensuite, si le compte vaut 1 (§ 6.2, règle 6).
- Jeton absent, faux, expiré, d'un autre coffre, ou ligne qui n'est plus un dépôt en cours : `403 KERNEL_DEPOSIT_TOKEN_INVALID`.

**G. `POST /me/kernel/deposits/convert`** — session requise, accès au dossier de chaque élément.
Corps : `{ items: [{ id, wrappedDek (80) }], unreadable: [id] }`, 100 au plus de chaque. Par élément, `settledWrite`, filtre `{ id, vaultId, epoch, state: 'DEPOSITED', depositKeyId: <valeur lue> }` : pose `wrappedDek`, efface `depositSeal`, `depositKeyId`, `depositUnreadableAt`. L'état reste `DEPOSITED`. `unreadable` : pose `depositUnreadableAt` sur les lignes encore non converties.
Réponse relue : `{ converted: [id…], already: [id…] }`. `already` = converti par un autre appareil, dont l'enveloppe est restée (les deux valent).

**H. `GET /me/kernel/deposits/unconverted?limit=100&after=<id>`** — session requise.
Les dépôts non convertis des dossiers que la session peut ouvrir, par `_id` croissant, strictement après `after` : `[{ id, folder, clientItemId, depositSeal, depositKeyId, unreadable }]`. Rien d'autre (ni manifeste, ni taille). Une page vide dit « plus rien pour cette session » ; c'est le seul signal d'arrêt (§ 8).

**I. `POST /me/kernel/deposits/discard`** — session requise, accès au dossier de chaque élément.
Corps : `{ ids }`, 100 au plus. Ne retire QUE des lignes `DEPOSITED` non converties ET marquées illisibles. La ligne d'abord, sous condition (`{ id, vaultId, epoch, state: 'DEPOSITED', depositKeyId: <valeur lue> }` + `depositUnreadableAt` présent) ; les parts ensuite, si le compte vaut 1 : un élément qu'un autre appareil convertit entre la lecture et l'effacement garde sa ligne ET son contenu. Réponse : `{ discarded: [id…] }`.

**Routes existantes face à une ligne de dépôt.** Le parcours du code ne change ni ses appels ni leurs corps. Ce qui change est ce que la passerelle fait quand ces appels rencontrent une ligne née d'un dépôt. Règle d'ensemble : **le code gagne toujours sur le dépôt, et jamais l'inverse.**

| Appel (sous session) | Ligne trouvée | Ce que fait la passerelle |
|---|---|---|
| `POST /me/kernel/items` (`createItem`) | Aucune, ou ajout avec code (`PENDING` ou `COMMITTED`) | Inchangé pour l'appareil. Une ligne neuve attend sa place (§ 6.6). Redemandée pendant ce temps, elle rejoint la même décision ; après dix secondes, elle est retirée et une neuve la remplace. Refus : `409 KERNEL_QUOTA_EXCEEDED`, ou `503 KERNEL_UNAVAILABLE` + `Retry-After: 2` |
| | **Dépôt en cours** | **Remplacement**, comme ci-dessus : une ligne de session est créée en attente, et la ligne du dépôt ne s'efface qu'avec son acceptation. Elle porte le `wrappedDek`, le manifeste, la taille et le nombre de parts REÇUS, un `_id` tiré d'avance et son `storageKey`. Réponse identique à une création : `{ id (neuf), state: "PENDING", partCount, wrappedDek }`. Compte nul → relire : devenue `DEPOSITED` entre-temps → ligne suivante |
| | **`DEPOSITED`**, même dossier | Aucune écriture. « Déjà gardé ». Client à jour (en-tête présent) : `{ id, state: "DEPOSITED", partCount, wrappedDek: "" }`. Client sans l'en-tête : `{ id, state: "COMMITTED", partCount, wrappedDek: "" }` — le seul mot que ce client lit comme « rien à envoyer » [lu : `isCommitted = state == "COMMITTED"`, et aucun client n'ouvre `wrappedDek` d'une ligne validée]. La ligne reste `DEPOSITED` en base |
| | Autre dossier | `400 KERNEL_INVALID_INPUT`, inchangé |
| `PUT /me/kernel/items/:id/parts/:n` (`itemForWrite`) | Ajout avec code `PENDING` | Inchangé |
| | Toute ligne à `depositKeyId` présent, ou `DEPOSITED` | `400 KERNEL_INVALID_INPUT`. Une session n'écrit jamais dans le préfixe d'un dépôt |
| `POST /me/kernel/items/:id/commit` (`commitItem`) | `COMMITTED` | Rendue telle quelle, inchangé |
| | `PENDING` | **Écriture conditionnelle** : `isSealedKey(wrappedDek)` vrai sur la ligne lue, puis `settledWrite`, filtre `{ id, vaultId, epoch, state: 'PENDING', wrappedDek: <valeur lue> }` + `unset('depositKeyId')`. L'attente de place, s'il en reste une, est effacée dans la même écriture. Réponse relue. Aujourd'hui l'écriture est inconditionnelle et validerait n'importe quelle ligne non validée [lu] |
| | **`DEPOSITED`**, ou dépôt en cours | `400 KERNEL_INVALID_INPUT`, ligne intacte. **`DEPOSITED` ne devient jamais `COMMITTED`** |
| `DELETE /me/kernel/items/:id` | Toute ligne du coffre et de l'époque | Inchangé : retire sous session, quel que soit l'état [lu `itemOf`] |
| `GET /me/kernel/items`, `…/items/:id`, `…/parts/:n` | | Avec l'en-tête `X-Kernel-Deposits: 1` : servent aussi les lignes `DEPOSITED`. Sans : `COMMITTED` seul, comme aujourd'hui |

Une ligne déposée servie par une liste porte `origin: "deposit"`, et soit `depositSeal` + `depositKeyId` + `unreadable` (sans `wrappedDek`), soit `wrappedDek` (convertie).

Après toute route ajoutée : `npm run route-manifest:generate` (Node ≥ 22.19), puis `api-endpoints:generate`, `ios-endpoints:generate`, `android-endpoints:generate`. Le lot passerelle livre les trois catalogues : les clients n'écrivent aucun chemin à la main.

### 6.5 Anciens clients

- Ils n'appellent aucune route nouvelle.
- Ils ne reçoivent **jamais** une ligne `DEPOSITED` dans une liste : filtre d'état, plus un second verrou dans le sérialiseur de page (une ligne non `COMMITTED` ne sort que si la requête porte l'en-tête). Leur compte servi exclut ces lignes : pas de relecture sans fin, pas de ligne muette.
- S'ils rejouent un `clientItemId` déjà déposé (application rétrogradée), `createItem` leur répond « déjà gardé » dans leur vocabulaire (§ 6.4) : ni échec sans fin, ni seconde copie.
- **On le leur dit.** Quand un client sans l'en-tête ouvre le coffre (`unlock/finish`, cible coffre) et que l'époque contient au moins une ligne `DEPOSITED`, la passerelle crée une notification `system` (`systemType: 'feature'`), dans la langue du destinataire (`recipientLanguage`), au plus une par compte et par 24 h (`SET NX EX 86400` ; Redis absent → mémoire du processus : on préfère dire deux fois que jamais). Texte en § 10. [supposé : les natifs livrés affichent une notification `system` avec son texte. Témoin : recette sur une version livrée. Si elle ne l'affiche pas, le lot passerelle n'est pas promu et le même texte part par le courriel d'alerte Kernel.]
- `kernel:state` avec la raison nouvelle : un ancien client verrouille puis relit l'état [lu `KernelPanelLock.swift`, `stateChanged` : `reason` est une chaîne, toute raison qui n'est pas son propre écho verrouille]. C'est voulu : le réglage est un réglage de sécurité, comme le code. L'approvisionnement des clés, la conversion et le retrait groupé n'émettent RIEN.

### 6.6 Plafonds (`KERNEL_DEPOSIT_LIMITS`, `packages/shared/types/kernel-deposit.ts`)

Le serveur ne voit que du chiffré. La ligne ne garde que le PALIER de la taille déclarée (`kernelSizeBucket` [lu]) : tout se compte en paliers, et **ce sont les octets réellement reçus que la route D borne par ce palier**. On ne peut pas déclarer 28 octets et en envoyer 8 Mio.

| Plafond | Valeur | Refus |
|---|---|---|
| Jetons de dépôt émis par compte : création, reprise au même sceau, remplacement | 300 par heure, 1 000 par jour. Une demande paie UN jeton, une fois sa place entrevue, quel que soit le nombre de relectures ; refusée avant d'écrire, elle ne paie rien. Le jour n'est débité que si l'heure accepte | `429 KERNEL_DEPOSIT_BUDGET_EXCEEDED` + `Retry-After` |
| Dépôts en cours en même temps par coffre, tant que leur jeton vit | 20 | `429 KERNEL_DEPOSIT_BUDGET_EXCEEDED` + `Retry-After` : les secondes avant la première échéance parmi les vingt |
| Boîte : dépôts qu'aucune ouverture n'a encore vus (`depositKeyId` présent, `depositUnreadableAt` absent), **dépôts en cours compris, à leur taille déclarée, jeton expiré ou non, jusqu'à leur balayage** : sans eux, vingt déclarations de 4 Gio sans un octet empliraient le quota, qui ferme aussi le parcours du code | 200 éléments et 4 Gio par coffre | `409 KERNEL_DEPOSIT_INBOX_FULL` |
| Octets reçus par élément | le palier de `cipherSize` | `400` |
| Quota total du coffre | `KERNEL_VAULT_QUOTA` (`services/kernel/kernel-quota.ts`, lot 0) : 10 000 éléments et 20 Gio par coffre et par époque, ajouts en cours et illisibles compris. **Pour un ajout avec code, les dépôts en cours ne comptent pas** : le propriétaire ne les voit nulle part et ne peut pas les retirer. Gardés ensuite, ils peuvent porter le coffre au-delà du quota, au plus de ce qu'admet la boîte. **#21490 ne donne aucun chiffre : ces deux valeurs sont à confirmer par le porteur.** Il se RECALCULE à chaque création depuis les lignes, jamais dans un compteur : une ligne effacée rend sa place d'elle-même. Un remplacement ne compte que la DIFFÉRENCE (aucun élément de plus, les octets neufs moins les anciens) : dans un coffre plein, le code reprend encore un dépôt coupé | `409 KERNEL_QUOTA_EXCEEDED` |

**Ce qui compte, et où.** Tout se lit sur les lignes de l'époque, au moment de créer. Rien n'est tenu à jour à côté.

| Ligne | 20 en cours | Boîte | Quota d'un dépôt | Quota d'un ajout avec code |
|---|---|---|---|---|
| Dépôt en cours, jeton vivant | oui | oui | oui | non |
| Dépôt en cours, jeton expiré | non | oui | oui | non |
| Déposé, qu'aucune ouverture n'a vu | non | oui | oui | oui |
| Déposé, converti ou marqué illisible | non | non | oui | oui |
| Ajout avec code, en cours ou gardé | non | non | oui | oui |

**La place se compte deux fois, et s'attend** (`kernel-room.ts`). Compter puis écrire laisserait deux demandes simultanées se croire chacune la dernière. Vaut pour la route C et pour `createItem` :

1. *Compter.* Ce qui ne tiendrait pas à côté de ce qui est admis est refusé, sans rien écrire. Si seules des lignes en attente prennent la place, on attend leur décision. **Un ajout avec code saute ce premier compte** (#26563) : il n'a aucun jeton à payer, et le recompte de l'étape 3 décide seul. Il ne le fait que devancé par d'autres lignes, donc près du plafond : il attend alors sa place avant de réécrire.
2. *Écrire la ligne EN ATTENTE.* `depositTokenHash` porte `attente:<date en millisecondes>:<empreinte du jeton, ou identifiant de la ligne>`. Ce n'est l'empreinte d'aucun jeton : la ligne n'ouvre rien, et l'appareil n'a encore reçu aucune réponse.
3. *Recompter, elle comprise*, et relire que le coffre accepte encore cette ligne (état, époque, et pour un dépôt le réglage et la pause). Tout tient : elle est admise, l'attente laisse place à l'empreinte du jeton, ou à rien pour un ajout avec code. La dernière admise a donc vu toutes les autres.

**Seul ce qui est admis fait refuser** : une ligne en attente peut se retirer l'instant d'après. Entre lignes en attente, l'ordre des `_id` départage, le même pour toutes les passerelles. Une ligne qui tient dans cet ordre attend la décision des autres ; une ligne devancée se retire et redemande. Une place libre trouve donc preneur. Chacune des deux attentes, avant d'écrire puis après, relit à intervalles croissants, onze fois au plus, soit environ trois secondes. **« Plein » ne se dit que si ce qui est admis remplit le plafond** : une place que des lignes en attente occupent encore après ces trois secondes se répond `503 KERNEL_UNAVAILABLE` + `Retry-After: 2`, et la demande recommence (#26564).

**Le refus rendu est toujours celui d'origine.** Le retrait d'une ligne refusée peut échouer à son tour ; cette panne va au journal du serveur. La ligne restée n'ouvre rien, cesse de compter au bout de vingt secondes, et le balayage l'efface.

**L'attente est datée, parce qu'une demande peut s'arrêter en chemin.** Après dix secondes, sa ligne ne s'admet plus. La redemander ouvre une attente neuve : sur la même ligne pour un dépôt au même sceau, sur une ligne neuve sinon. Après vingt, elle ne compte plus dans aucun plafond ; l'écart laisse finir une admission commencée à temps. Le balayage l'efface ensuite comme tout ajout en cours. Une ligne gardée n'attend jamais, quoi que porte encore son `depositTokenHash`.

**Rien n'écrit la ligne du coffre** : créer un élément n'entre jamais en conflit avec l'ouvrir.

**La boîte se vide à TOUTE ouverture** (§ 8), pas seulement quand une liste est lue. Un dépôt marqué illisible par un appareil ouvert a été vu : il sort de la boîte, reste dans le quota, et se retire d'un geste. C'est ce qui borne ce qu'un voleur de jeton de compte peut poser : au pire 200 éléments illisibles entre deux ouvertures et 1 000 par jour, jusqu'au quota, effacés en une action.

**Aucun plafond de dépôt n'enferme l'utilisateur.** Tout refus de ce tableau, quota excepté, mène au flux du code (§ 7), qui n'est soumis à aucun d'eux. Le quota, lui, vaut pour les deux chemins : un coffre plein se vide, il ne se contourne pas, et l'appareil le dit au lieu de demander le code. Pour les autres : qui tient les plafonds avec un jeton de compte volé n'empêche pas d'ajouter, il fait seulement redemander le code. Le budget horaire dépasse un partage entier (100 fichiers [lu `ShareLimits.maxFiles`]), reprises comprises : un geste légitime ne le rencontre pas.

Les seaux de débit suivent `utils/contact-identifier-budget.ts` (`createCustomRateLimiter`, Redis puis mémoire du processus) [lu]. Ce sont des bornes de RESSOURCE : Redis muet ne laisse pas passer sans compter (doctrine #21946).

**Balayage.** Un dépôt en cours dont le jeton a expiré depuis 1 heure est effacé ; un ajout avec code resté `PENDING` l'est après 24 h, comme le prévoit `sweep()`. Or `sweep()` n'a AUCUN appelant aujourd'hui [lu, relevé le 2026-12-24], et tel qu'il est écrit il lit jusqu'à 500 lignes, retire leurs fichiers, puis supprime chaque ligne SANS condition [lu] : un élément validé, ou un dépôt dont le jeton est renouvelé, entre la lecture et l'effacement serait détruit. **Le lot 0 le planifie ET le corrige** selon la règle 6 de § 6.2 : la ligne d'abord, sous condition (`state: 'PENDING'` ; pour un dépôt, en plus, `depositTokenHash` égal à l'empreinte lue), les fichiers ensuite si le compte vaut 1. **Il précède le lot passerelle partout, staging compris** (§ 13). Aucune règle de ce document ne compte sur le balayage pour débloquer un utilisateur : il ne fait que rendre de la place.

[Fait au lot 0 : la méthode `sweep()` est retirée. `sweepKernel` (`services/kernel/kernel-sweep.ts`) la remplace, appelée toutes les heures par `KernelSweepJob` (`jobs/kernel-sweep.ts`) ; `erasePendingItem` y porte la règle 6 et sert aussi la route F et le retour arrière. La destruction interrompue n'y est plus : `KernelEraseResumeJob` la reprend déjà et l'annonce, un second chemin l'aurait close sans prévenir personne.]

Rien de sensible dans les journaux : ni jeton, ni `depositSeal`, ni manifeste. Identifiants seulement.

## 7. Le réglage « Demander le code à chaque ajout »

| Question | Réponse |
|---|---|
| Où vit-il ? | Sur le coffre, côté serveur (`depositRequiresCodeAt`), plus sa forme authentifiée (`settingSeal` sous MK), plus sa mémoire sur chaque appareil (`setting` de l'épingle) |
| Défaut | **Désactivé** (ajout sans code), pour les coffres neufs ET existants. Un coffre dont le réglage n'a jamais été touché n'a pas de sceau : `ALLOWED`, version 0 |
| Qui le fait respecter ? | Le serveur refuse le dépôt sans session, à la création ET à chaque part et à la validation (`403 KERNEL_DEPOSIT_CODE_REQUIRED`). L'appareil aussi, d'après sa mémoire |
| Qui le change ? | Un appareil dont le coffre est OUVERT (MK en mémoire) : route B, version = la plus haute connue (mémoire ou statut) + 1 |
| Synchronisation | `kernel:state` `deposit-setting-changed`. L'appareil qui a agi absorbe son écho (`expectOwnEcho`). Les autres verrouillent et relisent |

**Contre un serveur qui le bascule en silence — le plus strict gagne :**

```
exigeLeCode = mémoire.requiresCode OU statut.deposit.requiresCode
```

- **Durcir** s'applique tout de suite, sans preuve : un statut ou un grant qui dit « code exigé », ou un `403 KERNEL_DEPOSIT_CODE_REQUIRED`, pose `mémoire.requiresCode = true`. Au pire on tape le code.
- **Relâcher ne se fait qu'à une ouverture, et seulement par un sceau.** Une mémoire durcie ne se relâche jamais sur une simple valeur servie.
- Quand la règle ci-dessous conclut « code exigé » et que « `M` reste », `M` garde son sceau et sa version et reçoit `requiresCode = true` : sans cela, l'ajout suivant, coffre fermé, repartirait sans code. Le prochain sceau valide le relâche (règle 1).

**La règle à l'ouverture** (MK en mémoire, `G` = `grant.deposit`, `M` = `setting` de l'épingle) :

1. `M.seal` existe et **s'ouvre sous MK** : c'est le même coffre que celui dont on se souvient. Son clair donne `(vaultId, epoch, version, mode)` mémorisés.
   - `G.vaultId` ou `G.epoch` diffèrent de ce clair : le serveur présente le même coffre sous un autre nom ou une autre époque. **Code exigé, rien n'est épinglé, rien n'est approvisionné**, on journalise. `M` reste.
   - Sinon `G.settingSeal` doit s'ouvrir sous MK, porter le `vaultId` et l'`epoch` de `G`, et une `version` ≥ celle mémorisée. Oui : `M` prend ce sceau, sa version et son mode. À version égale et modes différents, le plus strict gagne — on compare les modes écrits DANS les deux sceaux, jamais `M.requiresCode` : un durcissement passager, posé sans sceau, se relâche donc ici. Non — sceau absent, illisible, d'un autre coffre, ou de version plus basse : **code exigé**, `M` reste.
2. `M.seal` existe et **ne s'ouvre pas sous MK** : c'est un autre coffre (recréé, donc une MK neuve [lu : `create` tire une MK au hasard]). `M` est effacée, on passe à 3.
3. Pas de `M.seal` :
   - `G.settingSeal` présent : il doit s'ouvrir sous MK et porter le `vaultId` et l'`epoch` de `G`. Oui → `M` le prend. Non → code exigé.
   - `G.settingSeal` absent et `M.requiresCode` faux (ou pas de `M`) : `ALLOWED`, version 0.
   - `G.settingSeal` absent et `M.requiresCode` vrai : code exigé. L'utilisateur en sort en désactivant le réglage, ce qui écrit un sceau.

Ce que la règle ferme : un serveur qui émet `destroyed`, ou qui sert un autre `vaultId` ou une autre époque, pour faire oublier « code exigé » puis omettre le sceau. La mémoire survit à l'effacement des clés, et elle se reconnaît à la CLÉ du coffre (son sceau s'ouvre ou non sous MK), pas au nom que le serveur donne au coffre. Aucune valeur dérivée de MK n'est gardée sur l'appareil : seulement un sceau que le serveur connaît déjà. Ce que la règle ne ferme pas est en § 11.5.

Conflit sur la route B (`409`) : l'appareil vérifie le sceau courant rendu, comme ci-dessus, met `M` à jour et montre l'état réel. Il ne réessaie pas seul.

**Pas de réglage écrit sous un coffre renommé** (corrigé après l'audit du 2026-12-24). Quand la règle 1 a conclu « rien n'est épinglé », la route B ne part pas : aucun réglage ne se scelle sous un nom que l'appareil n'a pas vérifié. Un accord qui ne se tient pas (`vaultId` mal formé, époque différente de celle du grant) efface aussi les clés déjà épinglées ; un accord SANS `deposit`, celui d'un serveur ancien, n'y touche pas. Et une réponse ne se juge que sur l'épingle qu'elle a lue : un statut demandé avant qu'une ouverture n'épingle un autre coffre ne l'efface pas, une mémoire du réglage changée pendant l'ouverture ne se relâche pas.

| Repli | Ce que fait l'appareil |
|---|---|
| **Un élément du lot, pas encore gardé, a été commencé avec le code** (provenance « session », § 9.1) | Flux du code pour le lot, avant toute autre règle |
| Pas de clé épinglée (appareil jamais ouvert, ou clés effacées) | Flux du code, avec la ligne « Une fois sur cet appareil… ». L'ouverture approvisionne et épingle |
| `status.deposit` absent (serveur ancien) ou `available: false` (fonction coupée) | Flux du code, comme aujourd'hui, sans la ligne |
| Statut illisible (hors ligne, délai) et aucun statut en mémoire | Flux du code, comme aujourd'hui |
| Époque ou `vaultId` servis ≠ épingle | Clés effacées, flux du code |
| `keyId` servi ≠ empreinte de la clé épinglée | Pas de dépôt, flux du code ; l'ouverture tranche |
| `403 KERNEL_DEPOSIT_CODE_REQUIRED` | Mémoire durcie, puis la ligne par défaut |
| `403 KERNEL_DEPOSIT_TOKEN_INVALID` | Rappeler la route C avec le même sceau, UNE fois par élément et par essai. « Déjà gardé » → terminé. Jeton neuf → renvoyer les parts. Second `TOKEN_INVALID` dans le même essai, ou toute autre réponse → la ligne par défaut |
| **Par défaut : tout autre refus du serveur.** Toute réponse d'une route de dépôt qui n'est pas un succès : tout `4xx` — `400`, `404`, `409` (`KEY_MISMATCH`, `NOT_READY`, `INBOX_FULL`, `IN_PROGRESS`), `410`, `423`, `429` — et tout `5xx`, `503` compris | **Flux du code.** Ce qui n'est pas encore gardé du lot est aussitôt présenté dans la feuille du code, sans message d'erreur, et le reste du lot n'essaie plus le dépôt. `createItem` y rencontre la ligne du dépôt et la remplace (§ 6.4) |
| Panne de réseau (pas de réponse, délai dépassé) | Ce n'est pas un refus : l'envoi s'arrête et propose « Réessayer », comme aujourd'hui. Le nouvel essai rappelle la route C avec le même sceau et renvoie les parts |

**Aucun refus n'est sans sortie (C3).** Un refus que ce tableau ne nomme pas tombe sur la ligne par défaut, donc sur le code, et le code gagne toujours sur le dépôt (§ 6.4) : un élément que le dépôt ne sait pas finir se garde par le parcours d'aujourd'hui. Un `401` du compte n'est pas un refus du Kernel ; il suit son chemin d'aujourd'hui.

Quand un élément commencé SANS code retombe sur le flux du code (réglage activé entre-temps, boîte pleine, budget atteint, parts refusées, fonction coupée), `createItem` rencontre sa ligne de dépôt et la remplace (§ 6.4) : l'élément finit `COMMITTED`, lisible, sous CK. S'il était déjà `DEPOSITED`, la réponse dit « déjà gardé » et l'appareil s'arrête là : **`state` ∈ { `COMMITTED`, `DEPOSITED` } veut dire « gardé, rien à envoyer »** pour un client à jour, dans les deux parcours.

## 8. Lire, convertir, nettoyer

À l'ouverture, l'appareil garde en mémoire la clé privée de dépôt de chaque dossier ouvert, à côté de CK. Même durée de vie, exactement : elle s'efface partout où CK s'efface — `forgetKeys`, `narrowKeys` ET `closeCategories`, qui referme seul un dossier à code propre une minute après qu'on l'a quitté [lu `expireCategoryGrace`]. Sur Android : `KernelVault.forgetKeys`, `narrowKeys`, `closeCategories` et `KernelKeyRing.closeCategories`. Un témoin garde l'invariant : les dossiers dont la clé privée de dépôt est en mémoire sont toujours un sous-ensemble de ceux dont CK l'est.

Pour une ligne `origin: "deposit"` :

- avec `depositSeal` : vérifier `depositKeyId` == empreinte de la paire vérifiée, reconstruire l'AAD (`vaultId` et `epoch` de `grant.deposit`, `folder` = dossier de la ligne, `clientItemId`, `keyId`), `open` → DEK ;
- avec `wrappedDek` : ouvrir sous CK avec l'AAD `dek-deposited:<clientItemId>:v1`.

Puis manifeste et parts comme aujourd'hui.

Une ligne déposée qui ne s'ouvre pas n'est PAS jetée en silence : elle s'affiche « Ajout illisible », sans contenu. (Les lignes `COMMITTED` gardent le comportement actuel.)

**Mention.** Le détail d'un élément déposé dit « Ajouté sans code ». Pas sur la grille. Elle est utile : le mode base n'authentifie pas le déposant, donc le serveur peut forger un dépôt (§ 11). Elle est sûre : l'état `DEPOSITED` et l'AAD `dek-deposited:` la portent ; le serveur ne peut pas la retirer sans rendre l'élément illisible.

**Conversion, à toute ouverture.** Dès qu'une session est ouverte et que `status.deposit.unconverted > 0`, pour les dossiers dont la clé privée de dépôt est en mémoire, en arrière-plan et sans retarder ce pour quoi on a ouvert :

1. route H, par 100, depuis le début (`after` absent) ;
2. pour chaque ligne : ouvrir `depositSeal` → DEK ; sceller la DEK sous CK (AAD `dek-deposited:`) ; **rouvrir l'enveloppe qu'on vient de calculer et comparer la DEK** avant de l'envoyer — la route G efface le `depositSeal`, une enveloppe fausse y serait définitive ;
3. route G : `items` = ce qui s'est ouvert, `unreadable` = ce qui ne s'est pas ouvert ;
4. page suivante, `after` = le dernier `id` reçu. **Arrêt à la première page vide**, ou à `lock`. Une passe par ouverture.

`status.deposit.unconverted` DÉCLENCHE la passe, il ne décide jamais de la continuer : il compte aussi les dépôts des dossiers à code propre que cette session ne voit pas, et les illisibles que H continue de servir. Le curseur avance toujours, donc la passe finit.

Cela vaut pour le panneau du Kernel ET pour la feuille d'ajout, qui ouvre sans lister puis réduit ses clés : la conversion et les retraits dus capturent ce dont ils ont besoin **avant que le coffre ne se dise ouvert** — c'est ce que la feuille attend pour réduire ses clés —, donc sur l'`unconverted` du statut lu avant l'ouverture, et s'arrêtent à `lock`. S'arrêter, c'est ANNULER la passe, requête en vol comprise : elle tient des clés de dossier, et ne doit pas attendre sa réponse pour les rendre. Raisons : X25519 n'est pas post-quantique, le sceau HPKE ne doit pas rester en base ; et la boîte de § 6.6 se vide. **En mode code**, la conversion ne tourne que depuis le panneau du Kernel, jamais depuis la feuille d'ajout : le parcours d'ajout y reste exactement celui d'aujourd'hui (§ 9.3).

**Retrait groupé.** Quand des lignes « Ajout illisible » existent, le dossier montre UNE action « Retirer les ajouts illisibles » : route I, par 100, sous session. Un geste, pas un retrait par élément. La route I n'efface que ce qui est DÉJÀ marqué illisible : l'appareil marque d'abord, par la route G (`items` vide), ce que la conversion n'a pas encore signalé. Une ligne CONVERTIE dont le contenu ne s'ouvre pas n'a plus de sceau : elle part par `DELETE /me/kernel/items/:id`, dans le même geste. Un appareil sans clé de dépôt pour le dossier (ni prouvée, ni refusée) ne sait pas juger : il montre la ligne et n'offre pas de la retirer. **Le geste relit d'abord le dossier, et ne retire que ce qui reste fermé clé en main** : la clé d'un autre appareil a pu arriver après la liste affichée. Une relecture qui échoue ne retire rien : la liste affichée a pu être lue sans la clé, et tout y paraîtrait illisible. Une clé d'ajout prouvée après la lecture relit d'elle-même le dossier où des lignes ne s'ouvraient pas.

**Les messages gardés** ont leur propre ligne « Élément illisible », qui se retire une par une, sous les mêmes règles. Une clé `KEPT` prouvée après la lecture, ou pendant elle, relit ce dossier depuis le début quand une ligne gardée sans code ne s'y ouvrait pas. Avant de supprimer une telle ligne, l'appareil la relit et la rejuge avec la clé tenue à cet instant (`KernelVaultModel.deleteKept`, `KernelKeptShelf.delete`) : si elle s'ouvre, elle reste et le dossier se relit ; si la relecture échoue, rien ne part. Sans clé pour en juger (ni prouvée, ni refusée), la suppression n'est pas offerte (`canDeleteKept`, `KernelKeptState.canDelete`), et un appel n'efface rien. Conversations, Publications et Communautés partagent une seule lecture : la page demandée arrive même si la puce qui la demandait disparaît.

**Message gardé puis supprimé (`KEPT`).** Le contrôle « ce message peut-il encore être gardé ? » se fait juste AVANT la route E, comme il se fait aujourd'hui avant `commitItem` ; refus → route F. Si la réponse de E se perd et que le message est supprimé entre-temps, l'élément est `DEPOSITED` et rien ne le retire sans le code : l'appareil note un retrait dû (l'`id` de la passerelle, dans l'épingle du compte, sans secret) et l'exécute par `DELETE /me/kernel/items/:id` à la prochaine ouverture où la clé `KEPT` est en mémoire, avant de lister. Limite écrite en § 11.

**Le même objet ajouté deux fois** (#26484, #26485). Sans code, l'app dit « Gardé », que l'objet soit déjà là ou non : dire « déjà là » révélerait le contenu sans le code. À une ouverture suivante, la copie en trop part, selon « Un objet, une copie » (D2 de la conception du 2026-12-23, loi `packages/shared/types/kernel-object.ts`) :

- la nouvelle copie porte la marque `object`, au premier niveau du manifeste scellé ; seule une copie marquée peut partir. Mal typée, la marque vaut absente pour la lecture. Douteuse (mal typée, mal formée ou contredite), sa ligne ne part jamais et n'en fait partir aucune, sauf une : ajoutée avec code, elle fait partir la copie marquée ajoutée sans code. Elle s'omet si elle seule faisait dépasser 1 Mio au manifeste ;
- reste l'ajout avec code, sinon la copie sans marque, sinon le plus petit `_id`. « Avec code » se prouve par l'ouverture sous l'AAD `dek:`, jamais par l'`origin` servie ; une ligne dont on l'ignore ne part jamais. Convertir un dépôt ne change donc rien à l'ordre ;
- un ajout avec code ne part jamais au profit d'un dépôt : un ancien client ne voit pas les dépôts ;
- le déposant n'est pas authentifié (§ 11.1). #26487 relit donc les deux copies en entier, et celle qui reste doit s'ouvrir et se lire. Les octets de chaque pièce d'origine, ou du média, doivent toujours être les mêmes. Si la copie qui reste est un dépôt, rien ne part dès qu'elle contredit ou ajoute quoi que ce soit, sauf `keptAt`, `addedAt`, `pad` et `object`. Elle peut seulement avoir moins. Le même média déposé deux fois sous deux noms ou deux sources reste donc en double ;
- la copie quitte l'écran AVANT que la passerelle ne l'efface, et juste avant, la première part de celle qui reste se relit encore. Ce qu'on a choisi, ouvert, envoyé ou qu'on est en train de supprimer ne part pas et ne fait partir personne : qui voit encore deux copies peut toujours en supprimer une sans perdre l'autre. Un second appareil déjà ouvert, lui, n'est pas prévenu (#26611).

Retirer, envoyer, voir : sous session, inchangé.

## 9. Flux iOS et Android

Référence : iOS. Android est son miroir, mêmes états, mêmes textes.

### 9.1 Où le pavé est sauté

Une loi pure décide, avant toute feuille :

```
KernelDepositGate.decide(statut, épingle, lot) → .deposit(épingle) | .code(raison)
```

**La provenance d'abord.** Chaque élément d'un lot porte sa provenance : `aucune`, `session` ou `dépôt(sceau)`. Elle est posée au moment où le premier appel part (`createItem` → `session` ; route C → `dépôt`, avec le sceau calculé), avant sa réponse. Elle vit avec le `clientItemId` : en mémoire dans `KernelIncoming`, et persistée partout où un `clientItemId` l'est (les brouillons `KEPT` ; à ce jour ni iOS ni Android n'en persistent). Ce qui se persiste est le MOT (`session` ou `dépôt`), jamais le sceau ni la DEK : l'appareil ne garde aucun secret du Kernel. Un brouillon repris après un arrêt de l'app tire une DEK neuve, donc un sceau neuf, et la table de la route C le traite (remplacement, ou `409` puis code). **Un lot dont un élément pas encore gardé est de provenance `session` rend `.code`, quelles que soient les autres conditions.** Un lot commencé avec le code se reprend avec le code. C'est le parcours du tout premier ajout d'un appareil : pas d'épingle, pavé, ouverture (qui épingle), envoi coupé, « Réessayer » — sans cette règle, l'épingle fraîche enverrait la reprise vers le dépôt, que la route C refuserait à chaque essai avant de la renvoyer au code.

Ensuite, `.deposit` exige TOUT : `statut.deposit` présent et `available` ; coffre `ACTIVE`, prêt, pas en pause ; épingle du compte avec le même `vaultId` et la même époque ; `exigeLeCode` faux ; une clé épinglée pour CHAQUE dossier du lot, dont le `keyId` égale celui du statut. Un seul dossier manque → tout le lot passe par le code.

**Le lot porte le compte du geste.** `KernelKeepBatch.owner` est obligatoire et se lit au geste, avant que rien ne se prépare : télécharger un média ou lire PhotoKit prend du temps, et le compte peut changer pendant. `KernelBackgroundKeep.takes`, `routeKernelBatch` et la feuille refusent en silence un lot dont le compte n'est plus celui de l'app, et oublient ses octets. Un partage entrant porte le compte à qui il a été SERVI (`relay.servedTo`) ; sous un autre, rien ne part, et sa fiche attend son compte sur le disque.

**Android, la feuille déjà ouverte** : elle n'ouvre que le Kernel du compte de son lot. `KernelKeepCoordinator.take` ne rend plus un lot dont le compte a changé ; `KernelKeepViewModel` sort du Kernel, oublie les clés du lot et se vide — la feuille se ferme — dès que le compte change ; le client OPAQUE chargé, il relit le compte avant de créer le coffre ; `KernelBackgroundKeep.keep` reçoit le compte du lot et le relit avant chaque élément. « Réessayer » d'une lecture refusée ne relit rien sous un autre compte.

**Fraîcheur du statut.** La loi est pure ; c'est son appelant qui fournit le statut. Il prend le statut en mémoire s'il a moins de 30 secondes et qu'aucun `kernel:state` ne l'a invalidé ; sinon il le relit (un appel, 3 secondes au plus). Relecture impossible : le statut en mémoire s'il existe, sinon `.code`. **Un statut en mémoire ne sert tel quel que s'il rend `.deposit` ; s'il mène au code, il se relit une fois d'abord** (corrigé au lot 6) : une ouverture vient peut-être de poser la clé du dossier, et le deuxième ajout, dans les trente secondes, redemanderait le code pour rien. Une raison LOCALE (provenance `session`, réglage retenu, clé jamais épinglée ici) ne lit aucun statut. Un statut périmé ne fuit rien : le serveur refuse, et l'utilisateur voit seulement sa feuille du code apparaître un instant plus tard (§ 7, `403`).

| | iOS | Android |
|---|---|---|
| Point d'entrée | `MediaSaveCoordinator.swift`, les sites qui posent `kernelBatch` (l. 286, 299, 305, 328, 384) passent par UNE fonction `routeKernelBatch(_:)` : `KernelBackgroundKeep.takes` prend le lot sans code, sinon la feuille s'ouvre. `présenté` se lit à `kernelBatch` posé, `déposé` et `refusé` à son absence (corrigé au lot 5 : aucun type de résultat n'est à tenir) ; « Réessayer » : `KernelKeepRetryPresenter.present` (`KernelBackgroundKeep.swift`) | `KernelKeepCoordinator.kt` : les deux `present(KernelKeepBatch(…))` (l. 134 la reprise, l. 202 `prepare`) passent par `route(batch)` |
| `.deposit` | `KernelBackgroundKeep+Deposit` : pas de feuille. L'ajout tient un bail d'arrière-plan et finit app quittée ; sa fin se dit au retour. **Téléphone verrouillé, il s'arrête** (corrigé au lot 5) : les octets sont projetés depuis des fichiers que le système scelle alors, et les lire arrêterait l'app. « Réessayer » le reprend, même sceau | `KernelBackgroundDeposit.deposit(items, owner, pin, retry, askCode)` : pas de feuille. Une classe à part de `KernelBackgroundKeep`, qui tient un coffre ouvert et s'arrête quand l'app passe derrière ; celle-ci n'a ni l'un ni l'autre, et s'arrête au changement de compte. L'état en mémoire et sa fraîcheur vivent dans `KernelDepositRouter` |
| `.code` | `kernelBatch = batch` → `KernelKeepSheet` (`MediaSaveFlowHost.swift:117`), inchangée | `present(batch)` → feuille, inchangée |
| Exécution | `KernelDepositor` (nouveau) : DEK = `incoming.itemKey`, manifeste scellé, `depositSeal`, routes C, D, E. Ne tient ni session ni clé du coffre | `KernelDepositor` (`:core:kernel`), pareil |
| Ouverture | `KernelVaultModel.unlock` après `open(grant:…)`, et `create` après `adopt` : § 4, AVANT `narrowKeys` et sans attendre `refresh` | `KernelVault.open` et `create`, avant `narrowKeys` |
| Partage vers le Kernel | `ShareRelayConsumer.openInKernel` lit `kernelBatch` après `routeKernelBatch`, comme avant. `présenté` → comme aujourd'hui : `settle` à la fermeture de la feuille (`kernelClosed`) [lu]. `déposé` ou `refusé` → `settle` tout de suite, comme aujourd'hui quand aucune feuille ne s'ouvre [lu]. Les octets sont alors en mémoire dans `KernelIncoming.data` [lu], exactement comme pendant la garde en arrière-plan d'aujourd'hui, feuille fermée. **Aucun identifiant de lot n'est persisté** : `clientItemId` et DEK naissent ensemble et meurent ensemble [lu `KernelIncoming`]. Un lot rejoué depuis le disque avec les mêmes identifiants et des DEK neuves rencontrerait, par le code, une ligne `PENDING` scellée sous l'ancienne DEK, que `createItem` rend telle quelle [lu] : parts sous une clé, enveloppe sous une autre, élément illisible | Le relais de partage Android, pareil |
| Message gardé (`KEPT`) | `KernelKeptDepositor` (SDK), à côté de `KernelKeptFolder` (routes C à F). iOS ne persiste aucun brouillon `KEPT` non plus : sa provenance vit en mémoire avec lui. Abandon d'un brouillon = route F ; « gardé » se lit sur `COMMITTED` ou `DEPOSITED`, et l'enveloppe rendue n'est ouverte que pour une ligne `PENDING` [lu : c'est déjà le cas] | `KernelKeptDepositor`, à côté de `KernelKeptShelf`. Android ne persiste aucun brouillon `KEPT` : sa provenance vit en mémoire avec lui. Un retrait dû (message supprimé pendant une validation sans réponse) se note dans l'épingle du compte (`KernelDepositPin.withdrawals`) ; la première ouverture avec le code qui le peut l'exécute, et l'étagère avant de lister ; la déconnexion l'efface |
| Réglage | `KernelSettingsView.swift`, une section au-dessus des codes de dossier, visible si `status.deposit.available` ; action dans `KernelVaultModel+Settings.swift` ; à la désactivation réussie, § 4 | `KernelSettingsView.kt`, loi dans `screen/KernelSettingsLaws.kt` |

Sans feuille, le geste se dit aussitôt : « Ajout au Kernel en cours… » (`kernel.keep.adding`), dès que le lot part. **La même pièce ne part pas deux fois à la fois** : tant qu'elle est en vol sous ce compte, un second geste redit ce texte et n'ajoute rien ; d'un lot qui la contient, seules les autres partent. Son identité est la pièce jointe, sinon l'adresse, sinon l'identifiant PhotoKit (`KernelIncoming.piece`), tenue par `DepositRun` ; un texte partagé n'en a pas, et ne se confond avec aucun autre. Sur Android, l'adresse perd sa requête, qu'une signature change à chaque lecture, et un partage s'identifie par son adresse MediaStore (`SharedMediaPiece`) : celle d'un autre fournisseur peut resservir pour un autre contenu, donc n'identifie rien. Compte aussi comme « en vol » la pièce gardée sous le code qui vient d'être saisi, tant qu'elle s'envoie (`KernelBackgroundKeep.piecesUnderCode` sur iOS, `KernelBackgroundKeep.items` sur Android), mais seulement quand la porte rend `.deposit` : le parcours avec le code ne change pas. Un ajout ou une garde qu'un changement de compte a coupés ne comptent plus : leur requête finit peut-être encore, la pièce repart quand même. Sans cela le premier ajout de l'appareil, encore en envoi, se doublerait. **Une pièce qui attend « Réessayer » n'attend plus dès qu'un nouveau geste la redemande** (Android, `KernelKeepRetries.takeUp`) : peut-être déjà gardée, elle repart elle-même, sous le même élément ; sinon la copie que le geste vient de lire la remplace, et la première se retire. « Réessayer » ne nomme plus que ce qui attend encore, ou s'en va. Sur iOS, « Réessayer » ne vit que dans son toast, que l'ajout suivant remplace ; mais une pièce peut-être déjà gardée y repart sous un nouvel identifiant : à aligner. L'ajout fini, elle peut se rajouter. La fin ne change pas : le toast vert dit où c'est rangé (`KernelKeepCopy.keptToast`) ; un arrêt propose « Réessayer ». Un geste, aucune feuille. « Réessayer » ne vaut que pour le compte qui l'a vu naître : touché sous un autre, il jette le lot. Quand c'est la réponse de la route E qui manque, l'arrêt dit « Média peut-être déjà gardé… il ne sera pas gardé deux fois ».

**Ce que la feuille offrait et que le dépôt n'offre pas.** La feuille montre la liste du lot et permet d'en retirer un élément avant de garder. Sans feuille, cette étape disparaît : le choix s'est fait à la source (galerie, message, partage). En v1 le dépôt n'a pas de liste préalable. Tant qu'un élément n'est pas validé, l'abandon du lot appelle la route F, sauf réglage activé (§ 9.3, invariant 1) ou compte changé : le balayage du serveur s'en charge alors ; une fois validé, le retirer demande le code — c'est la demande du porteur. **Décision du porteur (2026-12-24) : aucune liste avant un dépôt de plusieurs éléments en v1.**

**L'ajout depuis le Kernel OUVERT ne change pas** (`KernelVaultModel.add`, `KernelLibrary.add`) : la session et CK sont là, la DEK est scellée sous CK, état `COMMITTED`. C'est la meilleure provenance, on la garde.

### 9.2 Où va le code

- iOS. `MeeshySDK` ne lie pas libsignal (« l'app et l'extension de notification seules » [lu `project.yml`]). Dans `packages/MeeshySDK/Sources/MeeshySDK/Kernel/` : `KernelDeposit.swift` (formats, AAD, `keyId` par CryptoKit, `KernelDepositPin`, `KernelDepositGate`, la règle du réglage de § 7, protocoles `KernelDepositSealing` et `KernelDepositPinStoring`), `KernelCrypto+Deposit.swift`, `KernelService+Deposit.swift`. Dans `Sources/MeeshyE2EE/` : `KernelDepositBox.swift`, la seule implémentation de `KernelDepositSealing`, sur `PrivateKey.generate()`, `seal`, `open`. Dans `apps/ios/Meeshy/Features/Kernel/` : `KernelDepositRing.swift` (approvisionner, prouver, épingler, convertir, régler, coffre ouvert ; il reçoit `KernelDepositBox` et s'injecte dans `KernelVaultModel.init`, qui lui prête ses clés sans les lui confier), `KernelVaultModel+Deposit.swift`, `KernelDepositViews.swift` ; au lot 5, `KernelDepositor.swift` et `KernelBackgroundKeep+Deposit.swift`, et dans le SDK `KernelDepositGate.swift` (porte, sceau, provenance), `KernelDepositSender.swift` (routes C à F d'un élément) et `KernelKeptDepositor.swift`. L'épingle et la règle du réglage sont dans `KernelDepositPin.swift` (SDK). La déconnexion efface l'épingle dans le SDK, avec les jetons du compte (`AuthProfileKeychainStore.eraseSession`) ; changer de compte la garde.
- Android. `:core:kernel` prend `implementation(libs.libsignal.android)` et `testImplementation(libs.libsignal.client)`, comme `:core:e2ee/build.gradle.kts:34-40` [lu], sans dépendre du module `:core:e2ee`. Nouveaux : `KernelDeposit.kt`, `deposit/KernelDepositGate.kt`, `vault/KernelDepositor.kt`, `vault/KernelKeptDepositor.kt` ; dans `:feature:kernel`, `KernelDepositRouter.kt` et `KernelBackgroundDeposit.kt`. La suppression du compte et le retrait d'un compte endormi de la liste effacent l'épingle, comme la déconnexion. Le magasin d'épingles est une interface de `:core:kernel`, implémentée au même endroit (`deposit/KernelDepositPins.kt`) sur `SecureStore` et reliée à `KeystoreSecureStore` par `:sdk-core` (`KernelDepositPinsModule.kt`) : la déconnexion, qui vit dans `AuthRepository`, doit pouvoir l'effacer, et `:sdk-core` ne dépend pas d'un écran.
- L'extension de partage iOS ne dépose pas : elle relaie vers l'app, comme aujourd'hui.

### 9.3 Invariants du mode code (réglage activé)

Chacun a son témoin.

1. Aucun appel aux routes A, C, D, E, F. Jamais. Aucun appel aux routes G, H, I depuis la feuille d'ajout ; depuis le panneau, seulement tant que `status.deposit.unconverted > 0` ou que des illisibles restent (restes du mode sans code, qui s'épuisent).
2. Mêmes écrans, même ordre : `KernelKeepSheet`, étapes `.vault` → `.categoryCode` → `.keep`, fermeture, garde en arrière-plan, toast.
3. Mêmes appels, même ordre, mêmes corps : `unlockStart`, `unlockFinish`, `createItem`, `uploadPart`, `commitItem`, `lock`. Les réponses ont la même forme. La reprise après coupure (« Réessayer ») rejoue exactement la suite d'aujourd'hui.
4. Même scellement : `wrapItemKey`, AAD `dek:<clientItemId>:v1`. État `COMMITTED`. Visible des anciens clients.
5. Seul ajout, local et sans réseau : à l'ouverture, lire `deposit` du grant, appliquer la règle du réglage (§ 7), prouver et épingler les paires déjà servies (§ 4, étape 1).
6. La ligne « Une fois sur cet appareil… » ne s'affiche pas.
7. **La suite exacte des requêtes est comparée à celle d'avant le lot** (§ 12, « bande témoin »).

## 10. Textes (7 langues)

Clés iOS (`Localizable.xcstrings`) ; Android : `apps/android/i18n/manifest/kernel.d/depot-sans-code-25158.json`, mêmes textes, sauf `kernel.settings.codeOnAdd.footer` : le cliquet du texte natif (`scripts/check-verbosity-native.mjs`) est à son plafond pour `android:feature/kernel`, et cet écran ne porte aucune explication sous ses lignes (#24428). L'arabe est à relire par un locuteur natif avant la production ; les six autres traductions sont à relire aussi, aucune ne l'a été.

| Clé | fr | en | es | de | it | pt-BR | ar |
|---|---|---|---|---|---|---|---|
| `kernel.settings.codeOnAdd` | Demander le code à chaque ajout | Ask for the code on every add | Pedir el código al añadir | Code bei jedem Hinzufügen verlangen | Chiedi il codice a ogni aggiunta | Pedir o código a cada adição | طلب الرمز عند كل إضافة |
| `kernel.settings.codeOnAdd.footer` (iOS) | Désactivé : ajout sans code. Voir, envoyer et retirer le demandent toujours. | Off: adding doesn't ask for the code. Viewing, sending and removing always do. | Desactivado: añadir no pide el código. Ver, enviar y quitar siempre lo piden. | Aus: Hinzufügen verlangt keinen Code. Ansehen, Senden und Entfernen immer. | Disattivato: aggiungere non chiede il codice. Vedere, inviare e rimuovere sempre. | Desativado: adicionar não pede o código. Ver, enviar e remover sempre pedem. | متوقف: الإضافة لا تطلب الرمز. العرض والإرسال والإزالة تطلبه دائمًا. |
| `kernel.keep.codeOnce` | Une fois sur cet appareil, puis plus pour ajouter. | Once on this device, then never again to add. | Una vez en este dispositivo; después, ya no para añadir. | Einmal auf diesem Gerät, danach nicht mehr zum Hinzufügen. | Una volta su questo dispositivo, poi non più per aggiungere. | Uma vez neste aparelho; depois, não mais para adicionar. | مرة واحدة على هذا الجهاز، ثم لا حاجة له للإضافة. |
| `kernel.keep.adding` | Ajout au Kernel en cours… | Adding to Kernel… | Añadiendo al Kernel… | Wird zum Kernel hinzugefügt… | Aggiunta al Kernel in corso… | Adicionando ao Kernel… | جارٍ الإضافة إلى Kernel… |
| `kernel.error.full` (quota, § 7) | Ton Kernel est plein. Retire des éléments avant d'en ajouter. | Your Kernel is full. Remove items before adding more. | Tu Kernel está lleno. Quita elementos antes de añadir más. | Dein Kernel ist voll. Entferne Einträge, bevor du weitere hinzufügst. | Il tuo Kernel è pieno. Rimuovi elementi prima di aggiungerne altri. | Seu Kernel está cheio. Remova itens antes de adicionar outros. | الـ Kernel ممتلئ. أزل بعض العناصر قبل إضافة غيرها. |
| `kernel.item.addedWithoutCode` | Ajouté sans code | Added without the code | Añadido sin código | Ohne Code hinzugefügt | Aggiunto senza codice | Adicionado sem código | أُضيف بدون رمز |
| `kernel.item.unreadableDeposit` | Ajout illisible | Unreadable addition | Adición ilegible | Unlesbarer Eintrag | Aggiunta illeggibile | Adição ilegível | إضافة غير مقروءة |
| `kernel.deposit.unreadable.remove` | Retirer les ajouts illisibles | Remove unreadable additions | Quitar las adiciones ilegibles | Unlesbare Einträge entfernen | Rimuovi le aggiunte illeggibili | Remover adições ilegíveis | إزالة الإضافات غير المقروءة |
| notification (ancien client) | Des éléments ajoutés sans code t'attendent. Mets Meeshy à jour sur cet appareil pour les voir. | Items added without the code are waiting. Update Meeshy on this device to see them. | Hay elementos añadidos sin código. Actualiza Meeshy en este dispositivo para verlos. | Ohne Code hinzugefügte Elemente warten. Aktualisiere Meeshy auf diesem Gerät, um sie zu sehen. | Ci sono elementi aggiunti senza codice. Aggiorna Meeshy su questo dispositivo per vederli. | Há itens adicionados sem código. Atualize o Meeshy neste aparelho para vê-los. | هناك عناصر أُضيفت بدون رمز. حدّث Meeshy على هذا الجهاز لرؤيتها. |

## 11. Ce qui n'est PAS protégé

1. **Le déposant n'est pas authentifié** (HPKE mode base). Le SERVEUR connaît la clé publique : il peut poser un élément forgé et LISIBLE. Un téléphone déverrouillé le peut aussi, c'est la fonction. Qui n'a que le jeton du compte ne le peut pas : le statut ne sert que `keyId`, la clé publique ne sort que dans un grant, donc après le code ; il ne pose que de l'illisible. Tout élément déposé porte « Ajouté sans code ». Personne, dans ces trois cas, ne lit quoi que ce soit.
2. **X25519 n'est pas post-quantique.** Un `depositSeal` enregistré aujourd'hui s'ouvrira avec un ordinateur quantique. La conversion réduit la fenêtre face à un serveur honnête, pas face à un serveur qui a tout gardé. Un scellement hybride (ML-KEM) n'est pas offert par cette API de libsignal [supposé] : issue de suivi.
3. **Disponibilité.** Le serveur peut jeter un dépôt, le retenir, servir des vues différentes à deux appareils, ou faire échouer une preuve pour ramener un dossier au code, sans remède dans l'époque (§ 11.16). On ne lit pas, on ne fuit pas.
4. **Retour en arrière du réglage** vers un appareil qui n'a jamais vu la version récente : il n'a aucune mémoire à opposer. Et un appareil hors ligne, épinglé « sans code », continue de déposer sans code face à un serveur malveillant jusqu'à sa prochaine ouverture.
5. **Rejeu d'un coffre détruit.** Un serveur qui a gardé les données d'une époque détruite peut les resservir ; si le code n'a pas changé, elles s'ouvrent. C'est vrai du coffre entier aujourd'hui, pas seulement des dépôts. Ce coffre resservi a une autre MK : la mémoire du réglage ne s'y reconnaît pas et s'efface (§ 7, règle 2), donc un « code exigé » y est oublié. Aucun contenu ne fuit ; le téléphone déverrouillé y ajoute de nouveau sans code.
6. **Appareil compromis** : qui écrit dans le Keychain ou le Keystore remplace l'épingle.
7. **Métadonnées** vues du serveur : dossier, paliers de taille, octets reçus, heures, appareil, le fait que c'est un dépôt, le fait qu'un appareil l'a trouvé illisible.
8. **Téléphone déverrouillé dans d'autres mains** : il peut ajouter (mode par défaut). C'est la demande. Le réglage activé le referme.
9. **Le clair d'origine** reste où il était (conversation, galerie) : inchangé.
10. **L'opérateur qui tient la base et la clé OPRF** peut toujours essayer les codes hors ligne [lu `conception.md` § 5.4] ; un code trouvé ouvre aussi les dépôts.
11. **Pas de secret persistant** : une CK apprise plus tard ouvre tous les dépôts de l'époque, comme le reste du coffre.
12. **Les anciens clients** ne voient pas les éléments déposés avant leur mise à jour. Ils sont prévenus (§ 6.5).
13. **Un message gardé sans code puis supprimé** peut rester gardé si l'appareil qui l'a déposé ne rouvre jamais le Kernel (§ 8).
14. **Fichiers orphelins.** Des parts peuvent rester dans le stockage sans ligne qui les porte : après un arrêt entre la suppression d'une ligne et celle de ses fichiers (§ 6.2, règle 6), ou quand une écriture en vol finit pendant qu'une destruction efface les fichiers avant la ligne [lu `eraseKernelItems`]. `deleteItem` efface la ligne d'abord (#26487) : servie sans ses fichiers, elle passait pour une copie encore bonne. Face à une passerelle plus ancienne, l'app relit donc la première part, la première effacée, avant de dire « Déjà dans ton Kernel » ou de retirer un doublon. C'est du chiffré, sans clé, que rien ne sert. Le choix est assumé : un orphelin plutôt qu'un élément gardé sans contenu. Les retrouver demande un parcours du stockage par préfixe, qui relève de #21490.
15. **La route de parts sous session ne compte pas les octets reçus** non plus [lu `routes/me/kernel.ts`]. Corrigé au lot 0 en partie, parce que le quota en dépend : une part plus lourde que le palier déclaré de l'élément est refusée (`400`). La SOMME des parts d'un élément n'est toujours pas bornée sur cette route ; elle l'est sur la route de dépôt (`depositPartSizes`).
16. **Une paire de dépôt qui ne passe plus la preuve n'a pas de remède dans l'époque** (§ 4) : le dossier reste sur le code jusqu'à la recréation du coffre, et les dépôts faits pour cette paire par un appareil pas encore rouvert sont illisibles. Un parcours honnête ne le produit pas ; un serveur malveillant ou une base abîmée, si. Rien n'est lu.
17. **Une app arrêtée pendant un dépôt perd ce qui n'était pas encore gardé du lot**, comme pendant une garde en arrière-plan aujourd'hui : le lot vit en mémoire. L'original reste dans sa source.
18. **La réunion des doublons répond à qui possède déjà le contenu exact** (#26487, #26602). Une copie qui disparaît apprend que ce contenu était déjà dans le Kernel. Le serveur peut poser un dépôt forgé d'un fichier connu et observer si l'app relit deux lignes puis en supprime une. Qui ajoute sans code depuis un téléphone déverrouillé ET tient une session du compte voit le nombre d'éléments, servi sans le code, monter puis redescendre. Rien d'autre ne se lit. Fermer le second cas relève de #26602, qui attend le choix du porteur.

**Revue externe.** Un audit cryptographique tiers est requis avant la production, et avant de présenter Meeshy comme une messagerie chiffrée : composition HPKE, épingle, AAD, règle du réglage, table des reprises. Il n'est pas fait. Aucune vérification formelle n'est faite ni revendiquée. libsignal est sous AGPL-3.0 : l'avis juridique #11548 couvre aussi cet usage, et il reste dû. Chaque lot marqué « audit » passe par l'agent `auditeur-adversarial` avant fusion ; cela ne remplace ni l'audit tiers ni l'avis juridique.

## 12. Témoins

**Communs (lot 1, `packages/shared`)** : tous les vecteurs de § 2.3, dont le vecteur CFRG, l'entrée `hpke-js` et les négatifs ; longueurs 44, 43, 80, 108 ; un témoin de schéma par corps de route.

**Passerelle**
- Deux appareils (`__tests__/kernel-deposit-two-devices.test.ts`, vraie libsignal Node) : A crée le coffre et approvisionne ; B dépose un clair portant un marqueur ; le marqueur n'apparaît dans AUCUNE écriture MongoDB, commande Redis, ligne de journal ni charge de notification ou de push ; A ouvre et relit le marqueur.
- Dépôt sans session accepté ; les mêmes identifiants ne lisent, ne listent ni ne retirent rien ; le jeton de dépôt refusé sur toute route de lecture, sur un autre élément, et **sous un autre compte** (changement de compte pendant l'envoi).
- **Croisements dépôt ↔ code (B1)**, une ligne de témoin par ligne de la table « routes existantes » : dépôt coupé puis `createItem` → ligne remplacée, parts renvoyées, `COMMITTED`, **contenu relu et égal** ; `commitItem` direct sur une ligne `DEPOSITED` → `400`, ligne intacte ; `commitItem` sur un dépôt en cours → `400` ; part de session vers une ligne de dépôt → `400` ; `createItem` sur `DEPOSITED` avec et sans l'en-tête ; écriture de dépôt en vol après le remplacement → `403`, fichier retiré, aucun fichier sous le préfixe neuf.
- **Reprise du premier ajout (B2)** : ligne de session `PENDING`, puis route C → `409 KERNEL_DEPOSIT_IN_PROGRESS`, ligne intacte ; `createItem` ensuite reprend et valide.
- **Part en retard (C1)**, avec un stockage dont l'écriture se retient à la demande : PUT lent, rejeu du même PUT, validation, puis fin du PUT lent → `200`, la ligne est `DEPOSITED` et **l'élément se relit en entier** ; PUT sous le jeton T1, jeton T2 émis par la route C, fin du PUT de T1 → toutes les parts sont là ; PUT en vol, puis route F (ou remplacement, ou balayage) → `403`, aucun fichier ne reste.
- **Retour arrière (C2)** : dépôt en cours, puis `kernelDepositRollbackCli` → la ligne et ses parts sont parties, le compte vaut 0, et un `createItem` du même `clientItemId` crée une ligne ordinaire ; avec un élément `DEPOSITED` → la commande sort en erreur et n'efface rien ; interrupteur ouvert → elle refuse de commencer.
- **Trois coupures (C3)** : un élément d'une part, trois envois dont la réponse se perd avant la validation, quatrième essai → élément gardé et relu. Aucun compteur ne le refuse.
- **Aucun refus sans sortie (C3)** : pour chaque refus de la table de la route C et des routes D et E, `createItem` sous session sur le même `clientItemId` finit `COMMITTED`, contenu relu et égal.
- **Une seule clé (B3), sur un MongoDB RÉEL en jeu de réplicas** : N `POST deposit-keys` simultanés → N réponses égales et une seule paire en base ; un dépôt validé entre deux de ces écritures reste lisible ; approvisionnement pendant un changement de code → une réponse lue dans la base ou un `503`, jamais une paire inventée ; base à lignes de clé en double → aucun site ne sert de paire, la route A répond `409 KERNEL_DEPOSIT_NOT_READY`, le dossier reste sur le code ; une seconde écriture de paire sur un dossier qui en a une → la première est rendue, inchangée. Un double de Prisma ne prouve rien ici. La CI n'a pas de MongoDB en jeu de réplicas aujourd'hui [lu `ci.yml`] : le lot 2 l'ajoute, sur le modèle de `describeWithRedisServer` (#21126) — hors CI la suite se saute en le disant, sous CI son absence rougit.
- **Grant (B4)** : `deposit.vaultId` et `deposit.epoch` présents dans `setup/finish` et `unlock/finish`, cibles coffre et dossier ; la paire d'un dossier à code propre absente du grant du coffre.
- Réglage : activé → `403` à la création, **à une part et à la validation** d'un dépôt commencé avant ; le changer sans session → refus ; conflit de version → `409` avec le sceau courant ; une version supérieure de plus de 1 → acceptée ; coffre détruit puis recréé pendant un envoi → la validation est refusée ; **coffre détruit puis recréé → `depositRequiresCodeAt`, `depositSettingSeal` et `depositSettingVersion` sont absents, le statut dit `requiresCode: false`** (un témoin pour `beginErasure`, un pour `startSetup`).
- Idempotence : chaque ligne du tableau de la route C ; une ligne de dépôt naît avec son `storageKey`. Octets : déclarer petit et envoyer gros → `400`. Suppressions : route I pendant une conversion du même élément → la ligne convertie garde ses parts ; route F sous un jeton renouvelé → rien n'est effacé.
- Interrupteur à `false` : création refusée ; grant, listes, conversion, retrait groupé inchangés.
- Ancien client : jamais de ligne `DEPOSITED` ; compte servi = lignes servies, avec et sans en-tête ; la notification part une fois ; témoin de PROJECTION et témoin de VALEUR à travers le sérialiseur.
- Plafonds : chaque ligne de § 6.6, Redis muet compris ; la reprise au même sceau compte dans le budget ; un illisible sort de la boîte et reste dans le quota. Époque : dépôt d'une ancienne époque → `409`, rien n'arrive dans le nouveau coffre ; l'effacement emporte paires et dépôts.
- Remplacement, file et pause (#26565), sur un MongoDB réel (`kernel-deposit-mongo.test.ts`) : refusé au moment d'accepter, par le code comme par un autre dépôt → l'ancien garde parts et jeton et se finit sans rien renvoyer ; arrêté en chemin → l'ancien reste entier, le balayage efface l'autre ; huit remplacements par deux passerelles → un seul accepté ; 305 demandes tenues en suspens → cinq `503` + `Retry-After`, puis la file se vide ; base muette dès la première lecture → la 301ᵉ est refusée sans rien lire (`kernel-turns.test.ts`) ; pause posée pendant l'attente ou la file → `423`, aucune ligne.
- La vraie raison (#26564), panne simulée : dernière place occupée par une attente qui dure → `503`, jamais « plein » ; retrait qui échoue → le refus d'origine, et une ligne au journal (`kernel-room.test.ts`).
- Balayage (lot 0) : la tâche planifiée appelle `sweepKernel` (témoin qui rougit si l'appelant disparaît) ; un élément validé entre la lecture et l'effacement reste entier ; un dépôt dont le jeton est renouvelé entre les deux reste entier.
- Cliquets : manifeste des routes, catalogues, budget de taille, `tsc` des tests (`gates-transverses.mjs gateway`).

**iOS et Android (mêmes témoins, mêmes noms)**
- Vecteurs communs ouverts ; entrée `sealedBy` de la plateforme ajoutée.
- Preuve de § 3 : clé publique remplacée → pas d'épingle ; privée d'une autre paire → pas d'épingle ; `keyId` faux → pas d'épingle. Une clé servie par le statut n'est jamais utilisée pour sceller.
- **AAD (B4)** : création puis ajout sans code IMMÉDIAT, avant tout `refresh`, relu depuis un second appareil ; recréation sans relecture du statut → les AAD portent la nouvelle époque ; `vaultId` vide → erreur, rien n'est scellé.
- **Provenance (B2)** : premier ajout (pavé), passage en arrière-plan, « Réessayer » → flux du code, élément lisible ; la porte rend `.code` pour un lot de provenance `session` même avec une épingle valide.
- **Reprise par le code d'un dépôt coupé (B1)** : dépôt coupé, réglage activé (puis, séparément : `KEY_MISMATCH`, boîte pleine, `423`, épingle effacée, fonction coupée), « Réessayer » → pavé, élément `COMMITTED`, **contenu relu et égal**. Variante : déjà `DEPOSITED`, réponse perdue → « gardé », aucun envoi. Variante `KEPT` : aucune enveloppe vide n'est ouverte.
- `KernelDepositGate` : une ligne de témoin par condition et par repli de § 7, fraîcheur du statut comprise.
- Réglage : chaque branche de la règle d'ouverture de § 7 ; un `destroyed` forgé puis un sceau omis → code exigé ; même MK sous une autre époque → code exigé, rien d'épinglé ; coffre réellement recréé → mémoire effacée, défaut appliqué ; mémoire durcie sans sceau, puis ouverture au même sceau `ALLOWED` → relâchée ; version servie plus basse que la mémoire → la route B part avec la plus haute + 1 ; l'écho `created` de l'appareil créateur n'efface pas l'épingle.
- Approvisionnement : échec de la route A → l'ouverture et la garde réussissent ; réponse après un verrouillage → pas d'épingle ; désactivation du réglage → ajout suivant sans code ; une paire qui ne passe pas sa propre preuve n'est pas envoyée ; preuve échouée sur la paire servie → aucun appel à la route A, dossier sur le code.
- iOS, compte et geste : le compte change pendant la préparation d'un média, d'un message, d'un fichier rapatrié ou d'un partage, avec et sans épingle du second compte → aucune route de dépôt, aucune feuille, aucun mot ; la même pièce touchée deux fois pendant l'envoi → UN `POST /me/kernel/deposits` et deux annonces ; relecture ratée après l'adoption d'une clé → ni route G ni route I ; coffre fermé pendant une conversion → la passe finit sans attendre la réponse ; le compte change pendant une lecture de statut → aucune des deux épingles ne bouge ; la même pièce touchée pendant que le code garde encore la première → aucune route de dépôt, un seul élément, « en cours » redit ; réglage activé → le pavé se rouvre, sans un mot.
- Android, compte et geste : feuille ouverte sous un compte, code saisi sous un autre → rien dans le coffre, clés oubliées, feuille vidée ; la même pièce ou la même photo partagée deux fois pendant l'envoi → UNE route C et deux annonces ; deux textes identiques partagés → deux ajouts ; la même pièce redemandée pendant que « Réessayer » l'attend → un seul élément gardé, plus rien à réessayer ; un lot de trois arrêté dont une pièce est redemandée → « Réessayer » nomme et reprend les autres ; une pièce peut-être gardée, redemandée → le même identifiant repart ; un doute écarté parce que la même pièce part déjà → route F, ou le doute se dit ; réglage activé → aucune annonce, aucune route C ; client OPAQUE rendu après le changement de compte → aucun coffre, épingle du premier inchangée ; début d'un essai du code, état du premier affichage ou relecture de la porte rendus après ce changement → épingle du premier inchangée ; dépôt ou garde sous le code retenus, aller-retour de compte, même pièce → une route C de plus ; pause ou « indisponible » rendus au premier compte → rien ne s'en montre au second, « Réessayer » ouvre son Kernel.
- Android, messages gardés : ligne montrée illisible que sa clé ouvre désormais, que rien ne permet de juger, ou dont la relecture échoue → `delete` rend `false` et rien ne part ; que sa clé n'ouvre pas, ou absente de la passerelle → elle s'efface ; la puce qui demande une page disparaît → la page arrive.
- Épingle que l'appareil refuse d'écrire (iOS et Android) → aucune clé, code exigé sans lire de statut, chaque retrait dû gardé ; l'appareil accepte de nouveau → la stricte s'écrit ; déconnexion → rien n'en reste. Android, app relancée avant une écriture acceptée → aucune clé ; avec un retrait dû → il est toujours dû.
- **Bande témoin du mode code** : la suite exacte des requêtes (méthode, chemin, clés du corps) est enregistrée AVANT le lot, sur quatre scénarios — un ajout ; un ajout vers un dossier à code propre ; un ajout coupé puis repris ; un message gardé — et comparée APRÈS, réglage activé et `unconverted` à 0. Écart : rouge.
- Mode code : les invariants de § 9.3 (compteurs d'appels à zéro sur le service de dépôt, ordre des appels).
- Dépôt : nouvel essai avec le même sceau ; jeton expiré ; « déjà gardé » ; jeton invalide après une validation dont la réponse s'est perdue ; second `TOKEN_INVALID` du même essai → feuille du code. **Ligne par défaut** : un témoin par refus (`400`, `409` ×4, `410`, `423`, `429`, `500`, `503`, et un code inconnu) → feuille du code avec ce qui n'est pas gardé, élément `COMMITTED` et relu ; `429` au 3ᵉ élément d'un lot de 5 → les 3 derniers passent par le code, aucun autre appel de dépôt ne part.
- Lecture : dépôt lu ; converti lu ; illisible affiché ; mention présente ; clés privées effacées par `forgetKeys`, `narrowKeys` et `closeCategories` (dossier à code propre refermé après sa minute → plus de clé privée de dépôt). Conversion : depuis la feuille d'ajout ; un dossier à code propre fermé laisse `unconverted > 0` → UNE page vide, puis arrêt ; l'enveloppe est rouverte avant l'envoi (une enveloppe fausse n'est pas envoyée) ; retrait groupé en un geste.
- Partage : `déposé` → `settle` aussitôt, le dépôt finit depuis la mémoire ; `présenté` → `settle` à la fermeture, comme aujourd'hui ; dépôt refusé tardivement → le lot en mémoire passe par la feuille du code.
- Multi-appareil : même code sur B → lit le dépôt de A ; mauvais code → rien ; approvisionnement concurrent → épingles égales ; changement de code → épingle gardée ; dossier à code propre jamais ouvert ici → codes demandés ; recréation → clés épinglées effacées, code une fois.
- Android : deux comptes sur un appareil → deux épingles distinctes.
- Garde de source : aucun `seal(` de dépôt hors de `KernelDepositBox`.

## 13. Lots

Ordre imposé : **le balayage tourne avant que la passerelle accepte un dépôt, et tout le monde sait lire avant que quiconque dépose.**

| Lot | Contenu | Fichiers | Audit |
|---|---|---|---|
| 0 | Quota et balayage planifié (#21490), **balayage corrigé : ligne d'abord, sous condition, fichiers ensuite** (§ 6.6). **Préalable au lot 2 sur staging comme en production** | (issue #21490) | — |
| 1 | Formats, constantes, vecteurs (dont le vecteur CFRG) | `packages/shared/types/kernel-deposit.ts`, `fixtures/kernel-deposit.vectors.json`, raison `deposit-setting-changed` dans `socketio-events/kernel.ts` | oui |
| 2 | Passerelle : Prisma, routes A à I, table des routes existantes, statut, grant, listes, plafonds, notification, interrupteur (déployé à `false`), commande de retour arrière, réglage effacé à la destruction, catalogues, MongoDB en jeu de réplicas dans la CI | § 6.2, `schema.prisma`, composes, `route-manifest.json`, `ci.yml` | oui |
| 3 | iOS : bande témoin du mode code (premier commit), ouverture (approvisionner, prouver, épingler, règle du réglage), lecture, conversion, retrait groupé, mention, réglage | § 9.2, `KernelSettingsView.swift`, `KernelVaultModel+Settings.swift`, `KernelVaultModel+Items.swift` | oui |
| 4 | Android : le même que 3 | § 9.2, `KernelVault.kt`, `KernelLibrary.kt`, `KernelSettingsView.kt`, `KernelWire.kt` | oui |
| 5 | iOS : déposer sans code (porte, provenance, `KernelDepositor`, routage, partage), puis `KEPT` | `MediaSaveCoordinator.swift`, `ShareRelayConsumer.swift`, `KernelBackgroundKeep*.swift`, `KernelKeptFolder.swift` | oui |
| 6 | Android : le même que 5 | `KernelKeepCoordinator.kt`, `KernelBackgroundKeep.kt`, `KernelKeptShelf.kt` | oui |
| 7 | Recette staging à deux téléphones (iOS + Android, une version livrée comme « ancien client »), témoin B3 rejoué sur la base de staging, audit d'ensemble, puis audit tiers avant la production | — | oui + tiers |

Chaque lot : issue, branche poussée tôt, TDD, `dev` fusionnée dans la branche, gardes rejouées sur l'arbre fusionné. Tout se valide sur staging ; la production suit #9223.

## 14. Ce qui n'est pas vérifié

[À la rédaction, avant les lots.] Aucune compilation, aucun test du dépôt, aucune concurrence rejouée sur un MongoDB réel : B1 à B4, C1 à C3 et leurs corrections sont établis par lecture du code, pas par un test rouge du dépôt. Les exécutions de ce document sont celles de § 1, sous Node, hors dépôt. Le second auditeur a fait tourner, hors dépôt lui aussi, un modèle Node de la règle de la route D (C1) et un test bun du vrai `KernelVaultService` sur un double de Prisma (C2) ; la révision 3 ne les a pas rejoués et n'a rien exécuté de plus.

- **iOS** : ni compilation ni tests sans Mac. Preuve = `./apps/ios/meeshy.sh test` sur un poste, ou la CI iOS lancée à la main. L'API Swift de `seal` / `open` et sa parité avec Node sont [supposé].
- **Android** : `dl.google.com` est refusé par le proxy. Preuve = `assembleDebug` + `testDebugUnitTest` verts dans `android.yml`. Les tests JVM de `:core:kernel` chargent le natif de bureau de libsignal [supposé : comme `:core:e2ee`]. L'API Kotlin et l'isolement par compte de `KeystoreSecureStore` sont [supposé].
- **Passerelle** : la suite qui exige un `redis-server` réel se saute hors CI ; les chiffres se mesurent sous bun 1.3.14 ; le manifeste des routes exige Node ≥ 22.19. `deleteMany` puis `create` sous la même clé unique dans UNE transaction Prisma sur MongoDB : prouvé au lot 2 sur `mongod` 8.0 et le client 6.19.3 (`kernel-deposit-mongo.test.ts`), avec les autres témoins de concurrence de § 12.
- **Index** : la présence des index uniques sur les bases déployées (#22266) n'est pas relevée, ni celle de lignes de clé en double.
- **Rejeu HTTP** : la politique réelle de rejeu d'URLSession et d'OkHttp n'est pas relevée. La route D est écrite pour tenir quel que soit le rejeu (C1).
- **Limiteur global** : relevé au lot 2, 300 requêtes par minute et par adresse, PUT de part compris (`registerGlobalRateLimiter`). Il laisse passer quand Redis est muet : c'est lui qui borne les écritures de parts depuis que le plafond par élément est retiré.
- **Keychain et Keystore** : l'accessibilité réelle et la survie à un redémarrage se constatent sur un appareil.
- **Anciens clients** : l'affichage de la notification `system` se constate sur une version livrée.
- **Traductions** : aucune n'est relue, l'arabe en premier.
- **Le serveur malveillant** se simule par des doubles ; aucun test local ne vaut l'audit tiers.

## Annexe A. Réponses à l'audit adversarial de la révision 1

**Ces réponses datent de la révision 2.** Là où la révision 3 les change, l'annexe B fait foi : point 4 (le plafond de 6 h est retiré), point 13 (`settle` revient à son moment d'aujourd'hui ; la liste avant dépôt est tranchée : aucune en v1), et la réparation citée pour B4 (retirée).

Verdict reçu : accepté sous conditions. Les bloquants sont traités dans le corps : **B1** → § 6.4 (table « routes existantes », remplacement), § 7 (dernier paragraphe) ; **B2** → § 9.1 (provenance), § 7 (`IN_PROGRESS`), § 6.6 et § 13 (lot 0) ; **B3** → § 6.2 (règle d'écriture, ligne qui fait foi), § 6.4 (routes A, B, C, E, G) ; **B4** → § 2.1, § 6.3 (grant), § 4 (coffre neuf, réparation).

| # | Point | Réponse |
|---|---|---|
| 1 | Portée du verdict | Retenu : le statut en tête dit que les corrections ne sont pas encore relues ; la révision 2 repasse à l'auditeur avant tout code |
| 2 | L'épingle s'efface sur son propre écho `created` | Retenu, plus large : aucun événement n'efface l'épingle, seuls un statut relu ou un grant le font (§ 3) |
| 3 | Contournement du réglage par effacement de l'épingle | Retenu et renforcé : la mémoire du réglage survit aux clés, et se reconnaît à la MK plutôt qu'au couple (coffre, époque) servi, qu'un serveur peut changer (§ 7) |
| 4 | Réglage et époque contrôlés à la création seulement | Retenu : D et E relisent coffre, époque, réglage ; E est conditionnelle ; un jeton ne vit pas plus de 6 h (§ 6.4) |
| 5 | D, E, F sans contrôle du propriétaire | Retenu : jeton ET coffre de l'appelant, témoin de changement de compte (§ 6.4, § 12) |
| 6 | Boîte pleine | Retenu : conversion à toute ouverture, illisibles marqués et hors boîte, retrait groupé (§ 6.6, § 8, routes G, H, I) |
| 7 | L'interrupteur ne doit pas couper la lecture | Retenu : il coupe A, C, D, E seulement ; le retour arrière par l'image est encadré (§ 6.2) |
| 8 | « `cipherSize` exact » est faux | Retenu : la ligne ne garde que le palier ; la route D compte les octets reçus et les borne par lui (§ 6.4, § 6.6) |
| 9 | Deux DEK mêlées après une reprise | Retenu : une reprise crée une ligne neuve, donc un préfixe neuf ; l'ancien écrivain n'a plus de ligne (§ 6.4) |
| 10 | `KEPT` : commit perdu puis message supprimé | Retenu : contrôle avant E, retrait dû à la prochaine ouverture ; la limite est écrite (§ 8, § 11.13). Écarté : laisser le jeton retirer un élément validé, contraire à « retirer demande le code » |
| 11 | Un échec d'approvisionnement ne doit rien bloquer | Retenu : tâche détachée, pas d'épingle après un verrouillage, attente bornée à 3 s avant `lock` (§ 4) |
| 12 | Fraîcheur du statut lu par la porte | Retenu : 30 s ou relecture ; ce que voit l'utilisateur est écrit (§ 9.1, § 7) |
| 13 | Lot sans feuille ; `settle` du partage | Retenu pour le partage : `settle` à la fin seulement (§ 9.1). La liste avant dépôt est renvoyée à une décision produit, dite comme telle (§ 9.1) |
| 14 | Désactiver le réglage n'approvisionne rien | Retenu : approvisionnement et épingle dès la réussite de la route B (§ 4) |
| 15 | Authentification sous CK et non MK ; copie automatique | Retenu : l'écart est écrit et motivé ; la copie automatique est déclarée hors périmètre, avec la raison (§ 2) |
| 16 | § 11.1 trop pessimiste | Retenu : le porteur du seul jeton de compte ne forge que de l'illisible ; le serveur forge du lisible (§ 1, § 11.1) |
| 17 | Rouvrir l'enveloppe de conversion avant l'envoi | Retenu (§ 8) |
| 18 | « Annexe A de la RFC 9180 » | Retenu et mesuré : la combinaison n'est que dans `test-vectors.json` du CFRG ; le vecteur s'ouvre avec libsignal sous Node (§ 1, § 2.3) |
| 19 | Témoin de la suite exacte des requêtes | Retenu : bande témoin enregistrée avant le lot, reprise comprise (§ 9.3, § 12) |
| 20 | Faits vérifiés vrais | Pris tels quels ; deux relus ici (`vaultId` servi par le statut, `clientItemId` aléatoire des brouillons `KEPT`) |
| 21 | Tailles mesurées sous Node | Confirmé par une seconde mesure, étendue au vecteur CFRG et à une implémentation indépendante (§ 1) |
| 22 | Non vérifié | Retenu : chaque point est en § 14, marqué [supposé], avec son témoin en § 12 ; seul le vecteur CFRG en sort, pour Node |
| 23 | Ce n'est pas un audit tiers | Retenu : § 11 le redit, pour l'audit cryptographique externe comme pour l'avis juridique #11548 |

**Ajouts de la révision 2 que l'audit ne demandait pas** : la réparation d'une paire et `depositKeyTouch` (retirés en révision 3) ; la paire d'un dossier à code propre retirée du grant du coffre ; la règle du réglage reconnue à la MK ; le plafond de 6 h du jeton (retiré en révision 3) ; les routes H et I.

## Annexe B. Réponses à l'audit adversarial de la révision 2

Verdict reçu : accepté sous conditions. Trois bloquants, corrigés dans le corps :

| | Bloquant | Correction |
|---|---|---|
| C1 | Critique. Le nettoyage de la route D effaçait une part d'un élément déjà gardé (PUT lent, rejeu, validation, fin du PUT lent) | § 6.4, route D : après l'écriture, le fichier n'est retiré que si AUCUNE ligne ne porte plus cet `_id` ; une ligne vivante le garde, quels que soient son état et son jeton, et la réponse est `200`. Deux témoins (§ 12, « Part en retard ») |
| C2 | Élevée. Le retour arrière par l'image oubliait les dépôts en cours, qu'une ancienne passerelle valide en `COMMITTED` illisible | § 6.2 : interrupteur coupé, dépôts en cours purgés, compte étendu à `depositKeyId` présent, par une commande livrée au lot 2 avec son témoin. Le lot 2 se déploie interrupteur à `false`, ouvert seulement quand aucune instance antérieure ne sert |
| C3 | Élevée. Le plafond `2 × partCount` refusait sans fin un élément interrompu deux fois ; deux codes d'erreur se contredisaient | **Le plafond est retiré** (§ 6.4, § 6.6), plutôt que remis à zéro par jeton : plus de compteur, plus de code à trancher. § 7 gagne une ligne par défaut — tout refus non prévu mène au code — et la reprise compte dans le budget de jetons. Témoin : trois coupures, élément gardé et relu |

| # | Point | Réponse |
|---|---|---|
| 1 | État de B1 à B4 | Pris tel quel. B1 : fermé avec C2. B2 : fermé avec C3. B3 : reste à prouver sur un MongoDB réel (§ 12, § 14). B4 : fermé |
| 2 | `429` sans repli vers le code | Retenu : `429` tombe sur la ligne par défaut de § 7, flux du code pour le reste du lot. Le budget horaire passe au-dessus d'un partage de 100 fichiers (§ 6.6) |
| 3 | Le réglage survit à la destruction du coffre | Retenu : les trois champs s'effacent dans `beginErasure` ET dans `startSetup` (§ 4, § 6.1), un témoin passerelle pour chacun (§ 12) |
| 4 | La clé privée de dépôt survit à la fermeture d'un dossier à code propre | Retenu : elle s'efface aussi dans `closeCategories`, iOS et Android, et un témoin garde « sous-ensemble des dossiers dont CK est en mémoire » (§ 8) |
| 5 | Routes I et F : parts effacées avant la ligne | Retenu, en règle générale : ligne d'abord, sous condition, fichiers ensuite (§ 6.2, règle 6 ; § 6.4, routes F et I) |
| 6 | Le balayage du lot 0 supprime sans condition | Retenu : le lot 0 corrige `sweep()` selon la même règle 6 avant de le planifier (§ 6.6, § 13) |
| 7 | Plafond de 6 h incalculable sans l'heure d'émission | Écarté par suppression : le plafond est retiré, aucun champ n'est ajouté. D et E relisent l'état à chaque appel, et une reprise au même sceau rendait de toute façon un jeton neuf (§ 6.4) |
| 8 | Lignes de clé en double : `finishCodeChange` n'en écrit qu'une | Retenu, par le plus simple : exactement une ligne fait foi, sinon le dossier n'a pas de dépôt ; l'index unique est exigé avant la promotion (§ 6.1, § 6.2). `finishCodeChange` n'est pas modifié |
| 9 | `storageKey` écrit dans un second temps | Retenu : toute ligne créée par ce document naît avec un `_id` tiré d'avance et son `storageKey` ; la reprise par la route C répare un `storageKey` vide (§ 6.4) |
| 10 | Réparation d'une paire : à journaliser et plafonner ; `settledWrite` ne rend qu'un compte | Écarté par suppression pour la réparation : elle est retirée, avec `replaces`, `depositKeyTouch` et `KERNEL_DEPOSIT_KEY_IN_USE` ; l'appareil vérifie sa paire avant de l'envoyer (§ 4). Retenu pour le compte : une transaction s'arrête à la première écriture nulle (§ 6.2, règle 5) |
| 11 | Règle du réglage : (a) coffre détruit resservi, (b) version après restauration, (c) « le plus strict » | (a) écrit en § 11.5. (b) retenu : la route B accepte toute version strictement supérieure (§ 6.4). (c) retenu : on compare les modes des deux sceaux (§ 7, règle 1) |
| 12 | `status.unconverted` compte ce que la session ne voit pas : la conversion boucle | Retenu : arrêt à la première page vide de la route H, curseur `after`, une passe par ouverture (§ 6.4 H, § 8) |
| 13 | Relais de partage rejoué avec des identifiants neufs ; `400` de la route E absent du tableau | Doublons : écarté, et la cause retirée — `settle` revient à son moment d'aujourd'hui, donc plus de rejeu ; persister les `clientItemId` sans leur DEK ferait rencontrer au parcours du code une ligne scellée sous une autre clé (§ 9.1, § 11.17). `400` : couvert par la ligne par défaut (§ 7) |
| 14 | Exigences (2) et (3) | Pris tel quel. La bande témoin reste la seule preuve de (2) (§ 9.3, § 12) |
| 15 | Ce qui a tourné chez l'auditeur | Noté en § 14 : un modèle et un test sur double, hors dépôt, non rejoués ici |
| 16 | Non vérifié | Retenu : § 14, avec le rejeu HTTP des clients et le seuil du limiteur global en plus |
| 17 | Ce n'est pas un audit tiers | Retenu : § 11, inchangé. L'audit cryptographique externe reste requis avant la production |

**Mécaniques retirées par la révision 3** :

1. le plafond d'écritures de parts par élément (`depositPartWrites`) ;
2. le plafond de 6 h du jeton ;
3. la réparation d'une paire (`replaces`, `depositKeyTouch`, `409 KERNEL_DEPOSIT_KEY_IN_USE`) ;
4. l'attente sur `KERNEL_DEPOSIT_IN_PROGRESS` (`owner`, `retryAfterSeconds`, l'essai automatique, le texte `kernel.keep.inProgress`) : tout `IN_PROGRESS` mène au code ;
5. le `settle` du partage repoussé à la fin du dépôt.

Et une règle réduite : « quelle ligne fait foi » passe de trois cas à deux.

**Changements de la révision 3 que l'audit ne demandait pas**, à relire avec le même soin : les retraits 2, 3, 4 et 5 ci-dessus ; la réponse `200` de la route D pour une part en retard sous un `_id` vivant (l'audit laissait `403`) ; le verrou de la réservation porté par `depositPartSizes` lu ; le budget de jetons à 300 par heure et 1 000 par jour ; la vérification d'une paire avant son envoi ; la provenance persistée sans sceau ; les § 11.16 et § 11.17.
