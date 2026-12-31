## 2026-12-30 — Un champ qui change de sens casse le lecteur qui lui faisait dire autre chose

**Fait (2026-12-30, #26920).** Depuis #14309, la bannière d'un message n'en dit plus le texte mais une synthèse
(« Message texte », « Petit mot reçu »). Android rangeait `body`, le texte de cette bannière, dans le fil comme s'il
était celui du message : tous les fils ouverts sans réseau n'affichaient plus que ces libellés. Le vrai texte voyageait
déjà dans la même charge (`data.content`, `data.originalLanguage`) ; iOS le lisait, Android ne le décodait pas.

- Aucun témoin n'a rougi : ceux d'Android composaient eux-mêmes une charge où `body` valait le message.
- Le message entier, rapatrié pour le même push, était jeté parce que la ligne minimale occupait déjà sa place.

**Règles.**
1. Changer ce que DIT un champ servi se traite comme le retirer : chercher ses lecteurs sur les trois clients
   (`git grep` du nom dans `apps/ios`, `apps/web`, `apps/android`), y compris ceux qui l'ÉCRIVENT quelque part.
2. Un texte de bannière ne se range jamais dans un fil. Ce qui s'affiche dehors et ce qui se garde sont deux champs.
3. Le témoin d'un lecteur de push donne à `body` et à `content` deux valeurs DIFFÉRENTES ; égales, il ne prouve rien.
4. Une ligne minimale se complète, elle ne ferme pas la porte au message entier qui arrive après elle.
5. Corriger l'écriture ne répare pas les téléphones déjà touchés : le lot porte aussi le nettoyage des lignes fausses.
