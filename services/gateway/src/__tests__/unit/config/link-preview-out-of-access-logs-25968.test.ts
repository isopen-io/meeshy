/**
 * #25968 — l'adresse d'un site dont quelqu'un demande l'aperçu voyage dans la
 * chaîne de requête de `/api/v1/link-preview`. Traefik journalise la requête
 * entière : cette route a donc son propre routeur, sans journal d'accès, comme
 * les adresses signées (`signed-file-addresses-out-of-access-logs.test.ts`).
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';

const COMPOSE_DIR = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure', 'docker', 'compose');

const DEPLOIEMENTS = [
  { compose: 'docker-compose.prod.yml', gatewayRouter: 'gateway', host: 'gate.${DOMAIN:-localhost}' },
  { compose: 'docker-compose.staging.yml', gatewayRouter: 'gateway-staging', host: 'gate.staging.${DOMAIN:-meeshy.me}' },
] as const;

const labelsOf = (source: string): readonly string[] =>
  [...source.matchAll(/^\s*-\s*"(traefik\.[^"]+)"\s*$/gm)].map((m) => m[1] as string);

describe.each(DEPLOIEMENTS)('$compose — aperçu d’un site externe hors du journal d’accès', ({ compose, gatewayRouter, host }) => {
  const labels = labelsOf(fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8'));
  const value = (key: string) => labels.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
  const router = `${gatewayRouter}-link-preview`;

  it('donne à l’aperçu un routeur propre, sur le même hôte que la passerelle', () => {
    expect(value(`traefik.http.routers.${router}.rule`)).toBe(`Host(\`${host}\`) && PathPrefix(\`/api/v1/link-preview\`)`);
  });

  it('coupe le journal d’accès de ce routeur seulement', () => {
    expect(value(`traefik.http.routers.${router}.observability.accessLogs`)).toBe('false');
    expect(value(`traefik.http.routers.${gatewayRouter}.observability.accessLogs`)).toBeUndefined();
  });

  it('lui garde tout ce que porte le routeur de la passerelle (TLS, entrée, limites) et le même service', () => {
    for (const field of ['entrypoints', 'tls.certresolver', 'middlewares']) {
      expect(value(`traefik.http.routers.${router}.${field}`)).toBe(value(`traefik.http.routers.${gatewayRouter}.${field}`));
    }
    expect(value(`traefik.http.routers.${router}.service`)).toBe(gatewayRouter);
    expect(value(`traefik.http.routers.${gatewayRouter}.service`)).toBe(gatewayRouter);
  });

  it('tient aussi quand la passerelle est absente : son repli ne journalise pas non plus', () => {
    const dynamic = fs.readFileSync(path.join(COMPOSE_DIR, 'config', 'dynamic.yaml'), 'utf8');
    const block = new RegExp(`^    ${router}-unavailable:\\n((?:      .*\\n)+)`, 'm').exec(dynamic)?.[1] ?? '';
    expect(block).toContain('PathPrefix(`/api/v1/link-preview`)');
    expect(block).toMatch(/observability:\n\s+accessLogs: false/);
  });
});
