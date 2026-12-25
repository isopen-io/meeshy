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

- **Un `clientItemId` déterministe.** La réponse « déjà gardé » dirait au serveur, ou à qui tient le téléphone, ce que contient le Kernel. Et un envoi interrompu serait repris sous une autre clé : l'élément deviendrait illisible.
- **Une clé d'empreinte sur l'appareil**, pour reconnaître un doublon sans le code. Elle ouvrirait la même brèche, téléphone déverrouillé en main.
- **Le SHA-256 du fichier entier** : impossible dans un navigateur sans charger tout le fichier.

### Ce que les deux avis d'avant le code ont changé

Avis de `crypto-e2ee` puis d'`auditeur-adversarial`, le 2026-12-25, tous deux « bloquant avant code ».

| Point | Réponse |
|---|---|
| Empreinte à deux étages | Tient. Parts permutées, fichier vide et 7 Mio − 1 ajoutés aux vecteurs. |
| Origine et `_id` servis par le serveur | Tient. « Avec code » se prouve par l'AAD `dek:`. Un serveur qui sert deux ordres à deux appareils peut faire partir les deux copies : il peut déjà supprimer, c'est hors du modèle de menace. |
| Deux appareils qui ne comprennent pas la même marque retirent chacun une copie | **Corrigé.** Une marque présente mais non retenue est « douteuse » : elle ne cède pas et ne prend pas le rang « sans marque ». L'ordre ne dépend plus du lecteur. |
| Un champ plus récent se perd avec la ligne retirée | **Corrigé.** Une ligne qui porte un champ inconnu, à n'importe quel niveau, ne cède jamais (`whole`). |
| `sameVersion` ne voit ni l'auteur ni la citation | **Corrigé.** S'ajoutent : date d'envoi, type, conversation, compte de l'auteur (son nom s'il n'a pas de compte), invité, citation, auteur du transfert. |
| Retirer « sans marque avant marquée » de l'ordre | Refusé : la copie d'avant cette version doit rester (#26484). Le point précédent et le suivant couvrent le risque. |
| Exiger un corps identique si la survivante est sans code | Refusé dans la loi : presque tout message gardé deux fois resterait en double. **Reporté sur le retrait** : si la survivante est sans code et contredit ou ajoute quoi que ce soit, sauf `keptAt`, `addedAt`, `pad` et `object`, #26487 ne retire rien. |

### Ce que l'audit du lot fini a changé

Audit d'`auditeur-adversarial` du même jour, « bloquant », corrigé dans le lot.

| Point | Réponse |
|---|---|
| Une origine inconnue sur un appareil, connue sur l'autre : chacun retire une copie | **Corrigé.** Une ligne d'origine inconnue ne cède jamais. Elle peut rester, au rang d'un ajout sans code. Le test à deux appareils fait varier l'origine. |
| Le contrat du retrait n'exige pas les mêmes octets | **Corrigé.** Toujours les mêmes octets pour chaque pièce d'origine et pour un média. |
| Une clé écrite deux fois : `JSON.parse` garde la dernière, rien ne le garantit en Swift | **Corrigé.** Une clé répétée, à n'importe quel niveau, ne donne aucun objet. Swift a déjà ce détecteur dans `MeeshyE2EE` (`E2EEJSONDuplicateKeys`), à rendre accessible au Kernel dans #26486. |
| Aucun manifeste complet dans les vecteurs | **Corrigé.** Message complet, sticker, photo avec vignette et vidéo avec durée. |
| Règles sans vecteur | **Corrigé.** Choix en plus, sondage ou sticker d'un seul côté, latitude seule. |

### Ce que les deux relectures suivantes ont changé

Relectures indépendantes du même jour, « bloquant » sur le premier point.

| Point | Réponse |
|---|---|
| Un média illisible (`{}`, nom en nombre, taille qui contredit ses parts) recevait un objet : une bonne photo lui cédait | **Corrigé.** Un média que les apps n'ouvrent pas n'a pas d'objet. La loi valide son manifeste, comme `readKernelKept` valide un gardé. |
| Les specs disaient qu'une marque douteuse ne provoque aucun retrait | **Corrigé dans les textes.** Une exception, voulue : ajoutée avec code, la ligne douteuse fait partir une copie marquée ajoutée sans code. |
| Même `_id`, deux `clientItemId` : retirer l'une retirait celle qui reste | **Corrigé.** Une ligne ne cède jamais à une ligne de même `_id`. |
| « Vide vaut absent » et le genre de la marque d'un média sans vecteur | **Corrigé** : un vecteur pour chaque règle. |
| Conversion d'un dépôt sans vecteur | **Corrigé.** Les lignes des vecteurs disent ce qui a ouvert la clé (`openedBy`) ; chaque plateforme en tire « avec code ». |
| Un sticker aux `slots: {}` | Verdict écrit : la ligne ne cède jamais. Un double reste, rien ne se perd. |

### Conséquences

- **Une réponse peut rester en double.** Le texte de sa citation est celui que l'app affichait, donc parfois traduit entre deux gardes, et sa date manque quand le message cité n'était pas en mémoire. Un double visible vaut mieux qu'une perte.
- **Une traduction, une transcription ou une piste que seule la copie retirée portait est perdue.** C'est le choix de #26484, à redire au porteur avant #26487.
- Un ancien doublon sans marque ne part jamais seul.
- **#26058 devra poser la même marque** sur les médias copiés d'une conversation déplacée. Sinon une copie automatique doublera une garde à la main.
- Contrat du manifeste : avant, `{ name, mimeType, plainSize, addedAt, … }` ; après, le même avec `object?`. Un lecteur d'avant l'ignore, `kept.v` reste à 1. Aucune route, aucun schéma ne change.
- Un champ neuf du manifeste devra s'ajouter aussi aux listes de champs connus de la loi, sinon les lignes qui le portent ne céderont pas.
- Un audit cryptographique tiers reste requis avant toute promesse publique (#23878).
