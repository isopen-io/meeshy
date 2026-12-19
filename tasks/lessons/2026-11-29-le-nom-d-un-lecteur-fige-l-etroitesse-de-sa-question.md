## Le NOM d'un lecteur fige l'étroitesse de sa question

**Date** : 2026-11-29 · **Lot** : #20906 · **Trouvé par** : l'audit adversarial
de #20855, en cherchant « de quelles autres façons un lien peut-il mourir ? »

### Le cas

Le dépôt a **une loi** pour « ce lien de partage admet-il encore ? » :
`guestAccessEnd`, qui juge les quatre morts d'un lien — échéance, fermeture,
suppression de la ligne, révocation différée. Les deux résolutions de session
l'appellent.

`withoutExpiredShareLinks` — la porte des **fichiers** et de quatre audiences —
ne lisait que l'échéance. Un lien qu'un admin venait de FERMER laissait donc ses
invités télécharger les fichiers de la conversation.

### Pourquoi personne ne l'a vu, et ce n'est pas de l'inattention

**Le nom disait la vérité.** « Sans les liens ÉCHUS » décrit exactement ce que la
fonction faisait. Un lecteur qui l'ouvre pour vérifier qu'elle est juste la
trouve juste : elle fait ce qu'elle annonce.

Ce que le nom ne dit pas, c'est la question que l'APPELANT pose. Les quatre
appelants demandent « à qui ai-je le droit de servir ceci ? » — et reçoivent la
réponse à « quels liens sont échus ? ».

> **Un nom qui décrit fidèlement une implémentation étroite protège cette
> étroitesse mieux qu'un nom faux.** Le nom faux attire une relecture ; le nom
> exact la décourage. La question à poser devant un helper de garde n'est donc
> pas « fait-il ce qu'il dit ? » mais **« ce qu'il dit est-il ce que son appelant
> demande ? »**.

Le corollaire pratique est bon marché : **quand deux sites lisent le même fait,
chercher celui qui en lit le PLUS et demander pourquoi l'autre en lit moins.**
Ici l'écart était de 1 colonne contre 4, et le lecteur riche portait déjà la loi.

### Le choix de forme : extraire la loi du LIEN de la loi de la SESSION

`guestAccessEnd` mêlait deux questions — le lien, et la participation (active,
jamais bannie). La porte des fichiers n'a besoin que de la première : ses
appelants posent déjà la seconde dans leur `where`, et leurs lignes ne
PROJETTENT pas toujours `isActive`/`bannedAt` — appeler la loi complète sur une
ligne non projetée l'aurait fait répondre « révoqué » pour tout le monde (le
piège du champ non projeté que le dépôt documente déjà).

D'où `shareLinkStillAdmits`, et `guestAccessEnd` qui en DÉRIVE en gardant
par-dessus la participation et la distinction de ses deux codes d'erreur.

**Le déménagement qui va avec, et sa raison** : la marge d'horloge de la
révocation différée a dû suivre la loi du lien, sinon la loi du lien aurait
importé de `guestAccessEnd`, qui importe d'elle. Un cycle d'imports est le
signal qu'on a extrait la mauvaise moitié — ou qu'il faut emmener ses outils.

### Et le témoin qui compte vraiment

Pas celui qui vérifie chaque mort séparément : celui qui **compare les deux
verdicts**. Pour chaque mort, la porte des fichiers refuse-t-elle exactement
quand la session refuse ?

Sans lui, les deux peuvent re-divergier sans que rien ne rougisse — et c'est
précisément ce qui s'est passé pendant toute la vie de `guestAccessEnd`.
