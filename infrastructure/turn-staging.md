# Le relais TURN de staging (#11278, #24188)

Le staging a son propre coturn, `meeshy-coturn-staging`, distinct de celui de la
production (`meeshy-coturn`), qui tourne sur le même hôte (#9232).

| | production | staging |
|---|---|---|
| conteneur | `meeshy-coturn`, réseau hôte | `meeshy-coturn-staging`, réseau hôte |
| écoute | `*` : 3478, 3479, 5349, 5350 (UDP/TCP) | `157.230.15.51` seule : 3480 (UDP/TCP) |
| plage de relais | 49152-65535/udp | 40000-40099/udp |
| relais TCP (RFC 6062) | permis | refusé (`no-tcp-relay`) |
| secret | `TURN_SECRET` du `.env` de production | `TURN_SECRET` du `.env` de staging (distinct, 64 caractères) |
| TLS | 5349 (certificat déposé par Traefik) | 443, terminé par Traefik (`turn.staging.meeshy.me`) |

Fichiers : le gabarit `infrastructure/config/turnserver.staging.conf`, et les
services `coturn-staging` et `turn-tls-staging` de
`infrastructure/docker/compose/docker-compose.staging.yml`. Le compose de l'hôte
(`/opt/meeshy/staging/docker-compose.yml`) DIVERGE du dépôt : on y recopie ces
services à la main, car le déploiement de la CI ne les crée pas.

Gardes : `services/gateway/src/__tests__/unit/config/staging-turn-over-443.test.ts`
(ports disjoints de la production, adresse publique seule, ni TLS, ni DTLS, ni port
alternatif, ni relais TCP, routeur `HostSNI` étroit) et
`prod-data-network-isolated.test.ts` (le réseau hôte n'est admis que pour
`coturn-staging`).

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
4. Dans le `.env` de staging, poser `TURN_EXTERNAL_IP=<IP publique de l'hôte>` (ce
   n'est pas un secret). `TURN_SECRET` y est déjà : il doit différer de celui de la
   production (les comparer sans les afficher, `[ "$a" = "$b" ]`).
5. Pare-feu : en réseau hôte, Docker ne contourne plus ufw :
   `ufw allow 3480/udp`, `ufw allow 3480/tcp`, `ufw allow 40000:40099/udp`.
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
machine HORS de l'hôte. La sonde prend un fichier JSON `{"u": <username>,
"p": <credential>}` (mode 600, jamais affiché). Le mot `relais` lui fait faire deux
allocations, les permissions croisées, puis un envoi A → B et B → A :

```sh
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 udp cred.json relais
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 3480 tcp cred.json relais
python3 -I infrastructure/scripts/turn-allocate-probe.py turn.staging.meeshy.me 443  tls cred.json relais
```

Attendu : `Allocate SUCCES` ×2, `CreatePermission … OK` ×2,
`Donnees relais A -> B ARRIVEES` et `B -> A ARRIVEES`, puis un code de sortie 0. Un mot
de passe faux doit rendre `401 Unauthorized`.

## Retour arrière

```sh
cd /opt/meeshy/staging
docker compose stop turn-tls-staging coturn-staging && docker compose rm -f turn-tls-staging coturn-staging
cp -a docker-compose.yml.bak-24188-<date> docker-compose.yml
cp -a config/turnserver.staging.conf.bak-24188-<date> config/turnserver.staging.conf
docker compose up -d --no-deps gateway-staging
ufw delete allow 3480/udp; ufw delete allow 3480/tcp; ufw delete allow 40000:40099/udp
```

Retirer `turn-tls-staging` retire seul le routeur 443 : Traefik l'oublie à chaud.
La production n'est touchée ni par la mise en place, ni par le retour arrière.
