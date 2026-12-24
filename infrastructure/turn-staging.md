# Le relais TURN de staging (#11278, #24188)

Le staging a son propre coturn, `meeshy-coturn-staging`, distinct de celui de la
production (`meeshy-coturn`), qui tourne sur le même hôte (#9232).

| | production | staging |
|---|---|---|
| conteneur | `meeshy-coturn`, réseau hôte | `meeshy-coturn-staging`, réseau hôte |
| écoute | `*` : 3478, 3479, 5349, 5350 (UDP/TCP) | `157.230.15.51` seule : 3480 (UDP/TCP) |
| destinations des relais | tout sauf les plages internes | idem ; sur l'adresse publique de l'hôte, en UDP, **les seuls ports 40000-40099**, réservés aux relais de staging par le noyau (pare-feu et plage réservée, ci-dessous) |
| plage de relais | 49152-65535/udp | 40000-40099/udp |
| relais TCP (RFC 6062) | refusé par le gabarit (`no-tcp-relay`, #26141) ; l'hôte attend le feu vert (§ Production) | refusé (`no-tcp-relay`) |
| secret | `TURN_SECRET` du `.env` de production | `TURN_SECRET` du `.env` de staging (distinct, 64 caractères) |
| TLS | 5349 (certificat déposé par Traefik) | 443, terminé par Traefik (`turn.staging.meeshy.me`) |

Fichiers : le gabarit `infrastructure/config/turnserver.staging.conf`, et les
services `coturn-staging` et `turn-tls-staging` de
`infrastructure/docker/compose/docker-compose.staging.yml`. Le compose de l'hôte
(`/opt/meeshy/staging/docker-compose.yml`) DIVERGE du dépôt : on y recopie ces
services à la main, car le déploiement de la CI ne les crée pas.

Ce que « ses propres ports » veut dire : coturn-staging écoute et relaie **depuis**
l'adresse publique et **depuis** des ports que la production n'a pas. Cela vaut de la
SOURCE, pas de la DESTINATION. Un relais peut viser 157.230.15.51 sur n'importe quel
port, que ce soit le 3478 du coturn de production ou ses relais 49152-65535. Le
noyau livre ces paquets par `lo`, hors d'ufw. C'est le pare-feu de l'hôte qui ferme ce
chemin (§ « Pare-feu de l'hôte »), et aucune garde du dépôt ne peut le voir.

Gardes : `services/gateway/src/__tests__/unit/config/staging-turn-over-443.test.ts`
(ports disjoints de la production, adresse publique seule, ni TLS, ni DTLS, ni port
alternatif, ni relais TCP, routeur `HostSNI` étroit, et le script de démarrage JOUÉ
par `/bin/sh` : il refuse tout secret qui n'est pas 64 caractères hexadécimaux
minuscules, et toute adresse qui n'est pas une IPv4 hors 0.0.0.0)
et `prod-data-network-isolated.test.ts`. Ce dernier n'admet le réseau hôte que pour
`coturn-staging`, et seulement sous sa **forme canonique** : le service entier,
comparé ligne à ligne (commentaires et lignes vides exceptés) à une copie tenue dans
le témoin. Une ligne de plus, en moins ou changée (`volumes_from`, `uts`, `privileged`,
une commande glissée avant `exec`, un `sed` qui retire `denied-peer-ip`) fait tomber
l'exception. Changer ce service oblige donc à changer la copie, et à la faire relire.
Un autre service qui emprunte sa pile réseau (`network_mode: service:coturn-staging`,
dans le compose ou dans une surcouche) hérite de l'hôte sans hériter de l'exception :
il est refusé comme `host`. `service:<x>` n'est admis que si `<x>`, au bout de la
chaîne, n'a pas de `network_mode` ou est en `none` / `bridge`.

Le secret : `TURNCredentialService` (passerelle, en staging comme en production) et le
démarrage de coturn-staging n'acceptent qu'UNE forme, 64 caractères hexadécimaux
minuscules, la sortie de `openssl rand -hex 32`. Une liste de marqueurs refusés laissait
passer ce que le dépôt publiait (`your-turn-secret-key-here-change-in-production` dans
`services/gateway/.env.example`, `CHANGEME` collé) ; un format n'en laisse passer aucun,
et ne contient pas de `&` que le `sed` du démarrage réécrirait. Un témoin relit toutes
les valeurs `TURN_SECRET=` des fichiers suivis par git et vérifie qu'aucune ne passe les
deux gardes. Les secrets de production et de staging en place ont cette forme (vérifié
sans les afficher, `grep -cE '^TURN_SECRET=[0-9a-f]{64}$'`).

## Les plages interdites aux relais (#24258)

Les trois gabarits (`turnserver.prod.conf`, `turnserver.staging.conf`,
`turnserver.conf`) refusent comme pair : 0/8, 10/8, 100.64/10, 127/8, 169.254/16,
172.16/12, 192.0.0/24, 192.168/16, 198.18/15, 240/4, ::1, fc00::/7 et fe80::/10.
`staging-turn-over-443.test.ts` nomme chaque plage et exige que la production et le
staging portent la même liste.

Un gabarit fusionné n'atteint PAS l'hôte : le déploiement de la CI ne le copie pas.
Sur staging :

1. sauvegarder `/opt/meeshy/staging/config/turnserver.staging.conf`
   (`*.bak-24258-<date>`) ;
2. y copier le gabarit du dépôt (`cp`, qui garde l'inode monté) ;
3. `docker compose restart coturn-staging` — le secret est substitué au démarrage ;
4. prouver, depuis une machine hors de l'hôte :

```sh
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 udp refus 100.64.0.1,198.18.0.1,192.0.0.8,240.0.0.1
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 udp relais
```

`refus` sort en 0 seulement si chaque adresse rend 403 ET que le pair témoin
192.0.2.1 est admis ; `relais` prouve que le relais délivre toujours.

Mesuré en local le 2026-12-23 (coturn 4.6.1, gabarit de staging) : avant, 100.64.0.1,
198.18.0.1 et 192.0.0.8 étaient ADMIS ; 240.0.0.1 et 255.255.255.255 rendaient déjà
403, coturn les tenant pour non routables. Après, les quatre plages rendent 403, en
UDP comme en TCP. La ligne 240/4 reste écrite : le refus ne dépend plus de la version
de coturn.

**Production** : après le feu vert du porteur seulement (#9223). Sauvegarder
`/opt/meeshy/production/config/turnserver.conf`, mesurer (sonde `relais` et `refus`,
appel en relais), copier les quatre lignes, redémarrer `meeshy-coturn` hors des appels
en cours (un redémarrage les coupe), puis rejouer les trois contrôles.

## Pourquoi le réseau hôte (#24188, mesuré le 2026-12-17)

La première mise en place tournait en bridge (3480 publié, relais 40000-40099
publié). Les allocations réussissaient, mais un appel forcé en relais des deux
côtés échouait (`iceConnectionState` failed 350 ms après la réponse). La sonde l'a
reproduit : deux allocations sur le même coturn, puis `CreatePermission` vers
l'adresse publique, renvoie **403**. coturn ramenait l'adresse publique du pair à
son adresse de conteneur (172.16.2.x), que `denied-peer-ip=172.16.0.0-172.31.255.255`
interdit. Derrière cette première cause, le retour en épingle de Docker
(`userland-proxy: false`, règles `MASQUERADE` du conteneur vers lui-même) réécrivait
la source des paquets d'un relais à l'autre. En réseau hôte, les deux causes
disparaissent. Désactiver `userland-proxy` n'était pas une option : le réglage
s'applique au démon entier, donc aussi à la production.

## Mise en place sur l'hôte (faite le 2026-12-17)

1. Sauvegarder : `.env`, `docker-compose.yml` et `config/turnserver.staging.conf`, en
   `*.bak-24188-<date>`. Avant de poser le 443, sauvegarder aussi
   `acme.json` de Traefik dans `/opt/meeshy/backups/`.
2. Vérifier que les ports sont libres, en particulier ceux de la production :
   `ss -lntup | grep -E ':(3480|3481|400[0-9][0-9]) '`.
3. Copier le gabarit dans `/opt/meeshy/staging/config/turnserver.staging.conf`.
4. Dans le `.env` de staging, poser `TURN_EXTERNAL_IP=<IPv4 publique de l'hôte>` (ce
   n'est pas un secret). `TURN_SECRET` y est déjà : 64 caractères hexadécimaux
   (`openssl rand -hex 32`), différent de celui de la production (les comparer sans
   les afficher, `[ "$a" = "$b" ]`).
5. Pare-feu, entrée : en réseau hôte, Docker ne contourne plus ufw :
   `ufw allow 3480/udp`, `ufw allow 3480/tcp`, `ufw allow 40000:40099/udp`.
   Pare-feu, sortie : les deux règles du § « Pare-feu de l'hôte », posées **avant**
   de démarrer coturn-staging. Plage réservée : § « Plage réservée au noyau », posée
   elle aussi avant.
6. Compose de l'hôte : ajouter `coturn-staging` (en `network_mode: host`) et
   `turn-tls-staging`. Dans `gateway-staging`, ajouter `TURN_SERVERS`,
   `TURN_TLS_SERVERS=…:443`, `TURN_TLS_PORT=0` et `TURN_CREDENTIAL_TTL`.
7. Lancer `docker compose up -d --no-deps coturn-staging`, puis la même commande pour
   `turn-tls-staging`, puis pour `gateway-staging`.

### Le 443, sans toucher aux fichiers de la production

Le fichier dynamique de Traefik (`/opt/meeshy/production/config/dynamic.yaml`) est
monté comme fichier unique et porte le middleware `compress` des routeurs de la
production. Le réécrire peut exposer un instant un fichier vide à l'observateur
du fichier. Le routeur passe donc par les **labels** d'un conteneur de staging,
`turn-tls-staging` (socat), que Traefik prend à chaud :

- `HostSNI(turn.staging.meeshy.me)` sur `websecure` : le traitement d'aucun autre
  nom ne change ;
- le TLS est terminé par Traefik (certificat Let's Encrypt obtenu par TLS-ALPN, sans
  redémarrage), puis le flux passe en TURN-sur-TCP clair vers `157.230.15.51:3480`.

Traefik ne joint pas un conteneur en réseau hôte par ses labels : c'est pour cela
qu'un relais porte les labels.

Avant et après la pose, mesurer `gate.meeshy.me/health`, `meeshy.me` et
`staging.meeshy.me` : 5 requêtes par site, avec le code, le temps et le certificat
servi (sujet et expiration). Au moindre écart, retirer `turn-tls-staging`.

## Pare-feu de l'hôte : aucun flux entre les relais de staging et le reste de l'hôte

Les deux règles se placent dans `ufw-before-output`, **avant** la ligne
`-A ufw-before-output -o lo -j ACCEPT`. Sans cela, un paquet vers l'adresse de l'hôte
lui-même passe par `lo` et serait accepté avant d'atteindre une règle placée plus bas.

```
-A ufw-before-output -p udp -s 157.230.15.51 --sport 40000:40099 -d 157.230.15.51 ! --dport 40000:40099 -m comment --comment meeshy-24188-relais-staging-vers-hote -j DROP
-A ufw-before-output -p udp -s 157.230.15.51 --sport 49152:65535 -d 157.230.15.51 --dport 40000:40099 -m comment --comment meeshy-24188-plage-prod-vers-relais-staging -j DROP
```

- La première coupe un relais de staging qui vise un autre port de l'hôte : le coturn
  de production (3478, 3479, 5349), ses relais (49152-65535), ou tout autre service UDP.
- La seconde coupe un relais de production qui vise un relais de staging.
- Les flux entre deux relais de staging (40000-40099 vers 40000-40099), entre deux relais
  de production, et tout ce qui ne va pas vers l'adresse de l'hôte ne sont pas touchés.
  Un appel de production n'est donc pas affecté.

### Les ports publiés par Docker échappent à une règle `-d` (#26141)

Pour un paquet émis par l'hôte vers son adresse publique sur un port **publié** par un
conteneur, la chaîne `nat OUTPUT` de Docker réécrit la destination (172.x) **avant** la
table `filter` : la première règle ci-dessus ne le voit plus. Il faut lire la
destination d'origine dans conntrack. **À poser sur l'hôte** (pas fait le 2026-12-24),
au même endroit :

```
-A ufw-before-output -p udp --sport 40000:40099 -m conntrack --ctstate DNAT --ctorigdst 157.230.15.51 ! --ctorigdstport 40000:40099 -m comment --comment meeshy-26141-relais-staging-vers-port-publie -j DROP
```

Mise en place, faite le 2026-12-17 :
1. Sauvegarder : `iptables-save`, `ip6tables-save` et `/etc/ufw/before.rules`, en
   `/opt/meeshy/backups/*.bak-24188-<date>` (mode 600).
2. Mesurer gate.meeshy.me, meeshy.me et staging.meeshy.me : 5 requêtes par site,
   avec le code, le temps et le certificat.
3. Poser les règles à chaud, sans recharger ufw : `iptables -I ufw-before-output 1 <règle 1>`
   et `iptables -I ufw-before-output 2 <règle 2>`.
4. Les rendre persistantes : les écrire dans `/etc/ufw/before.rules`, juste avant
   `-A ufw-before-output -o lo -j ACCEPT`, puis vérifier le fichier sans recharger :
   `iptables-restore --test --noflush < /etc/ufw/before.rules`.
5. Refaire la mesure et lancer la sonde en mode `fuite` (§ Preuve).

### Les règles portent l'adresse de l'hôte en dur

`157.230.15.51` est écrite dans les deux règles. Si l'hôte change d'adresse publique
(migration, IP flottante, nouveau droplet), les règles ne correspondent plus à aucun
paquet et cessent de protéger, **sans erreur ni alerte**, alors que coturn-staging
relaie sur la nouvelle adresse (`TURN_EXTERNAL_IP`). Un changement d'adresse impose
donc, dans le même geste : réécrire les deux règles (à chaud et dans
`/etc/ufw/before.rules`), mettre à jour `TURN_EXTERNAL_IP`, puis rejouer la sonde en
mode `fuite` (§ Preuve) avant de rouvrir le relais.

## Production : fermer les ports de l'hôte au relais (#26141)

**PAS appliqué. L'hôte de production attend le feu vert du porteur** (#9223).

Un utilisateur authentifié peut faire viser au relais de production l'adresse publique
de l'hôte, donc tout port qui y écoute, ceux du staging compris : `denied-peer-ip` ne
peut pas la refuser (deux clients relayés se joignent par elle). Deux fermetures :

| chemin | fermeture | où |
|---|---|---|
| TCP (allocation TCP puis `Connect`, RFC 6062) | `no-tcp-relay` | `infrastructure/config/turnserver.prod.conf` |
| UDP vers un port qui écoute sur l'hôte | règle 1 ci-dessous | pare-feu de l'hôte |
| UDP vers un port publié par Docker | règle 2 ci-dessous | pare-feu de l'hôte |

Aucun client n'emploie un relais TCP : libwebrtc (iOS, Android, navigateurs) demande
toujours une allocation UDP. `turn:…?transport=tcp` et `turns:` désignent le transport
entre le client et coturn, qui reste ouvert.

### Règles, à placer avant `-A ufw-before-output -o lo -j ACCEPT`

```
-A ufw-before-output -p udp --sport 49152:65535 -d 157.230.15.51 ! --dport 49152:65535 -m comment --comment meeshy-26141-relais-prod-vers-hote -j DROP
-A ufw-before-output -p udp --sport 49152:65535 -m conntrack --ctstate DNAT --ctorigdst 157.230.15.51 ! --ctorigdstport 49152:65535 -m comment --comment meeshy-26141-relais-prod-vers-port-publie -j DROP
```

Elles ne portent pas de `-s`, contrairement à celles du staging : `turnserver.prod.conf`
ne pose pas `relay-ip`, et un relais lié à une adresse privée de l'hôte (VPC, pont
Docker) partirait avec une autre source.

Si l'hôte a une IPv6 publique (`ip -6 addr show scope global`), la même règle va dans
`/etc/ufw/before6.rules`, avant `-A ufw6-before-output -o lo -j ACCEPT`, une ligne par
adresse :

```
-A ufw6-before-output -p udp --sport 49152:65535 -d <IPv6 publique de l’hôte> ! --dport 49152:65535 -m comment --comment meeshy-26141-relais-prod-vers-hote-v6 -j DROP
```

### La plage de relais se réserve au noyau, AVANT les règles

Sans `-s`, la règle 1 ne lit que le port source. Or 49152-60999 est dans la plage
éphémère du noyau (`32768 60999`) : toute socket de l'hôte ouverte sans port qui vise
l'adresse publique y tombe quatre fois sur dix et est jetée. La première est connue :
la sonde de santé de coturn-staging, `turnutils_stunclient -p 3480 $TURN_EXTERNAL_IP`
(`docker-compose.staging.yml`, réseau hôte). Elle passerait au rouge par intermittence.

Comme au staging (§ « Plage réservée au noyau »), la réservation retire la plage du
tirage éphémère sans gêner le `bind` explicite de coturn. La clé est **une seule
valeur** et le dernier fichier de `/etc/sysctl.d` lu l'emporte : le fichier de
production porte donc la valeur entière, réservation du staging comprise, et se lit
après `60-meeshy-staging-turn.conf` :

```
# /etc/sysctl.d/61-meeshy-production-turn.conf
net.ipv4.ip_local_reserved_ports = 40000-40099,49152-65535
```

Si la valeur relevée (`sysctl net.ipv4.ip_local_reserved_ports`) porte autre chose que
`40000-40099`, la garder dans la ligne. La plage éphémère utile de l'hôte tombe à
32768-49151, moins le staging (environ 16 300 ports) ; seul l'espace réseau de l'hôte est
concerné, pas celui des conteneurs en pont.

### Procédure, après le feu vert du porteur

1. Sauvegarder dans `/opt/meeshy/backups/` (mode 600) :
   `/opt/meeshy/production/config/turnserver.conf`, `iptables-save`, `ip6tables-save`,
   `/etc/ufw/before.rules`, `/etc/ufw/before6.rules`, et la valeur de
   `sysctl net.ipv4.ip_local_reserved_ports`. Vérifier que chaque copie n'est
   pas vide et la comparer à l'original (`cmp`).
2. Mesurer avant : gate.meeshy.me, meeshy.me, staging.meeshy.me (5 requêtes chacun),
   la sonde `relais` en `udp`, `tcp` et `tls`, l'état de santé de `meeshy-coturn-staging`
   et `ss -s`. Relever `ss -lnup` : hors de coturn, une socket liée à un port
   49152-65535 qui parle à l'adresse publique serait coupée.
3. Ajouter la seule ligne `no-tcp-relay` à la configuration de l'hôte, sans la
   remplacer par le gabarit (elle en diffère, § précédent : « copier les quatre
   lignes ») ; l'ajout garde l'inode monté et se rejoue sans doublon :
   `grep -qx no-tcp-relay /opt/meeshy/production/config/turnserver.conf || echo no-tcp-relay >> /opt/meeshy/production/config/turnserver.conf`.
   Puis `docker restart meeshy-coturn` **hors des appels en cours** (un redémarrage les coupe).
4. Réserver la plage (§ ci-dessus) : écrire `61-meeshy-production-turn.conf`, puis
   `sysctl -p /etc/sysctl.d/61-meeshy-production-turn.conf`. Vérifier, depuis l'hôte,
   qu'aucune de 6 000 sockets UDP ouvertes sans port ne reçoit un port 49152-65535.
5. Poser les règles à chaud avec `iptables -I ufw-before-output <n> …`, puis les écrire
   dans `before.rules` (et `before6.rules`), et vérifier sans recharger :
   `iptables-restore --test --noflush < /etc/ufw/before.rules`. La sonde de santé de
   `meeshy-coturn-staging` doit rester `healthy` sur dix intervalles (5 minutes).
6. Prouver, depuis une machine hors de l'hôte, identifiants par l'environnement :

```sh
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.meeshy.me 3478 udp relais
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.meeshy.me 3478 tcp relais
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.meeshy.me 3478 tcp tcp-relais 157.230.15.51:39990
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.meeshy.me 3478 udp fuite 157.230.15.51:39990
```

   Attendu : `relais` sort en 0 ; `tcp-relais` sort en 0 avec `Allocate TCP refuse 442` ;
   pour `fuite`, un écouteur temporaire sur `157.230.15.51:39990` (UDP) ne reçoit rien
   et le compteur de la règle 1 monte (`iptables -L ufw-before-output -v -n -x`). Le
   code de sortie de `fuite` ne dit que l'envoi : le verdict se lit sur l'hôte.

### Retour arrière

1. `iptables -D ufw-before-output <règle>` pour chacune des règles `meeshy-26141` posées
   (idem `ip6tables -D ufw6-before-output`), puis restaurer `before.rules` et
   `before6.rules` depuis les sauvegardes et les vérifier par `iptables-restore --test`.
2. Restaurer `config/turnserver.conf`, puis `docker restart meeshy-coturn`.
3. La réservation se retire en dernier, une fois les règles ôtées :
   `rm /etc/sysctl.d/61-meeshy-production-turn.conf`, puis
   `sysctl -w net.ipv4.ip_local_reserved_ports=40000-40099` (la valeur relevée à
   l'étape 1 : celle du staging reste).
4. Rejouer la sonde `relais` et les mesures de l'étape 2.

### Mesuré en local le 2026-12-24 (coturn 4.6.1, espace réseau isolé)

Gabarit de production, adresse de l'hôte simulée par 203.0.113.10, écouteur UDP et TCP
sur son port 39990.

| | avant | `no-tcp-relay` seul | `no-tcp-relay` + règle 1 |
|---|---|---|---|
| `tcp-relais` vers l'hôte | `ADMIS`, `Connect … JOINT` (sortie 1) | `refuse 442` (sortie 0) | `refuse 442` (sortie 0) |
| écouteur après `tcp-relais` et `fuite` | udp=1 tcp=1 | udp=1 tcp=0 | udp=0 tcp=0 |
| `relais` (client en UDP et en TCP) | arrivé | arrivé | arrivé |

Règle 2, même jour, port UDP redirigé par `nat OUTPUT` : avec la seule règle `-d`, le
paquet est **arrivé** ; avec la règle conntrack, il est coupé.

Réservation, même jour : 2 000 envois UDP depuis une socket sans port vers
`203.0.113.10:3480`, règle 1 posée. Sans réservation, 849 sources tirées dans 49152+ et
849 paquets perdus ; avec `40000-40099,49152-65535`, 0 et 0, et le `bind` explicite d'un
port de la plage réussit toujours. `turnutils_stunclient -p 3480` tire bien sa source au
hasard (6 essais : 2 dans 49152+).

**Limites.** La réservation n'empêche pas un `bind` explicite : un processus de l'hôte
qui se lierait lui-même à un port 49152-65535 resterait joignable par un relais (d'où
`ss -lnup`, étape 2). L'adresse est en dur dans les règles (même conséquence qu'au § précédent
en cas de changement d'adresse). Non vérifié sur l'hôte : ports réellement publiés,
présence d'une IPv6 publique.

## Plage réservée au noyau

La plage des relais de staging (40000-40099) est **dans** la plage éphémère de Linux
(`net.ipv4.ip_local_port_range = 32768 60999`). Sans réservation, n'importe quel
processus de l'hôte qui ouvre une socket sans port (un client DNS, un conteneur en
réseau hôte, le coturn de production pour ses connexions sortantes) peut recevoir un
port de 40000-40099. Deux effets :

- coturn-staging ne peut plus allouer ce port (allocation refusée ou décalée) ;
- et surtout, la règle 1 du pare-feu **laisse passer** les flux entre deux ports de
  40000-40099 : un relais de staging joindrait ce processus.

La réservation retire la plage du tirage des ports éphémères sans gêner un `bind`
explicite, celui de coturn. Elle ne touche pas la production, qui relaie sur 49152+.

Mise en place, faite le 2026-12-17 :
1. Relever la valeur, en lecture : `sysctl net.ipv4.ip_local_reserved_ports`. Si elle
   n'est pas vide, la **garder** et y ajouter la plage (`<valeur>,40000-40099`). Elle
   était vide ; la valeur relevée est gardée dans
   `/opt/meeshy/backups/sysctl-ip_local_reserved_ports.bak-24188-<date>`.
2. Écrire `/etc/sysctl.d/60-meeshy-staging-turn.conf` :
   `net.ipv4.ip_local_reserved_ports = 40000-40099`, puis
   `sysctl -p /etc/sysctl.d/60-meeshy-staging-turn.conf`.
3. Vérifier : sur 6 000 sockets UDP ouvertes sans port, aucune ne reçoit un port de
   40000-40099 (mesuré : 0 ; sans réservation on en attend une vingtaine). Les relais
   de coturn-staging s'allouent toujours dans la plage (sonde `relais`).

## Limites connues du relais 443

- coturn voit l'adresse du conteneur `turn-tls-staging`, jamais celle du client, pour
  tout ce qui passe par le 443. Ses journaux et `XOR-MAPPED-ADDRESS` ne permettent donc
  pas d'identifier un client TLS.
- socat accepte au plus 100 connexions simultanées (`max-children=100`, à l'image du
  `total-quota` de coturn). Au-delà, les connexions suivantes attendent.
- socat ferme une connexion restée muette 600 secondes (`-T 600`). Un client TURN
  rafraîchit son allocation et ses permissions bien avant (toutes les 5 minutes au
  plus) : seule une connexion abandonnée est fermée.

## Preuve

La passerelle n'expose pas les serveurs ICE par une route HTTP : ils partent par
le socket (`call:initiate`, `call:join`, rafraîchissement). On les lit en appelant
le service compilé dans le conteneur, identifiants masqués :

```sh
docker exec -w /app meeshy-gateway-staging node -e "
const { TURNCredentialService } = require('/app/dist/src/services/TURNCredentialService.js');
console.log(JSON.stringify(new TURNCredentialService().generateCredentials('000000000000000000000000')
  .map(e => ({ urls: e.urls, auth: Boolean(e.credential) }))))"
```

Attendu : `turn:turn.staging.meeshy.me:3480`, `turn:…:3480?transport=tcp` et
`turns:turn.staging.meeshy.me:443?transport=tcp`.

Pour le relais réel, lancer `infrastructure/scripts/turn-allocate-probe.py` depuis une
machine HORS de l'hôte. Les identifiants passent par l'environnement
(`TURN_PROBE_USERNAME`, `TURN_PROBE_CREDENTIAL`), jamais en argument : un argument se
lit dans `ps` et dans l'historique. Le mode `relais` fait deux allocations, les
permissions croisées, puis un envoi A → B et B → A :

```sh
export TURN_PROBE_USERNAME=… TURN_PROBE_CREDENTIAL=…   # lus d'un fichier 600, jamais affichés
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 udp relais
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 tcp relais
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 443  tls relais
```

Attendu : `Allocate SUCCES` ×2, `CreatePermission … OK` ×2,
`Donnees relais A -> B ARRIVEES` et `B -> A ARRIVEES`, puis un code de sortie 0. Un mot
de passe faux doit rendre `401 Unauthorized`.

## Recette : un appel forcé en relais aboutit, paire élue lue (#19249, #12235)

L'allocation de la sonde ci-dessus prouve que le relais délivre ; elle ne prouve
pas qu'un APPEL passe. `infrastructure/scripts/turn-relay-call-probe.mjs` établit
un appel complet dans un vrai Chrome (deux `RTCPeerConnection`, une piste audio,
`iceTransportPolicy: 'relay'`), lit la paire élue par `getStats` **des deux côtés**
et mesure le temps de connexion. Le verdict est le code de sortie : 0 relais exercé
sur les deux côtés, 1 appel établi sans relais ou non établi, 2 lecture impossible.
Ses témoins de logique : `node --test infrastructure/scripts/turn-relay-call/*.test.mjs`
(joués par `ci.yml`, sans réseau ni navigateur).

Depuis une machine HORS de l'hôte (un appel dont l'émetteur est sur l'hôte n'exerce
pas la traversée), identifiants par l'environnement, jamais en argument :

```sh
export TURN_PROBE_USERNAME=… TURN_PROBE_CREDENTIAL=…   # fichier 600, jamais affichés
#   ou TURN_SECRET=<64 hex du .env de STAGING> : l'outil forge l'identifiant, 10 minutes
node infrastructure/scripts/turn-relay-call-probe.mjs turn.staging.meeshy.me 3480 udp
node infrastructure/scripts/turn-relay-call-probe.mjs turn.staging.meeshy.me 3480 tcp
node infrastructure/scripts/turn-relay-call-probe.mjs turn.staging.meeshy.me 443  tls
```

Attendu, une ligne JSON par transport : `"ok":true`, `a.local` et `a.remote` à
`relay`, `a.relayProtocol` égal au transport demandé, `outcome:"connected"`, et
`withinBudget:true` (cible de connexion 2 s, `TURN_PROBE_BUDGET_MS`). Un
`withinBudget:false` avec `ok:true` n'est pas un échec de relais : c'est une
lenteur, donc un bug à ouvrir (§ Roadmap, dimension 2), pas un rouge de recette.
`CHROME_BIN` désigne le navigateur (`google-chrome` par défaut).

**Recette humaine, deux appareils (le cas que la sonde ne couvre pas : l'application).**
1. Sur le compte de staging de chaque appareil, activer « Masquer mon adresse » (relais
   seul) ou mettre l'un des deux sur un réseau qui coupe l'UDP direct.
2. Lancer un appel audio ; relever dans le journal de la passerelle
   `ICE servers configured` avec `turnServers` ≥ 2.
3. Pendant l'appel, ouvrir les statistiques de qualité : la paire élue est de type
   `relay`. Couper le réseau 5 s : « Reconnexion… » apparaît puis l'appel reprend seul.
4. Reporter le résultat dans #19249, par transport (UDP, TCP, 443).

**Témoin négatif (pare-feu).** Il ne délivre rien au coturn de production.
- `fuite <ip:port>,…` : un relais de staging fait un Send vers chaque destination.
  Avec un écouteur UDP temporaire sur un port libre hors des deux plages (ici
  157.230.15.51:39990), le paquet arrive **sans** les règles et ne doit plus arriver
  **avec**. Pour 3478 et 49152-65535, on n'écoute pas côté production : on lit le
  compteur de la règle 1 (`iptables -L ufw-before-output 1 -v -n -x`, remis à zéro par
  `-Z`), qui doit compter le paquet jeté.
- `ecoute <ip> <secondes>` : un relais de staging attend des données de l'hôte. Un envoi
  depuis le port source 61500 (plage de production) ne doit pas arriver : le noyau le
  refuse dès l'envoi par `EPERM`, et la règle 2 le compte. Un envoi depuis 39991 (hors
  des plages) doit arriver.

Mesuré le 2026-12-17 :

| | sans les règles | avec les règles |
|---|---|---|
| relais staging → 157.230.15.51:39990 | arrivé (écouteur : 1) | jeté (écouteur : 0, règle 1 : 1) |
| relais staging → :3478 | non tenté (aurait touché la production) | jeté (règle 1 : 1) |
| relais staging → :61500 | non tenté | jeté (règle 1 : 1) |
| port source 61500 → relais staging | arrivé (3 sur 3) | refusé, `EPERM` (règle 2 : 1) |
| port source 39991 → relais staging | arrivé | arrivé (contrôle) |
| relais staging ↔ relais staging, en UDP, TCP et TLS 443 | arrivé | arrivé |

## Retour arrière

```sh
cd /opt/meeshy/staging
docker compose stop turn-tls-staging coturn-staging && docker compose rm -f turn-tls-staging coturn-staging
cp -a docker-compose.yml.bak-24188-<date> docker-compose.yml
cp -a config/turnserver.staging.conf.bak-24188-<date> config/turnserver.staging.conf
docker compose up -d --no-deps gateway-staging
ufw delete allow 3480/udp; ufw delete allow 3480/tcp; ufw delete allow 40000:40099/udp
```

Les règles OUTPUT ne se retirent **qu'après** l'arrêt de coturn-staging : sans elles,
un relais de staging joint de nouveau l'hôte. Retrait à chaud par
`iptables -D ufw-before-output <règle>`, pour chacune des deux, puis suppression des
lignes `meeshy-24188` de `/etc/ufw/before.rules` (ou restauration de
`/opt/meeshy/backups/ufw-before.rules.bak-24188-<date>`), puis
`iptables-restore --test --noflush < /etc/ufw/before.rules`.

La plage réservée se retire en dernier : `rm /etc/sysctl.d/60-meeshy-staging-turn.conf`
puis `sysctl -w net.ipv4.ip_local_reserved_ports=<valeur relevée>` (vide le
2026-12-17, lue dans la sauvegarde). Si la production a posé
`61-meeshy-production-turn.conf` (#26141), sa plage reste : y retirer `40000-40099,`
et poser `sysctl -w net.ipv4.ip_local_reserved_ports=49152-65535`.

Retirer `turn-tls-staging` retire seul le routeur 443 : Traefik l'oublie à chaud.
La production n'est touchée ni par la mise en place, ni par le retour arrière.
