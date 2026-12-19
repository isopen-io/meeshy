## 2026-12-13 — Un plafond est une SUPPRESSION, et une suppression d'état partagé est un ÉVÉNEMENT

Plafonner le registre des regards d'une socket (#23700). L'issue prescrivait le
site, avec une raison juste : `track` est **le site unique qui écrit les deux
exemplaires** du registre (la carte d'instance et le sac de grappe), donc le
seul d'où un plafond ne puisse pas les faire DIVERGER — l'invariant sur lequel
#23599 s'appuie tout entier.

Mesuré, cette forme **fabrique le défaut voisin**. `track` est synchrone ; y
laisser tomber la plus ancienne entrée ne retire rien de ce que les pairs ont
déjà affiché, et **rien ne l'éteindrait plus jamais** :

| ce qui devrait éteindre le point « ici » | ce qu'il fait d'une entrée tombée en silence |
|---|---|
| le `viewing:stop` ultérieur du client | `retract` ne diffuse que pour ce que la carte porte ENCORE ⇒ rien |
| le départ de la socket | `handleSocketDisconnecting` rétracte `[...viewing.conversationIds]` ⇒ rien |
| une péremption côté client | aucune — `viewing:activity` n'allume aucun point, il fait pulser ce qui est déjà là |

> **La question à poser à tout plafond n'est pas « où cette donnée s'écrit-elle ? »
> — qui rend le site de l'INVARIANT — mais « qui a appris ce que je m'apprête à
> oublier, et qui le lui dira ? ».** Le premier site est celui où le plafond ne
> peut pas MENTIR ; le second est celui où il ne peut pas fabriquer de FANTÔME,
> et c'est celui qui EFFACE.

Ici les deux se réconcilient : le plafond délègue à `retract`, qui efface les
deux exemplaires par leur site unique (`untrack`) **et** diffuse la rétractation
sous la même règle qu'une fermeture d'écran. L'invariant est renforcé, pas
contourné.

**Et une propriété tombe gratuitement, qui vaut d'être cherchée ailleurs : un
plafond qui se rétracte est SÛR même trop bas.** Un client légitime y perdrait
au pire un point qu'un instantané rétablit, jamais un point que rien n'éteint.
C'est le plafond SILENCIEUX qui aurait exigé la valeur la plus haute possible —
donc, paradoxalement, le choix de forme décide du dimensionnement, et non
l'inverse.

### Deux corollaires de mesure, du même lot

**Une valeur de plafond se dérive des clients, et un plist ne suffit pas à les
lire.** `UIApplicationSupportsMultipleScenes` est `true` dans l'`Info.plist`
iOS : un iPad peut donc afficher deux fenêtres Meeshy. Cela ne change RIEN au
compte des conversations annoncées, parce que `ConversationViewingReporter` est
un `.shared` par PROCESSUS, pas par scène, et qu'il ne tient qu'un
`viewingConversationId: String?`. Un plafond dimensionné sur la seule lecture du
plist aurait été juste par accident.

**Deux exemplaires exigent deux témoins, et le discriminant n'est pas évident.**
À un nœud, la même question lit les deux (la sonde consulte la carte locale,
puis la grappe — qui rend le sac de cette même socket) : un témoin de valeur ne
peut donc pas dire LEQUEL a été plafonné, et plafonner le seul sac resterait
vert. Le discriminant est la **lecture de grappe TOMBÉE** : sous un `io` qui
jette, le verdict ne peut plus venir que de la carte d'instance. *Sous quel
régime cette valeur ne peut-elle venir que de l'exemplaire que je prétends
garder ?*
