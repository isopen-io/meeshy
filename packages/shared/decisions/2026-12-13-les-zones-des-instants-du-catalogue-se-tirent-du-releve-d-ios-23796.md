## 2026-12-13 : Les zones des Instants du catalogue se tirent du relevé d'iOS, et une zone peut pencher de 45° au plus (#23796)

**Date** : 2026-12-13 · **Issue** : #23796 · **Statut** : appliqué

### Contexte

Deux fichiers décrivaient les mêmes lignes de données des Instants du catalogue :
`apps/web/public/stickers/catalogue/instants.json` (66 Instants, écrit à la main
par un atelier, lu par `generate:sticker-packs`) et
`apps/web/public/stickers/catalogue/instants-lignes.json` (609 dessins, relevé
par `apps/web/scripts/catalogue-instants.ts`, lu par iOS). Deux films sans donnée
en sortaient aussi : `films-instants/` pour iOS, et le film publié du pack, dont
la conversion 512 effaçait elle-même les groupes `t:<i>`.

### Décision

1. **Le relevé d'iOS est la seule description.** `instants.json` sort du dépôt.
   `zonedCatalogueInstants` et `catalogueInstantZones`
   (`utils/sticker-catalogue-instants.ts`) projettent chaque ligne de donnée du
   relevé en zone sur la toile de 512 : centre et inclinaison lus dans la
   matrice de la ligne, taille de police = taille dessinée × échelle, encre =
   dernière couche, graisse depuis la police, texte par défaut = celui du
   dessin. Deux zones qui se chevauchent se partagent l'espace sur l'axe où
   elles se chevauchent le moins.
2. **Le film publié du pack est le film sans donnée d'iOS.** La conversion 512
   prend `films-instants/<étagère>/<nom>.lottie` pour chaque item à zones ; elle
   n'efface plus rien elle-même, elle retire seulement les noms de groupes
   (`nm`), que les bornes de publication refusent.
3. **Une zone peut pencher** : `rotation` optionnelle, en degrés, entre −45 et
   45, autour du centre de sa boîte. 424 des zones relevées penchent. Un client
   qui ne la lit pas l'ignore (`z.object` et le lecteur Swift laissent passer
   une clé inconnue) et écrit droit : le texte reste lisible.
4. **Les noms de zone sont `ligne1`, `ligne2`, `ligne3`.** Le motif des slots
   refuse le point de `ligne.1` ; le pont des anciens identifiants vers les
   références de pack devra traduire `ligne.N` en `ligneN`.
5. **Un Instant ne reçoit pas de zones** quand une zone ne dirait pas ce que le
   dessin montre : une horloge ou un afficheur tracés, une ligne en plusieurs
   parties, un chemin ou un texte en forme, un même slot écrit deux fois, plus
   de trois slots, une inclinaison de plus de 45°, ou deux zones qu'on ne peut
   séparer sans passer sous 32 px. Il garde alors son film d'exemple. Les packs
   écrits dans la langue du lecteur (calendrier, moqueurs) n'ont pas de zones :
   leurs films sans donnée n'existent qu'en français.

### Conséquences

- Toute modification du relevé ou de `films-instants/` se rejoue par
  `bun scripts/sticker-rescale/run.ts` puis `bun run generate:sticker-packs` ;
  le témoin du registre le dit (une ligne déplacée déplace la zone).
- Les marques `data-t` des SVG restent : les retirer changerait l'empreinte que
  le relevé garde de chaque dessin.
- La police de la zone, les majuscules, le halo et l'interlettrage ne voyagent
  pas encore (#23530).
