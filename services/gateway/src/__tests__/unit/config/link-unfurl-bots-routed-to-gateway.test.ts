/**
 * #9712 — les ROBOTS d'aperçu qui déplient `/chat/<lien>` sont routés vers la
 * page d'aperçu de la passerelle ; les humains restent sur l'application.
 *
 * L'image web est un nginx STATIQUE (`apps/web/nginx.conf`) : sa coquille ne
 * porte aucune balise Open Graph, et un robot n'exécute pas de JavaScript. Le
 * tri se fait donc à la porte, dans Traefik, par l'agent : un routeur plus
 * prioritaire que celui de l'application réécrit `/chat/<lien>` en
 * `/api/v1/links/<lien>/og` et l'envoie au service de la passerelle.
 *
 * Lit le FICHIER du dépôt, sans parseur YAML — même patron que
 * `signed-file-addresses-out-of-access-logs.test.ts`. Les expressions sont
 * celles de Go (`(?i)`) ; on les exécute ici en JavaScript, seule différence :
 * l'indicateur d'insensibilité à la casse, posé à part.
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';

import { LINK_UNFURL_OPEN_QUERY } from '../../../services/linkUnfurl/page';

const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const COMPOSE_DIR = path.join(REPO, 'infrastructure', 'docker', 'compose');

const DEPLOIEMENTS = [
  {
    compose: 'docker-compose.staging.yml',
    router: 'frontend-staging-unfurl',
    frontendRouter: 'frontend-staging',
    gatewayRouter: 'gateway-staging',
  },
  {
    compose: 'docker-compose.prod.yml',
    router: 'frontend-unfurl',
    frontendRouter: 'frontend',
    gatewayRouter: 'gateway',
  },
] as const;

const ROBOTS = [
  'WhatsApp/2.23.20.0 A',
  'WhatsApp/2.24.10.80 i',
  'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'facebookexternalhit/1.1 Facebot Twitterbot/1.0',
  'Twitterbot/1.0',
  'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  'TelegramBot (like TwitterBot)',
  'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
  'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  'Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5 skype-url-preview@microsoft.com',
] as const;

/**
 * #22422 — les MOTEURS de recherche. Seul le routeur des CONTENUS les prend : un contenu
 * public s'indexe à son adresse (#21168). Invitation, lien suivi, affiliation et fiche
 * leur restent fermés — ils y reçoivent l'application, comme un humain.
 */
const MOTEURS = [
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
  'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)',
  'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
  'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
] as const;

const MOTEURS_ROUTES = 'googlebot|google-inspectiontool|bingbot|applebot|duckduckbot|yandexbot|baiduspider';

const HUMAINS = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.40.97;FBBV/620000000]',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 337.0.3.23.54',
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 LinkedInApp/9.29',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Telegram-iOS/10.14',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 YaBrowser/24.6.0.0 Safari/537.36',
  'Mozilla/5.0 (Linux; arm_64; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 YaApp_Android/24.50 YaSearchBrowser/24.50 BroPP/1.0 SA/3 Mobile Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 DuckDuckGo/7 Safari/605.1.15',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 GSA/15.26.33',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
] as const;

const labelsOf = (source: string): readonly string[] =>
  [...source.matchAll(/^\s*-\s*"(traefik\.[^"]+)"\s*$/gm)].map((m) => m[1] as string);

/** Ce que Compose remet à Docker : `$$` est un dollar littéral. */
const composeLiteral = (value: string): string => value.replace(/\$\$/g, '$');

/** Une expression Go `(?i)…` en `RegExp` JavaScript. */
const goRegex = (source: string): RegExp =>
  source.startsWith('(?i)') ? new RegExp(source.slice(4), 'i') : new RegExp(source);

const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'services', 'gateway', 'route-manifest.json'), 'utf8')) as {
  readonly routes: ReadonlyArray<{ readonly method: string; readonly path: string }>;
};

describe.each(DEPLOIEMENTS)('$compose — les robots d’aperçu de /chat/<lien> vont à la passerelle', ({ compose, router, frontendRouter, gatewayRouter }) => {
  const labels = labelsOf(fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8'));
  const value = (key: string) => {
    const raw = labels.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
    return raw === undefined ? undefined : composeLiteral(raw);
  };
  const rule = value(`traefik.http.routers.${router}.rule`) ?? '';
  const frontendRule = value(`traefik.http.routers.${frontendRouter}.rule`) ?? '';
  const middlewares = (value(`traefik.http.routers.${router}.middlewares`) ?? '').split(',');
  const rewrite = middlewares[0] ?? '';

  it('écoute le MÊME hôte que l’application, sur /chat/<lien> seulement', () => {
    const hosts = frontendRule.replace(/^\(|\)$/g, '');
    expect(rule.includes(hosts)).toBe(true);

    const pathPattern = goRegex(rule.match(/PathRegexp\(`([^`]+)`\)/)?.[1] ?? '$^');
    expect(pathPattern.test('/chat/mshy_abc')).toBe(true);
    expect(pathPattern.test('/chat/mshy_67890abcdef12345.1712.x-y/')).toBe(true);
    expect(pathPattern.test('/chat/')).toBe(false);
    expect(pathPattern.test('/chat/a/b')).toBe(false);
    expect(pathPattern.test('/c/64f0c0ffee0000000000abcd')).toBe(false);
  });

  it('reconnaît les robots d’aperçu des messageries', () => {
    const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');
    expect(ROBOTS.filter((ua) => !agent.test(ua))).toEqual([]);
  });

  it('laisse les humains sur l’application — navigateurs et navigateurs intégrés compris', () => {
    const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');
    expect(HUMAINS.filter((ua) => agent.test(ua))).toEqual([]);
  });

  it('ne prend aucun moteur de recherche : une invitation ne s’indexe pas (#22422)', () => {
    const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');
    expect(MOTEURS.filter((ua) => agent.test(ua))).toEqual([]);
  });

  it('laisse sortir l’humain que le lien du corps de la page porte (`open=1`)', () => {
    const [key, val] = LINK_UNFURL_OPEN_QUERY.split('=');
    expect(rule).toContain(`!Query(\`${key}\`, \`${val}\`)`);
  });

  it('ne capte pas un identifiant que la passerelle refuserait (plus de cent caractères)', () => {
    const pathPattern = goRegex(rule.match(/PathRegexp\(`([^`]+)`\)/)?.[1] ?? '$^');
    expect(pathPattern.test(`/chat/${'a'.repeat(100)}`)).toBe(true);
    expect(pathPattern.test(`/chat/${'a'.repeat(101)}`)).toBe(false);
  });

  it('passe devant le routeur de l’application', () => {
    const priority = Number(value(`traefik.http.routers.${router}.priority`));
    const frontendPriority = Number(value(`traefik.http.routers.${frontendRouter}.priority`) ?? frontendRule.length);
    expect(priority).toBeGreaterThan(frontendPriority);
  });

  it('réécrit /chat/<lien> en la page d’aperçu que la passerelle SERT', () => {
    const regex = value(`traefik.http.middlewares.${rewrite}.replacepathregex.regex`) ?? '$^';
    const replacement = value(`traefik.http.middlewares.${rewrite}.replacepathregex.replacement`) ?? '';
    expect('/chat/mshy_abc'.replace(new RegExp(regex), replacement)).toBe('/api/v1/links/mshy_abc/og');
    expect('/chat/mshy_abc/'.replace(new RegExp(regex), replacement)).toBe('/api/v1/links/mshy_abc/og');
    expect(manifest.routes.some((r) => r.method === 'GET' && r.path === '/api/v1/links/:identifier/og')).toBe(true);
  });

  it('va au service de la passerelle, avec son TLS, son entrée et ses limites', () => {
    expect(value(`traefik.http.routers.${router}.service`)).toBe(gatewayRouter);
    expect(value(`traefik.http.routers.${router}.entrypoints`)).toBe(value(`traefik.http.routers.${gatewayRouter}.entrypoints`));
    expect(value(`traefik.http.routers.${router}.tls.certresolver`)).toBe(value(`traefik.http.routers.${gatewayRouter}.tls.certresolver`));
    expect(middlewares).toContain('rate-limit@file');
  });
});

/**
 * #10192 — les mêmes robots qui déplient un lien SUIVI `/l/<jeton>` reçoivent
 * l'aperçu de sa cible publique (`GET /api/v1/tracking-links/:token/og`).
 */
const SUIVIS = [
  { compose: 'docker-compose.staging.yml', router: 'frontend-staging-track-unfurl', chatRouter: 'frontend-staging-unfurl', gatewayRouter: 'gateway-staging' },
  { compose: 'docker-compose.prod.yml', router: 'frontend-track-unfurl', chatRouter: 'frontend-unfurl', gatewayRouter: 'gateway' },
] as const;

describe.each(SUIVIS)('$compose — les robots d’aperçu de /l/<jeton> vont à la passerelle', ({ compose, router, chatRouter, gatewayRouter }) => {
  const labels = labelsOf(fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8'));
  const value = (key: string) => {
    const raw = labels.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
    return raw === undefined ? undefined : composeLiteral(raw);
  };
  const rule = value(`traefik.http.routers.${router}.rule`) ?? '';
  const chatRule = value(`traefik.http.routers.${chatRouter}.rule`) ?? '';
  const middlewares = (value(`traefik.http.routers.${router}.middlewares`) ?? '').split(',');
  const rewrite = middlewares[0] ?? '';
  const pathPattern = goRegex(rule.match(/PathRegexp\(`([^`]+)`\)/)?.[1] ?? '$^');
  const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');

  it('écoute le même hôte et les mêmes robots que /chat/<lien>', () => {
    expect(rule.split(' && ')[0]).toBe(chatRule.split(' && ')[0]);
    expect(rule.match(/HeaderRegexp\([^)]*\)/)?.[0]).toBe(chatRule.match(/HeaderRegexp\([^)]*\)/)?.[0]);
    expect(ROBOTS.filter((ua) => !agent.test(ua))).toEqual([]);
    expect(HUMAINS.filter((ua) => agent.test(ua))).toEqual([]);
    expect(MOTEURS.filter((ua) => agent.test(ua))).toEqual([]);
  });

  it('ne capte que la forme d’un jeton que la passerelle accepte, jamais l’état « expiré »', () => {
    expect(pathPattern.test('/l/Ab3xYz')).toBe(true);
    expect(pathPattern.test('/l/Ab3xYz/')).toBe(true);
    expect(pathPattern.test(`/l/${'a'.repeat(50)}`)).toBe(true);
    expect(pathPattern.test(`/l/${'a'.repeat(51)}`)).toBe(false);
    expect(pathPattern.test('/l/a')).toBe(false);
    expect(pathPattern.test('/l/Ab3xYz/expired')).toBe(false);
    expect(pathPattern.test('/l/a.b')).toBe(false);
    expect(rule).toContain(`!Query(\`${LINK_UNFURL_OPEN_QUERY.split('=')[0]}\`, \`${LINK_UNFURL_OPEN_QUERY.split('=')[1]}\`)`);
  });

  it('réécrit /l/<jeton> en la page d’aperçu que la passerelle SERT', () => {
    const regex = value(`traefik.http.middlewares.${rewrite}.replacepathregex.regex`) ?? '$^';
    const replacement = value(`traefik.http.middlewares.${rewrite}.replacepathregex.replacement`) ?? '';
    expect('/l/Ab3xYz'.replace(new RegExp(regex), replacement)).toBe('/api/v1/tracking-links/Ab3xYz/og');
    expect('/l/Ab3xYz/'.replace(new RegExp(regex), replacement)).toBe('/api/v1/tracking-links/Ab3xYz/og');
    expect(manifest.routes.some((r) => r.method === 'GET' && r.path === '/api/v1/tracking-links/:token/og')).toBe(true);
  });

  it('passe devant l’application, vers la passerelle, avec son TLS et ses limites', () => {
    expect(Number(value(`traefik.http.routers.${router}.priority`))).toBe(Number(value(`traefik.http.routers.${chatRouter}.priority`)));
    expect(value(`traefik.http.routers.${router}.service`)).toBe(gatewayRouter);
    expect(value(`traefik.http.routers.${router}.entrypoints`)).toBe(value(`traefik.http.routers.${gatewayRouter}.entrypoints`));
    expect(value(`traefik.http.routers.${router}.tls.certresolver`)).toBe(value(`traefik.http.routers.${gatewayRouter}.tls.certresolver`));
    expect(middlewares).toContain('rate-limit@file');
  });
});

/**
 * #10559 — les mêmes robots qui déplient un lien d'AFFILIATION
 * `/signup/affiliate/<jeton>` reçoivent l'aperçu de celui qui invite
 * (`GET /api/v1/affiliate/:token/og`).
 */
const AFFILIATIONS = [
  { compose: 'docker-compose.staging.yml', router: 'frontend-staging-affiliate-unfurl', chatRouter: 'frontend-staging-unfurl', gatewayRouter: 'gateway-staging' },
  { compose: 'docker-compose.prod.yml', router: 'frontend-affiliate-unfurl', chatRouter: 'frontend-unfurl', gatewayRouter: 'gateway' },
] as const;

describe.each(AFFILIATIONS)('$compose — les robots d’aperçu de /signup/affiliate/<jeton> vont à la passerelle', ({ compose, router, chatRouter, gatewayRouter }) => {
  const labels = labelsOf(fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8'));
  const value = (key: string) => {
    const raw = labels.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
    return raw === undefined ? undefined : composeLiteral(raw);
  };
  const rule = value(`traefik.http.routers.${router}.rule`) ?? '';
  const chatRule = value(`traefik.http.routers.${chatRouter}.rule`) ?? '';
  const middlewares = (value(`traefik.http.routers.${router}.middlewares`) ?? '').split(',');
  const rewrite = middlewares[0] ?? '';
  const pathPattern = goRegex(rule.match(/PathRegexp\(`([^`]+)`\)/)?.[1] ?? '$^');
  const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');

  it('écoute le même hôte et les mêmes robots que /chat/<lien>', () => {
    expect(rule.split(' && ')[0]).toBe(chatRule.split(' && ')[0]);
    expect(rule.match(/HeaderRegexp\([^)]*\)/)?.[0]).toBe(chatRule.match(/HeaderRegexp\([^)]*\)/)?.[0]);
    expect(ROBOTS.filter((ua) => !agent.test(ua))).toEqual([]);
    expect(HUMAINS.filter((ua) => agent.test(ua))).toEqual([]);
    expect(MOTEURS.filter((ua) => agent.test(ua))).toEqual([]);
  });

  it('ne capte que la forme d’un jeton que la passerelle accepte, jamais l’inscription elle-même', () => {
    expect(pathPattern.test('/signup/affiliate/aff_1760000000000_k3j2h1g0f9d8a')).toBe(true);
    expect(pathPattern.test('/signup/affiliate/ref_AMANI7/')).toBe(true);
    expect(pathPattern.test(`/signup/affiliate/${'a'.repeat(100)}`)).toBe(true);
    expect(pathPattern.test(`/signup/affiliate/${'a'.repeat(101)}`)).toBe(false);
    expect(pathPattern.test('/signup/affiliate/')).toBe(false);
    expect(pathPattern.test('/signup/affiliate/a.b')).toBe(false);
    expect(pathPattern.test('/signup')).toBe(false);
    expect(rule).toContain(`!Query(\`${LINK_UNFURL_OPEN_QUERY.split('=')[0]}\`, \`${LINK_UNFURL_OPEN_QUERY.split('=')[1]}\`)`);
  });

  it('réécrit /signup/affiliate/<jeton> en la page d’aperçu que la passerelle SERT', () => {
    const regex = value(`traefik.http.middlewares.${rewrite}.replacepathregex.regex`) ?? '$^';
    const replacement = value(`traefik.http.middlewares.${rewrite}.replacepathregex.replacement`) ?? '';
    expect('/signup/affiliate/aff_abc'.replace(new RegExp(regex), replacement)).toBe('/api/v1/affiliate/aff_abc/og');
    expect('/signup/affiliate/aff_abc/'.replace(new RegExp(regex), replacement)).toBe('/api/v1/affiliate/aff_abc/og');
    expect(manifest.routes.some((r) => r.method === 'GET' && r.path === '/api/v1/affiliate/:token/og')).toBe(true);
  });

  it('passe devant l’application, vers la passerelle, avec son TLS et ses limites', () => {
    expect(Number(value(`traefik.http.routers.${router}.priority`))).toBe(Number(value(`traefik.http.routers.${chatRouter}.priority`)));
    expect(value(`traefik.http.routers.${router}.service`)).toBe(gatewayRouter);
    expect(value(`traefik.http.routers.${router}.entrypoints`)).toBe(value(`traefik.http.routers.${gatewayRouter}.entrypoints`));
    expect(value(`traefik.http.routers.${router}.tls.certresolver`)).toBe(value(`traefik.http.routers.${gatewayRouter}.tls.certresolver`));
    expect(middlewares).toContain('rate-limit@file');
  });
});

/**
 * #18865 — les mêmes robots qui déplient le lien d'une FICHE, `/u/<pseudo>` ou l'adresse
 * courte `/@<pseudo>`, reçoivent la carte de profil au niveau Public
 * (`GET /api/v1/people/:username/og`). Sans ce routeur, la route de la passerelle n'est
 * jointe par personne : nginx sert la coquille, qui ne porte aucune balise de la personne.
 */
const FICHES = [
  { compose: 'docker-compose.staging.yml', router: 'frontend-staging-person-unfurl', chatRouter: 'frontend-staging-unfurl', gatewayRouter: 'gateway-staging' },
  { compose: 'docker-compose.prod.yml', router: 'frontend-person-unfurl', chatRouter: 'frontend-unfurl', gatewayRouter: 'gateway' },
] as const;

describe.each(FICHES)('$compose — les robots d’aperçu de /u/<pseudo> et /@<pseudo> vont à la passerelle', ({ compose, router, chatRouter, gatewayRouter }) => {
  const labels = labelsOf(fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8'));
  const value = (key: string) => {
    const raw = labels.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
    return raw === undefined ? undefined : composeLiteral(raw);
  };
  const rule = value(`traefik.http.routers.${router}.rule`) ?? '';
  const chatRule = value(`traefik.http.routers.${chatRouter}.rule`) ?? '';
  const middlewares = (value(`traefik.http.routers.${router}.middlewares`) ?? '').split(',');
  const rewrite = middlewares[0] ?? '';
  const pathPattern = goRegex(rule.match(/PathRegexp\(`([^`]+)`\)/)?.[1] ?? '$^');
  const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');

  it('écoute le même hôte et les mêmes robots que /chat/<lien>', () => {
    expect(rule.split(' && ')[0]).toBe(chatRule.split(' && ')[0]);
    expect(rule.match(/HeaderRegexp\([^)]*\)/)?.[0]).toBe(chatRule.match(/HeaderRegexp\([^)]*\)/)?.[0]);
    expect(ROBOTS.filter((ua) => !agent.test(ua))).toEqual([]);
    expect(HUMAINS.filter((ua) => agent.test(ua))).toEqual([]);
    expect(MOTEURS.filter((ua) => agent.test(ua))).toEqual([]);
  });

  it('ne capte qu’un pseudo que la passerelle accepte — jamais un média hérité servi sous /u/', () => {
    expect(pathPattern.test('/u/amani')).toBe(true);
    expect(pathPattern.test('/u/Amani_D-1/')).toBe(true);
    expect(pathPattern.test('/@amani')).toBe(true);
    expect(pathPattern.test('/@amani/')).toBe(true);
    expect(pathPattern.test(`/u/${'a'.repeat(64)}`)).toBe(true);
    expect(pathPattern.test(`/u/${'a'.repeat(65)}`)).toBe(false);
    expect(pathPattern.test('/u/')).toBe(false);
    expect(pathPattern.test('/@')).toBe(false);
    expect(pathPattern.test('/u/avatar.jpg')).toBe(false);
    expect(pathPattern.test('/u/avatars/2024/a.png')).toBe(false);
    expect(pathPattern.test('/u/amani/edit')).toBe(false);
    expect(pathPattern.test('/x/u/amani')).toBe(false);
    expect(rule).toContain(`!Query(\`${LINK_UNFURL_OPEN_QUERY.split('=')[0]}\`, \`${LINK_UNFURL_OPEN_QUERY.split('=')[1]}\`)`);
  });

  it('réécrit /u/<pseudo> et /@<pseudo> en la carte de profil que la passerelle SERT', () => {
    const regex = value(`traefik.http.middlewares.${rewrite}.replacepathregex.regex`) ?? '$^';
    const replacement = value(`traefik.http.middlewares.${rewrite}.replacepathregex.replacement`) ?? '';
    expect('/u/amani'.replace(new RegExp(regex), replacement)).toBe('/api/v1/people/amani/og');
    expect('/u/amani/'.replace(new RegExp(regex), replacement)).toBe('/api/v1/people/amani/og');
    expect('/@amani'.replace(new RegExp(regex), replacement)).toBe('/api/v1/people/amani/og');
    expect('/@amani/'.replace(new RegExp(regex), replacement)).toBe('/api/v1/people/amani/og');
    expect(manifest.routes.some((r) => r.method === 'GET' && r.path === '/api/v1/people/:username/og')).toBe(true);
  });

  it('passe devant l’application, vers la passerelle, avec son TLS et ses limites', () => {
    expect(Number(value(`traefik.http.routers.${router}.priority`))).toBe(Number(value(`traefik.http.routers.${chatRouter}.priority`)));
    expect(value(`traefik.http.routers.${router}.service`)).toBe(gatewayRouter);
    expect(value(`traefik.http.routers.${router}.entrypoints`)).toBe(value(`traefik.http.routers.${gatewayRouter}.entrypoints`));
    expect(value(`traefik.http.routers.${router}.tls.certresolver`)).toBe(value(`traefik.http.routers.${gatewayRouter}.tls.certresolver`));
    expect(middlewares).toContain('rate-limit@file');
  });
});

/**
 * #3673 (parapluie #19331) — les mêmes robots qui déplient le lien d'un CONTENU, `/post/<id>`,
 * `/reel/<id>`, `/story/<id>`, `/mood/<id>`, `/feeds/post/<id>` et les formes anciennes `/p/<id>`,
 * `/s/<id>`, reçoivent sa carte (`GET /api/v1/posts/:postId/og`). Sans ce routeur, la route de la
 * passerelle n'est jointe par personne : nginx sert la coquille de la famille `app`, qui ne nomme rien.
 */
const CONTENUS = [
  { compose: 'docker-compose.staging.yml', router: 'frontend-staging-content-unfurl', chatRouter: 'frontend-staging-unfurl', gatewayRouter: 'gateway-staging' },
  { compose: 'docker-compose.prod.yml', router: 'frontend-content-unfurl', chatRouter: 'frontend-unfurl', gatewayRouter: 'gateway' },
] as const;

const CONTENU_ID = '66f0c0ffee0000000000c0de';

describe.each(CONTENUS)('$compose — les robots d’aperçu d’un post, d’un réel, d’une story ou d’une humeur vont à la passerelle', ({ compose, router, chatRouter, gatewayRouter }) => {
  const labels = labelsOf(fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8'));
  const value = (key: string) => {
    const raw = labels.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
    return raw === undefined ? undefined : composeLiteral(raw);
  };
  const rule = value(`traefik.http.routers.${router}.rule`) ?? '';
  const chatRule = value(`traefik.http.routers.${chatRouter}.rule`) ?? '';
  const middlewares = (value(`traefik.http.routers.${router}.middlewares`) ?? '').split(',');
  const rewrite = middlewares[0] ?? '';
  const pathPattern = goRegex(rule.match(/PathRegexp\(`([^`]+)`\)/)?.[1] ?? '$^');
  const agent = goRegex(rule.match(/HeaderRegexp\(`User-Agent`, `([^`]+)`\)/)?.[1] ?? '$^');

  it('écoute le même hôte que /chat/<lien>, ses robots d’aperçu, et EN PLUS les moteurs de recherche (#22422)', () => {
    const agents = (source: string): string => source.match(/HeaderRegexp\(`User-Agent`, `\(\?i\)\(([^`]+)\)`\)/)?.[1] ?? '';
    expect(rule.split(' && ')[0]).toBe(chatRule.split(' && ')[0]);
    expect(agents(chatRule)).not.toBe('');
    expect(agents(rule)).toBe(`${agents(chatRule)}|${MOTEURS_ROUTES}`);
    expect(ROBOTS.filter((ua) => !agent.test(ua))).toEqual([]);
    expect(MOTEURS.filter((ua) => !agent.test(ua))).toEqual([]);
    expect(HUMAINS.filter((ua) => agent.test(ua))).toEqual([]);
  });

  it('ne capte que l’adresse d’un contenu dont l’identifiant est un ObjectId', () => {
    for (const chemin of ['post', 'reel', 'story', 'mood', 'feeds/post', 'p', 's']) {
      expect(pathPattern.test(`/${chemin}/${CONTENU_ID}`)).toBe(true);
      expect(pathPattern.test(`/${chemin}/${CONTENU_ID}/`)).toBe(true);
    }
    expect(pathPattern.test(`/post/${CONTENU_ID}/comments`)).toBe(false);
    expect(pathPattern.test('/post/123')).toBe(false);
    expect(pathPattern.test(`/posts/${CONTENU_ID}`)).toBe(false);
    expect(pathPattern.test(`/feeds/${CONTENU_ID}`)).toBe(false);
    expect(pathPattern.test(`/x/post/${CONTENU_ID}`)).toBe(false);
    expect(pathPattern.test('/reels')).toBe(false);
    expect(pathPattern.test('/stories/mine')).toBe(false);
    expect(rule).toContain(`!Query(\`${LINK_UNFURL_OPEN_QUERY.split('=')[0]}\`, \`${LINK_UNFURL_OPEN_QUERY.split('=')[1]}\`)`);
  });

  it('réécrit chaque adresse de contenu en la carte que la passerelle SERT', () => {
    const regex = value(`traefik.http.middlewares.${rewrite}.replacepathregex.regex`) ?? '$^';
    const replacement = value(`traefik.http.middlewares.${rewrite}.replacepathregex.replacement`) ?? '';
    for (const chemin of ['post', 'reel', 'story', 'mood', 'feeds/post', 'p', 's']) {
      expect(`/${chemin}/${CONTENU_ID}`.replace(new RegExp(regex), replacement)).toBe(`/api/v1/posts/${CONTENU_ID}/og`);
      expect(`/${chemin}/${CONTENU_ID}/`.replace(new RegExp(regex), replacement)).toBe(`/api/v1/posts/${CONTENU_ID}/og`);
    }
    expect(manifest.routes.some((r) => r.method === 'GET' && r.path === '/api/v1/posts/:postId/og')).toBe(true);
  });

  it('passe devant l’application, vers la passerelle, avec son TLS et ses limites', () => {
    expect(Number(value(`traefik.http.routers.${router}.priority`))).toBe(Number(value(`traefik.http.routers.${chatRouter}.priority`)));
    expect(value(`traefik.http.routers.${router}.service`)).toBe(gatewayRouter);
    expect(value(`traefik.http.routers.${router}.entrypoints`)).toBe(value(`traefik.http.routers.${gatewayRouter}.entrypoints`));
    expect(value(`traefik.http.routers.${router}.tls.certresolver`)).toBe(value(`traefik.http.routers.${gatewayRouter}.tls.certresolver`));
    expect(middlewares).toContain('rate-limit@file');
  });
});
