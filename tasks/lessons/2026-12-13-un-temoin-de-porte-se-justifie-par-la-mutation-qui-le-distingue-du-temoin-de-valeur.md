## 2026-12-13 — Un témoin de PORTE se justifie par la mutation qui le DISTINGUE du témoin de valeur

*Mesuré en livrant #23781 (l'accusé REST d'édition porte « rien n'a pu être
établi »).*

### Ce qui s'est passé

`PUT /messages/:messageId` ne déclare **aucun bloc `response:`**. Le champ neuf
du lot traversait donc par une ABSENCE de déclaration, et j'ai posé un témoin de
PORTE — qui lit la déclaration de route par `onRoute` au lieu de lire une valeur
— avec cette justification écrite en tête du fichier :

> le jour où quelqu'un donne un schéma à cette route, fast-json-stringify
> supprimera le marqueur, **et aucun témoin de valeur ne tombera**.

**Faux.** Mesuré en jouant la mutation : sous un schéma MUET sur le marqueur,
les deux tombent — le témoin de valeur voit parfaitement le champ supprimé,
puisqu'`app.inject()` est en aval du sérialiseur et que le champ n'arrive plus.

### Pourquoi c'est une leçon et pas une coquille

La phrase fausse ne rendait pas le témoin inutile : elle le rendait
**injustifié**. Un lecteur qui l'aurait crue aurait conclu que le témoin de
valeur ne couvre rien dans cette famille — et aurait pu retirer le témoin de
porte en pensant retirer un doublon, ou le recopier ailleurs sur une raison qui
n'y tient pas non plus.

Le dépôt l'a déjà écrit d'un lot de débit : **une justification fausse coûte
plus cher que l'absence de justification**, et les deux étaient vérifiables en
une commande.

### Le discriminant

**La question n'est pas « ce témoin garde-t-il quelque chose ? » mais « quelle
mutation le fait tomber SEUL ? »** — et elle se répond en jouant cette mutation,
pas en la raisonnant.

Ici, la réponse existait et n'avait pas été cherchée : un schéma **OUVERT**
(`additionalProperties: true`). Mesuré — le champ PASSE, les trois témoins de
valeur restent **VERTS**, et seul le témoin de porte rougit. C'est donc bien un
AUTRE filet, et sa vraie nature apparaît du même coup : une **sur-approximation
assumée**, qui rougit sur tout schéma ne nommant pas le marqueur, *y compris
celui qui le laisserait passer*. Sa valeur n'est pas de prouver une fuite mais
d'être le fil de déclenchement du « piège armé » du cycle 84 .

Formulée en règle : **deux témoins ne sont des filets distincts que si l'on
connaît une mutation qui en fait tomber un sans l'autre.** Tant qu'on ne l'a pas
nommée, on a un doublon dont on ignore qu'il en est un — ou un filet distinct
dont on ne sait pas dire ce qu'il attrape.

### Corollaire sur la forme d'une mutation

En cherchant cette mutation, la première écrite (`A || Boolean(x)` posé HORS de
la chaîne de garde) a fait tomber trois témoins d'un autre lot — non parce que la
propriété était violée, mais parce que la mutation **levait** sur une charge
`null` que la garde protégeait. Un rouge collatéral dû à la forme de la mutation
se lit comme un signal sur le code.

**Une mutation se pose DANS la garde qu'elle prétend affaiblir**, sans quoi elle
ne mesure pas la propriété mais l'absence du garde-fou qu'elle vient d'enjamber.
