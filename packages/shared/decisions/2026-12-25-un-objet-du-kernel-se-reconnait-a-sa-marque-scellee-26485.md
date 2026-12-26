## 2026-12-25 : Un objet du Kernel se reconnaît à sa marque scellée, sur l'appareil (#26485)

**Statut** : Accepté. Loi et vecteurs livrés dans `packages/shared`. Les clients suivent (#26486 à #26489).

### Contexte

Décision du porteur du 2026-12-25 : « on ne garde qu'une copie d'un même objet dans Kernel, il faut détecter les duplicata et empêcher » (#26484). L'identifiant d'un élément est tiré au hasard à chaque garde : garder deux fois le même message fait deux copies.

### Décision

`packages/shared/types/kernel-object.ts` dit quel est l'objet d'une ligne, si deux gardes sont de la même version, et quelle ligne cède. Swift et Kotlin rejouent `fixtures/kernel-object.vectors.json`.

1. **Identité** : `message:`, `post:`, `community:` lus dans le corps, `media:` par l'empreinte du contenu.
2. **Empreinte à deux étages** : SHA-256 des SHA-256 des parts en clair de 7 Mio. WebCrypto ne hache pas au fil de l'eau ; ainsi un gros fichier ne se charge jamais en entier.
3. **Marque** : `object`, facultatif, au premier niveau du manifeste scellé. Seule une ligne marquée peut céder : les doublons d'avant ne partent jamais seuls.
4. **Ordre** : avec code, puis sans marque, puis le plus petit `_id`.
5. **La loi désigne, elle n'autorise pas.** Le retrait attend la relecture complète de #26487.

### Alternatives écartées

- **Un `clientItemId` déterministe pour une garde à la main.** La réponse « déjà gardé » dirait au serveur, ou à qui tient le téléphone, ce que contient le Kernel. Et un envoi interrompu serait repris sous une autre clé : l'élément deviendrait illisible. Seule la copie automatique de #26058 en a un (D5 de la conception) : il dérive d'une clé secrète, un envoi interrompu ne se reprend que si l'enveloppe s'ouvre, et la marque s'y ajoute.
- **Une clé d'empreinte sur l'appareil**, pour reconnaître un doublon sans le code. Elle ouvrirait la même brèche, téléphone déverrouillé en main.
- **Le SHA-256 du fichier entier** : impossible dans un navigateur sans charger tout le fichier.

### Ce que les deux avis d'avant le code ont changé

Le 2026-12-25, tous deux « bloquant avant code » : `crypto-e2ee` rendu à 12:43, `auditeur-adversarial` à 12:48. Premier commit du lot à 12:54 (`b4eada9c2d9`). Les repères entre parenthèses sont ceux des avis (Q, A : `crypto-e2ee` ; P : `auditeur-adversarial`), pour que chaque point ait sa réponse ici, sans autre document.

| Point | Réponse |
|---|---|
| Empreinte à deux étages (Q1) | Tient. Elle ne sort jamais du manifeste scellé. Parts permutées, fichier vide et 7 Mio − 1 ajoutés aux vecteurs. |
| Origine et `_id` servis par le serveur (Q2, P2) | Tient. Un `_id` mal formé ne cède ni ne reste ; il se compare en minuscules. « Avec code » se prouve par l'AAD `dek:`. Un serveur qui sert deux ordres à deux appareils peut faire partir les deux copies : il peut déjà supprimer, c'est hors du modèle de menace. |
| Deux appareils qui ne comprennent pas la même marque (A1, P1) retirent chacun une copie | **Corrigé.** Une marque présente mais non retenue est « douteuse » : elle ne cède pas et ne prend pas le rang « sans marque ». L'ordre ne dépend plus du lecteur. |
| Un champ plus récent se perd avec la ligne retirée (A2, P3) | **Corrigé.** Une ligne qui porte un champ inconnu, à n'importe quel niveau, ne cède jamais (`whole`). |
| `sameVersion` ne voit ni l'auteur ni la citation (Q4, P4) | **Corrigé.** S'ajoutent : date d'envoi, type, conversation, compte de l'auteur (son nom s'il n'a pas de compte), invité, citation, auteur du transfert. |
| Retirer « sans marque avant marquée » de l'ordre (Q3) | Refusé : la copie d'avant cette version doit rester (#26484). Le point précédent et le suivant couvrent le risque. |
| Exiger un corps identique si la survivante est sans code (Q3, P5) | Refusé dans la loi : presque tout message gardé deux fois resterait en double. **Reporté sur le retrait** : si la survivante est sans code et contredit ou ajoute quoi que ce soit, sauf `keptAt`, `addedAt`, `pad` et `object`, #26487 ne retire rien. |
| `wasE2EE` à comparer aussi (Q4a) | Refusé : une conversation chiffrée entre deux gardes ne change pas le message. |
| Traduction ou transcription que seule la ligne retirée portait (Q4c, P5) | Perte acceptée par #26484, à redire au porteur (voir « Conséquences »). |
| Ligne `newer` ou illisible (A3) | Suivi : elle n'a pas d'objet, donc ne cède ni ne reste. |
| Marque de média mensongère (A4) | Suivi : #26487 compare les octets, sort la menteuse de la liste et rejoue la loi. |
| Marque et même dossier (A5) | Tient. |
| Clé `object` en double (P2) | D'abord un seul vecteur ; refusée tout à fait après l'audit du lot fini. |
| Texte comparé selon la langue, même `clientItemId` sous deux `_id` (P6) | Suivi : comparaison exacte, et ces deux lignes n'en font qu'une. |

### Ce que l'audit du lot fini a changé

Audit d'`auditeur-adversarial` du même jour, rendu à 13:00, « bloquant », corrigé à 13:03 (`2c84b242307`).

| Point | Réponse |
|---|---|
| Une origine inconnue sur un appareil, connue sur l'autre : chacun retire une copie | **Corrigé.** Une ligne d'origine inconnue ne cède jamais. Elle peut rester, au rang d'un ajout sans code. Le test à deux appareils fait varier l'origine. |
| Le contrat du retrait n'exige pas les mêmes octets | **Corrigé.** Toujours les mêmes octets pour chaque pièce d'origine et pour un média. |
| Une clé écrite deux fois : `JSON.parse` garde la dernière, rien ne le garantit en Swift | **Corrigé.** Une clé répétée, à n'importe quel niveau, ne donne aucun objet. Swift a déjà ce détecteur dans `MeeshyE2EE` (`E2EEJSONDuplicateKeys`), à rendre accessible au Kernel dans #26486. |
| Aucun manifeste complet dans les vecteurs | **Corrigé.** Message complet, sticker, photo avec vignette et vidéo avec durée. |
| Règles sans vecteur | **Corrigé.** Choix en plus, sondage ou sticker d'un seul côté, latitude seule. |

### Ce que les deux relectures suivantes ont changé

Relectures indépendantes du même jour, « bloquant » sur le premier point, corrigées à 13:50 (`f0863ea4ac7`, `2258ff065b1`).

| Point | Réponse |
|---|---|
| Un média illisible (`{}`, nom en nombre, taille qui contredit ses parts) recevait un objet : une bonne photo lui cédait | **Corrigé.** Un média que les apps n'ouvrent pas n'a pas d'objet. La loi valide son manifeste, comme `readKernelKept` valide un gardé. |
| Les specs disaient qu'une marque douteuse ne provoque aucun retrait | **Corrigé dans les textes.** Une exception, voulue : ajoutée avec code, la ligne douteuse fait partir une copie marquée ajoutée sans code. |
| Même `_id`, deux `clientItemId` : retirer l'une retirait celle qui reste | **Corrigé.** Une ligne ne cède jamais à une ligne de même `_id`. |
| « Vide vaut absent » et le genre de la marque d'un média sans vecteur | **Corrigé** : un vecteur pour chaque règle. |
| Conversion d'un dépôt sans vecteur | **Corrigé.** Les lignes des vecteurs disent ce qui a ouvert la clé (`openedBy`) ; chaque plateforme en tire « avec code ». |
| Un sticker aux `slots: {}` | Verdict écrit : la ligne ne cède jamais. Un double reste, rien ne se perd. |

### Ce que le dernier passage a changé

`auditeur-adversarial` et relecteur du même jour, rendus à 13:58 : des points mineurs, et trois lois fausses que les vecteurs laissaient passer.

| Point | Réponse |
|---|---|
| Deux ajouts sans code du même média sous deux noms ou deux sources restent en double, et D2 ne le disait pas | **Écrit dans D2 et au § 8 du dépôt sans code.** La règle du retrait ne change pas : le déposant n'est pas authentifié, et un faux nom prendrait la place du vrai. C'est la loi qui les reconnaît, le retrait qui s'abstient. Revenir sur ce choix appartient à #26487. |
| « é » composé et décomposé couverts seulement dans le texte du message | **Corrigé.** Un vecteur pour chaque texte comparé, pour l'identifiant, la marque et le `clientItemId`. Un miroir Swift écrit avec `==` tombe. |
| Une moitié d'emoji isolée (demi-paire Unicode) dans un nom coupé : verdict non écrit | **Corrigé dans la loi** : aucun objet. JavaScript la lit, `JSONDecoder` de Swift refuse tout le manifeste (vérifié sous macOS 27) ; la copie que l'iPhone ouvre aurait cédé à celle qu'il n'ouvre pas. |
| Remplissage de la vignette sans témoin | **Corrigé** : `A===`, `====` et `AA=A` sont illisibles. |
| Rang d'une marque douteuse sans vecteur | **Corrigé** : trois scènes, dont une douteuse avec code devancée par une ligne sans marque avec code. |

### Ce que l'audit de la version finale a changé

`auditeur-adversarial` (15:56), relecture jumelle et recette du même jour, sur `efd020dab63` : des points mineurs, aucun bloquant. Tous ne visent que des manifestes fabriqués ou de futurs miroirs ; aucune app n'écrit ces formes.

| Point | Réponse |
|---|---|
| `pad` jamais typé : une bonne copie cédait à une copie au bourrage en 600 listes, que l'iPhone n'ouvre pas | **Corrigé dans la loi** : un `pad` présent qui n'est pas un texte ne donne aucun objet. Rejoué sous macOS 27 : `JSONDecoder` refuse tout le manifeste. |
| `addedAt: 1e-400` : JavaScript lit zéro, Swift refuse | **Corrigé dans la loi, pour tout nombre** : la latitude d'un lieu ou le rang d'une pièce ouvraient la même brèche. Trop grand ou trop petit pour un double, un nombre ne donne aucun objet. Rejoué : Swift refuse `1e-400` en date, kotlinx 1.7.3 lit `0.0`. Un miroir Swift bâti sur `StickerJSONValue` voit ce nombre en `.unreadable`. |
| `plainSize: 10.0` d'un média : aucun vecteur ne tranchait | **Corrigé dans la loi** : aucun objet. Exécuté : le décodeur `Long` de kotlinx 1.7.3, celui de l'app Android, refuse `10.0` ; Swift l'accepte. `plainSize`, `width`, `height` et `durationMs` d'un média s'écrivent en chiffres seuls, donc `1e1` est refusé aussi. Un gardé n'est pas visé : ses trois lecteurs passent par un nombre à virgule. |
| Un champ inconnu nommé `__proto__`, vide, passait pour connu | **Corrigé dans la loi** : seuls les champs écrits se comparent. |
| `_id` en majuscules du côté de la ligne qui céderait, sans vecteur | **Corrigé** : la scène symétrique. La loi était juste. |
| Clé répétée avec un blanc avant les deux-points, sans vecteur | **Corrigé** : une espace, un saut de ligne, et un cas sans répétition. La loi était juste. |
| Texte comparé sans sa casse ou sans ses espaces de bord, sans vecteur | **Corrigé** : deux vecteurs. La loi était juste. |
| D5, que lira #26058, ne disait rien de la marque ni de l'exception | **Corrigé** dans D5 et ci-dessus. |
| Deux lignes peuvent désigner deux survivantes différentes (une douteuse avec code, deux marquées avec code, un dépôt marqué) | Voulu : la douteuse fait partir un dépôt, jamais un ajout avec code. Les deux désignées restent, rien ne se perd. |

### Ce que les derniers relevés ont changé

Dernier audit (18:01) et dernière relecture (18:03) du 2026-12-25, sur `50bceb739ab` : six points mineurs, aucun bloquant. Réponses du 2026-12-26.

| Point | Réponse |
|---|---|
| Aucune scène « marque douteuse et origine inconnue » | **Corrigé** : deux scènes. La loi était juste. |
| Un média aux 512 listes imbriquées dans un champ inconnu : la bonne copie lui cédait | **Corrigé dans la loi** : au-delà de 64 niveaux, aucun objet. Rejoué sous macOS 27 : `JSONDecoder` lit 511 listes dans un champ, et refuse le manifeste à 512. |
| Un octet UTF-8 invalide, remplacé au décodage, donnait un objet | **Écrit dans le contrat** : l'appelant décode strictement. La loi reçoit un texte, elle ne peut plus voir l'octet. Rejoué : Swift refuse l'octet dans un champ qu'il lit ; dans un champ inconnu, il ouvre le manifeste. La loi reste du côté sûr. À tenir par #26487 et par chaque miroir. |
| #26485 disait encore deux règles d'avant l'audit | **Amendée** en commentaire : une origine inconnue ne cède jamais ; une marque douteuse avec code fait partir un dépôt marqué. |
| Deux ajouts sans code peuvent aussi rester en double pour des votes, un nom affiché ou une vignette | **Écrit** dans « Conséquences ». Même raison que pour le nom : le déposant n'est pas authentifié. |
| Coût quadratique de `supersededBy` sur un Kernel entier | **Écrit dans le contrat** : l'appelant groupe par `reading.object`. |

Audit final du 2026-12-26, sur `104d5c7d157` : non bloquant. 76 mutations jouées, aucune perte de copie sur 314 432 combinaisons de trois lignes et d'appareils.

| Point | Réponse |
|---|---|
| `TextDecoder` strict retire un BOM de tête, qu'Android refuse | **Corrigé** : `ignoreBOM: true` au contrat, et un cas dont le manifeste commence par un BOM. |
| Quatre règles sans cas : niveaux d'objets, crochets dans un texte, auteurs sans compte de noms différents, `_id` hors hexadécimal | **Corrigé** : un cas chacune. |
| Le web (`kernel-crypto.ts`) et Android (`KernelCrypto.kt`) décodent sans rigueur aujourd'hui | **À faire avec les miroirs** : décodage strict et groupement par objet écrits dans #26486 à #26489. |
| Android lève une `StackOverflowError` vers 5 000 listes imbriquées | **À faire** : le miroir Kotlin compte les niveaux avant d'analyser (#26488). |

### Ce que l'audit du miroir iPhone a changé (#26486)

`auditeur-adversarial` du 2026-12-26, sur `28d8843f492` : non bloquant pour `dev`. 280 000 manifestes et 130 000 listes croisés avec la loi TypeScript.

| Point | Réponse |
|---|---|
| Un portrait ou une vignette de gardé au remplissage de trop (`AAAA==`) : `Data(base64Encoded:)` l'accepte, le web et Android refusent. Sur l'iPhone, la bonne ligne aurait cédé à celle que les autres n'ouvrent pas | **Corrigé** : aucun objet, l'élément reste lisible. Huit cas communs, plus la virgule finale et la moitié d'emoji dans un champ inconnu. |
| Le refus d'une moitié d'emoji tenait au décodeur du système | **Corrigé** : le parcours d'octets la refuse lui-même. |
| Les messages portent leur marque avant que l'app reconnaisse leurs doublons : une version publiée entre les deux aurait laissé des copies marquées, dont #26487 aurait retiré une | **Corrigé** : l'app cherche aussi les messages avant de garder, dans la même livraison. Les médias restent sans marque jusqu'à leur recherche. |
| Garder avec le code un message que seule une ligne sans code contient | Reconnu si la version est la même. Sinon il se range à côté : qui ajoute sans code ne s'authentifie pas, sa ligne ne prend la place de rien. |
| Relire un manifeste d'1 Mio coûte 10 ms | L'ouverture d'un élément ne calcule plus son objet. La composition d'un texte d'1 Mio (15 ms) reste sur le fil principal, cas que personne n'a encore produit. |

### Conséquences

- **Le même média ajouté deux fois sans code, sous deux noms ou deux sources, reste en double** tant qu'aucune copie ne fut ajoutée avec code. De même pour un message dont les votes, un nom affiché ou une vignette ont changé entre les deux ajouts.
- **Un nom ou un texte se coupe entre deux caractères, jamais au milieu d'un emoji** : à respecter par chaque client qui écrit un manifeste (#26486, #26488), sinon l'iPhone ne l'ouvre pas.
- **Une réponse peut rester en double.** Le texte de sa citation est celui que l'app affichait, donc parfois traduit entre deux gardes, et sa date manque quand le message cité n'était pas en mémoire. Un double visible vaut mieux qu'une perte.
- **Une traduction, une transcription ou une piste que seule la copie retirée portait est perdue.** C'est le choix de #26484, à redire au porteur avant #26487.
- Un ancien doublon sans marque ne part jamais seul.
- **#26058 devra poser la même marque** sur les médias copiés d'une conversation déplacée. Sinon une copie automatique doublera une garde à la main.
- Contrat du manifeste : avant, `{ name, mimeType, plainSize, addedAt, … }` ; après, le même avec `object?`. Un lecteur d'avant l'ignore, `kept.v` reste à 1. Aucune route, aucun schéma ne change.
- Un champ neuf du manifeste devra s'ajouter aussi aux listes de champs connus de la loi, sinon les lignes qui le portent ne céderont pas.
- Un audit cryptographique tiers reste requis avant toute promesse publique (#23878).
