## La jumelle était ÉCRITE dans le fichier que le correctif modifiait (2026-12-14, #23855)

Le défaut de casse de #23855 se corrige en une ligne dans
`utils/socket-helpers.normalizeConversationId` : un ObjectId rendu en minuscules.
Ce correctif **n'aurait atteint aucun des chemins du lot.**

`MeeshySocketIOManager` portait une COPIE PRIVÉE de la même fonction — sa règle,
son cache, son plafond, son repli — et c'est elle que reçoivent tous les handlers
que le manager câble (`normalizeConversationId: (id) => this.normalizeConversationId(id)`),
`LocationHandler` compris. La session de position en direct serait restée ouverte
sous sa clé en majuscules, et le lot aurait paru livré.

La jumelle n'était pas cachée. Elle était **nommée dans le fichier que le
correctif modifie**, deux lignes au-dessus de la fonction, par le commentaire du
cache partagé :

> `Mirrors the bound already applied to MeeshySocketIOManager's private duplicate of this cache.`

La question du dépôt — *cette entité a-t-elle une JUMELLE ?* — a donc été posée au
bon moment, mais elle aurait pu ne pas l'être : rien ne la déclenchait, parce que
le correctif tenait en une ligne et que le site modifié avait l'air d'être LE
site. **Un correctif d'une ligne ne se relit pas ; c'est exactement pourquoi il
mérite la question.**

> Devant un correctif posé dans une unité PARTAGÉE, la question n'est pas « ai-je
> trouvé la bonne unité ? » mais **« mes appelants reçoivent-ils CELLE-CI ? »**, et
> elle se répond en lisant ce que l'appelant a dans les mains, jamais ce que le
> module exporte. La réponse était dans un commentaire que je venais de lire.

La copie privée est partie : elle DÉLÈGUE. Une règle de normalisation en deux
exemplaires est une jumelle divergente dont la dérive ne rougit pas — et le budget
de taille rendait de toute façon l'ajout interdit sur un fichier de 3 562 lignes.

### Et un témoin peut être incapable de PASSER, pas seulement de tomber

Le témoin du « terme ATTEINT » a d'abord échoué **sur le code corrigé**, et la
cause n'était pas le code : le harnais figeait son horloge
(`now: () => NOW`) pendant que la minuterie, elle, était truquée. Le filtre de
vivacité du sac — `now < expiresAt` — restait donc vrai pour toujours, et aucune
implémentation n'aurait pu satisfaire l'assertion.

Le dépôt mesure beaucoup de témoins qui ne peuvent pas TOMBER. Celui-ci ne
pouvait pas PASSER, et le symptôme est le miroir exact du premier : on cherche le
défaut dans la production alors qu'il est dans l'instrument. **Quand une
assertion échoue sur un code qu'on vient de relire ligne à ligne, demander
d'abord ce que le harnais rend IMPOSSIBLE** — ici, qu'une horloge injectée doit
suivre les minuteries qu'on avance, parce qu'en production c'est la même horloge.
