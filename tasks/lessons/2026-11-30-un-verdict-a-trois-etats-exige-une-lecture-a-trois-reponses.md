## Un verdict à TROIS états exige une LECTURE à trois réponses

**2026-11-30 · #21083 · `services/gateway/src/socketio/handlers/StatusHandler.ts`**

Le dépôt sait déjà qu'un verdict de garde a trois états et non deux — `live` /
`gone` / `unknown` (`messageLiveness`), `complete: false` contre `[]`
(`scanActiveParticipants`), et les deux derniers s'arbitrent à l'opposé. #21083
demandait exactement cette forme sur la frappe : la ligne de participation du
frappeur prouve soit « inscrit », soit « invité de lien, donc sans cercle »,
soit rien — et c'est la troisième réponse qui héritait du régime le plus
permissif.

**La forme demandée était juste et, appliquée telle quelle, elle aurait cassé
tous les invités de lien.** La borne de la lecture nommait les lignes par
`{ userId: { in: boundedKeys } }`, et `Participant.userId` est NUL pour un
invité : sa ligne ne pouvait pas revenir. La projection ne ramenait pas `id` non
plus. Des trois cas de la table, la lecture n'en produisait que **deux** —
« inscrit » et « rien » — si bien que « fail-closed sur l'ignorance » aurait
classé tout invité en inconnu, donc sous la loi des cercles, laquelle ne nomme
personne pour un `Participant.id` : frappe tue pour tous ses lecteurs. Une fuite
bornée échangée contre une panne générale.

> La question à poser à tout enrichissement de verdict n'est pas **« mes trois
> cas sont-ils justes ? »** mais **« la lecture qui m'alimente peut-elle
> PRODUIRE mes trois cas ? »** — et elle se répond sur le `where` et le
> `select`, jamais sur le code qui les lit. Un verdict plus riche posé sur une
> lecture inchangée n'ajoute pas d'information : il renomme l'ambiguïté, en lui
> donnant l'apparence d'une décision.

**Et la régression est invisible à tout témoin de valeur — c'est mesuré.** Sous
la mutation qui retire l'élargissement de la lecture en gardant le verdict, le
témoin du cas « invité de lien » reste VERT : un double Prisma rend les lignes
qu'on lui dit de rendre, `id` compris, quel que soit le `select`. Le seul
instrument qui voit le défaut est un témoin de PROJECTION, posé sur la REQUÊTE.
C'est la règle du `CLAUDE.md` de la passerelle — « une lecture résolue se garde
par DEUX témoins, un de PROJECTION et un de VALEUR, et aucun ne subsume
l'autre » — rencontrée ici par l'autre bout : ce n'est pas la garde qui manquait
au témoin de valeur, c'est la lecture qui lui était indifférente.

### Les deux corollaires de harnais, trouvés dans le même lot

**Un témoin de confidentialité peut être VERT parce qu'il emprunte la branche du
défaut.** Les trois témoins du blocage de la frappe passaient par une fabrique
qui rendait la ligne du LECTEUR et pas celle du frappeur : ils exerçaient donc
la loi des invités de lien, c'est-à-dire la branche qu'un frappeur inscrit ne
doit jamais prendre. Verdict juste, scène fausse, et rien ne les confronte.
Devant un témoin de loi, demander : *sous quel régime ma fabrique fait-elle
tomber ce site, et est-ce celui de la scène que j'annonce ?*

**Extraire une loi dans une unité nommée peut coûter la visibilité qu'un
instrument avait sur elle.** `caller-keyed-door-sweep` relève les prédicats
d'identité écrits sur une liste nommée `participants` ; déplacer le prédicat
dans un helper dont le paramètre s'appelait `rows` a fait DISPARAÎTRE une entrée
de son inventaire gelé. Un cliquet qui maigrit se lit spontanément « un site
réparé » — c'était « un site sorti du champ ». Le paramètre garde donc le nom
que l'instrument sait lire, et la raison vit dans l'inventaire.
