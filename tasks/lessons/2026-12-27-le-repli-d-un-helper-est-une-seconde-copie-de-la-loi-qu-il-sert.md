## Le repli d'un helper est une seconde copie de la loi qu'il sert (2026-12-27, #25144, #26599)

**Le fait.** Quatre relectures indépendantes du lot « trois lois communes de la rangée » n'ont
rien trouvé de bloquant ; la relecture correctrice qui a suivi a pourtant trouvé trois défauts
de la MÊME forme, un par plateforme, que les gates ne voyaient pas :

| plateforme | le repli écrit dans le helper | ce que la loi dit |
|---|---|---|
| web, grille de médias | `pieceAspectRatio()` rendait un carré pour une pièce sans dimensions | la loi pose une pièce sans rapport à 4/3 (`MEDIA_GRID_FALLBACK_RATIO`) |
| web, suite d'un message | `suiteAround()` n'envoyait pas le fuseau du lecteur à `continues()` | la suite se lit dans le calendrier du lecteur, pas dans celui du poste |
| Android, rythme | `STRIP_GAP` et le défaut de `contentLift` lisaient le rythme Script : `contentLift` rendait 36 | Focal, seul mode qui porte la bande basse, lit le rythme aéré : 37, comme iOS |

Le premier est le plus net : chaque case DÉCLARAIT son rapport par `data-piece-ratio`, valeur que
l'aperçu d'appui long (`unfoldGrid`) et le gate navigateur (`lawGridOf`) relisent comme ENTRÉE de la
loi. Pour une pièce sans dimensions, la grille posait un 4/3 et l'aperçu dépliait un carré. Aucun
témoin ne tombait : toutes les pièces des fixtures de grille (`fixtures-media-grid.ts`) portent leurs dimensions.

**La règle.**

> Un repli ou un paramètre par défaut qui REMPLACE une entrée d'une loi partagée est une seconde
> copie de cette loi. Il lit la constante de la loi — ou c'est l'appelant qui le choisit, jamais le
> helper — et un témoin de liaison tient la constante locale égale à celle de la loi.

Appliqué : `pieceAspectRatio(attachment, unknown = SQUARE)` laisse l'appelant dire le repli ; la
grille passe `MEDIA_GRID_UNKNOWN_PIECE_RATIO` (la loi écrite en CSS), le solo garde son carré, et
`media-grid-layout.test.ts` lie la constante à `MEDIA_GRID_FALLBACK_RATIO`.

**Comment on l'a su.** Pas en relisant la loi, qui était juste et rejouée par ses vecteurs, mais en
demandant, pour CHAQUE appelant : *que fait-il quand une entrée MANQUE ?* — pas de dimensions, pas
de fuseau, pas de densité. La réponse est presque toujours un littéral posé là pour un autre usage.

**Le signe qui l'annonce.** Un paramètre optionnel dont le défaut est un littéral (`= SQUARE`,
`?? '1 / 1'`, `rhythm: FocalRowRhythm = FocalRowRhythm.script`) dans une fonction qui alimente une loi ; et un gate dont TOUTES les
fixtures fournissent l'entrée qu'il prétend défendre — il juge la loi là où elle est sûre, jamais là
où son appelant la contredit.
