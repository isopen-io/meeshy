## Une garde attachée à un MÉCANISME disparaît avec lui ; attachée au GESTE, elle le suit

*2026-12-19, lot #24933 (cycle 314) — la réunion des deux files durables hors
ligne d'iOS.*

**Le fait**

`SettingsActionQueue` portait une garde de sécurité explicite
(`AuthManagerLogoutSettingsQueuePurgeTests`, fiche outbox-02) : la fin de session
devait purger la file, parce que son fichier ne porte ni `userId` ni jeton et que
son rejeu part sous le jeton de la session COURANTE. Sans purge, un
`PATCH /users/me` composé hors ligne par le compte A s'applique au profil du
compte B.

Le lot retirait cette file au profit de l'`OfflineQueue`, elle-même purgée à la
fin de session. Tout semblait donc couvert. **Ce ne l'était pas** : le lot garde
un chemin de LECTURE du même fichier (la migration des lignes gravées par les
versions antérieures), qui s'exécute au démarrage SUIVANT. Retirer la file en
retirant sa garde aurait rouvert exactement la porte que la garde fermait,
une couche plus bas et un lancement plus tard.

**Pourquoi c'était invisible**

La garde était écrite *contre un mécanisme* — « le logout purge
`SettingsActionQueue` » — et non *contre un geste* — « une édition de réglages
composée par un compte ne part jamais sous un autre ». Quand le mécanisme
disparaît, la garde ne rougit pas : **elle n'a simplement plus de sujet**, et son
fichier de test devient supprimable sans que rien ne proteste.

Les deux formulations gardent la même chose tant que le mécanisme existe. Elles
divergent au moment précis où il change — c'est-à-dire au moment où on a le plus
besoin d'elle.

**La règle**

**Avant de retirer un mécanisme, lister les gardes qui le NOMMENT, et pour
chacune demander : que gardait-elle VRAIMENT ?**

- si elle gardait le mécanisme → elle part avec lui ;
- si elle gardait une propriété du GESTE → elle doit être réécrite contre le
  nouveau chemin, dans le même commit, avant que le mécanisme parte.

Le discriminant n'est pas le nom du test mais sa phrase d'échec : « la file X
n'est pas purgée » part avec X ; « une édition du compte A ne doit pas s'appliquer
au compte B » survit à tout.

**Deux voisines, trouvées dans le même lot**

1. **Une garde dont le corpus est une LISTE perd son sujet en silence.**
   `QueueDrainReachabilityGuardTests` énumérait ses suspects à la main, et le
   seul membre de la liste était la file partie : la boucle ne tourne alors sur
   rien, et *un témoin qui ne garde plus rien reste VERT*. Corrigé en dérivant le
   corpus du contenu, avec un témoin de non-vacuité à côté — même forme que la
   non-vacuité d'`OutboxEnqueuerSweep` (#24895) et que celle de
   `lot-libre.mjs` (#24791).
2. **Un balayage de répertoire non RÉCURSIF présente une vue incomplète comme un
   verdict.** `OutboxLogoutHookCoverageTests` lisait
   `contentsOfDirectory(at: Persistence)` — le premier niveau seulement — pour
   répondre à « existe-t-il un magasin persistant non classé ? ». Un magasin
   rangé dans `Persistence/Mutations/` lui était donc invisible, et sa réponse
   « aucun » n'était pas une mesure. C'est la leçon du relevé partiel
   (`un-releve-qui-lit-sa-vue-locale-du-distant-la-presente-comme-le-distant.md`)
   portée à un `FileManager` : *que rend ce balayage quand son corpus est
   amputé, et cette sortie se distingue-t-elle de « rien à signaler » ?*

**Corollaire de forme**

Une purge n'est pas toujours une méthode d'INSTANCE. Un reliquat sur disque n'a
pas d'acteur pour le tenir : il s'efface par une fonction de type. Un balayage
qui cherche `public func clearAll` ne la verra jamais — la signature cherchée est
elle-même une hypothèse sur la forme de la réponse.
