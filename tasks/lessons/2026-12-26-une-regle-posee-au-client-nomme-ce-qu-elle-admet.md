## Une règle posée au client nomme ce qu'elle admet, pas ce qu'elle refuse

**Fait (#26586).** Une extension du client Prisma lit autrement les comptes des membres d'une conversation. Elle
écartait une forme connue pour être différente (`omit`) et prenait tout le reste. 41 tests et 150 sélections tirées
au hasard étaient verts. Une relecture indépendante a trouvé quatre formes que Prisma accepte et que la règle
rendait mal : un filtre `where` posé sur le compte, une sélection vide, les membres demandés à la suite de leur
conversation, et une page de membres sous une page de conversations.

**Pourquoi les tests étaient verts.** Le tirage au hasard ne tire que les formes que son auteur a en tête. La liste
des refus a le même défaut : elle s'arrête à ce qu'on connaît.

**Règle.**
- Une règle qui réécrit une demande liste les clés qu'elle SAIT rendre. Toute autre clé part telle quelle.
- La liste des formes possibles se lit dans le type généré (`Participant$userArgs`), jamais de mémoire.
- Une borne (`take`) se compte sur TOUT ce que la requête rapporte : 20 conversations de 100 membres en font 2 000.
- Le petit cas se mesure aussi : il est le plus fréquent. La première version accélérait 5 000 membres et ralentissait
  toutes les conversations de dix.
- Avant de coder, essayer le réglage natif et le mesurer : `QUERY_BATCH_SIZE` existe, et ne fait rien sur MongoDB.
