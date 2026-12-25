# Appliquer une fiche, pas à pas

Une fiche se suffit : preuve, étapes, code avant/après, témoin, risque. Une fiche = un commit (ou une PR), jamais deux sujets ensemble.

## 1. Vérifier que le lot est libre

```bash
git fetch origin dev
node scripts/ci/lot-libre.mjs <numéro de l'issue> --moi <votre-branche>   # 0 : écrivez · 1 : cédez · 2 : lecture impossible
```

Poussez votre branche tôt, même avec le seul test rouge : c'est elle qui réserve le travail.

## 2. Relire avant d'écrire

1. Ouvrez les fichiers de la ligne « Où ». Les numéros de ligne datent du 2026-12-25 : cherchez le code cité, pas la ligne.
2. Si le code cité n'existe plus, arrêtez-vous et dites-le dans l'issue : un autre lot est passé.
3. Lisez « Correction apportée par la contre-vérification » quand elle existe : **elle l'emporte sur le « Correctif »**.
4. `<banc>/…` désigne un script de mesure de la relecture : il n'est pas dans le dépôt, et la fiche s'en passe. Rejouez la mesure avec le témoin.

## 3. Le test d'abord

1. Écrivez le témoin décrit par la fiche.
2. Lancez-le **avant** le correctif : il doit échouer, pour la raison annoncée.
   ```bash
   cd services/gateway && npx jest --config=jest.config.json -w 1 <chemin du test>
   ```
3. Écrivez le minimum de code pour le faire passer.
4. Retirez votre correctif un instant : si le test reste vert, il ne garde rien. Réécrivez-le.

**Pourquoi** : un test qui n'a jamais été rouge ne prouve pas qu'il protège quelque chose. Plusieurs défauts de cet audit vivaient sous des tests verts.

## 4. Les pièges qui reviennent

| Piège | Ce qu'il faut faire |
|---|---|
| `{ champ: null }` ne trouve pas un champ **absent** en base | `unsetOrNull('champ')` (`utils/prisma-unset.ts`) |
| `{ champ: { lte: date } }` trouve aussi un champ à `null` | `{ not: null, lte: date }` |
| `take` dans un `include` « plusieurs », avec plusieurs parents | une seconde lecture, bornée par la page |
| `participants: { some: … }` sur un chemin fréquent | résoudre d'abord les identifiants, puis `id: { in }` |
| lire un compteur, ajouter 1, réécrire | `{ increment: 1 }`, ou la condition dans l'`updateMany` |
| compter dans une `$transaction` interactive | l'écriture conditionnelle **sans** transaction autour |
| `void promesse` | toujours `.catch(...)` : sinon une erreur arrête tout le processus |
| une date écrite par `$runCommandRaw` | `{ $date: d.toISOString() }`, sinon elle se range en texte |
| une commande `find` brute | `batchSize` et `singleBatch`, sinon 101 lignes au plus |
| un double de test écrit à la main | `jest.requireActual` + la seule surcharge utile |
| un fichier de 1 000 lignes et plus | extraire d'abord, ajouter ensuite |

## 5. Vérifier

```bash
cd services/gateway
npx tsc --noEmit
npx jest --config=jest.config.json -w 2 <les suites qui touchent vos fichiers>
cd ../.. && node scripts/ci/gates-transverses.mjs gateway
```

- Une route ajoutée, déplacée ou gardée autrement : `npm run route-manifest:generate` (Node 22.19 ou plus).
- Sept suites échouent sur une machine sans `heif-convert`, `avifenc` ou `jpegtran` : ce n'est pas votre lot.
- `tsc-never-loaded-tests-ratchet` échoue quand la mémoire manque : relancez-le seul.
- Une fiche de performance se referme sur une **mesure** : même geste, même base, avant et après (`mesures.md`, § 6).

## 6. Livrer

1. Fusionnez `origin/dev` **dans** votre branche, gardez ses corrections, rejouez le § 5.
2. Message de commit : ce qui change pour l'utilisateur, puis `Closes #n` (ou `Refs #n` si l'issue garde du travail).
3. Commentaire de clôture : le test, la mesure, ce qui reste.
4. **Le dépôt est public.** Un défaut de sécurité ne s'écrit ni dans une issue, ni dans un commit, ni dans un rapport : il se remet au porteur en privé.

## 7. Quand s'arrêter et demander

- Le correctif change une réponse lue par une application déjà installée.
- Il touche des données de production, un droit d'accès, le chiffrement ou une migration.
- Le test passe au vert avant le correctif.
