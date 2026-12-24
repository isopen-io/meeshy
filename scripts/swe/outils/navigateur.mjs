// LE NAVIGATEUR de la recette web : même langage que la télécommande du simulateur (#26358).
// Lancé DANS le bac : le code du lot, son serveur Vite et Chrome y restent enfermés.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [arbre, port, cible, profil, vue = 'mobile'] = process.argv.slice(2);
const { chromium } = createRequire(join(arbre, 'package.json'))('@playwright/test');
const adresse = `http://localhost:${Number(port) + 1}`;
const vite = spawn('bun', ['x', 'vite', '--port', String(Number(port) + 1), '--strictPort'], { cwd: join(arbre, 'apps/web'), env: { ...process.env, MEESHY_PROXY_TARGET: cible, VITE_DATA_SOURCE: 'gateway' }, stdio: 'inherit' });
process.on('exit', () => vite.kill());
for (let i = 0; i < 90; i += 1) { if (await fetch(adresse).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 1000)); }

// Le profil se garde d'une recette à l'autre : le staging refuse les connexions répétées.
const navigateur = await chromium.launchPersistentContext(profil, { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox', '--disable-gpu', '--disable-crash-reporter'],
  viewport: vue === 'mobile' ? { width: 402, height: 874 } : { width: 1280, height: 860 }, locale: 'fr-FR', hasTouch: vue === 'mobile' });
const page = navigateur.pages()[0] ?? await navigateur.newPage();
const erreurs = [];
page.on('pageerror', (e) => erreurs.push(e.message.slice(0, 200)));
await page.goto(adresse);

const lis = () => page.evaluate(() => {
  const roles = 'a,button,input,textarea,select,img,h1,h2,h3,p,span,li,label,[role],[aria-label],[data-testid]';
  const vues = new Set();
  return [...document.querySelectorAll(roles)].flatMap((e) => {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || getComputedStyle(e).visibility === 'hidden') return [];
    const propre = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
    const nom = e.getAttribute('aria-label') || e.getAttribute('alt') || propre || (e.matches('a,button') ? e.textContent.trim() : '');
    const id = e.getAttribute('data-testid') || e.id;
    if (!nom && !id && !e.matches('input,textarea,select')) return [];
    const ligne = [`${e.getAttribute('role') || e.tagName.toLowerCase()} (${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)})`, nom && `« ${nom.slice(0, 160)} »`, id && `[${id}]`,
      'value' in e && e.type !== 'password' && e.value ? `= ${e.value}` : '', e.placeholder ? `invite « ${e.placeholder} »` : '', e.disabled ? 'désactivé' : ''].filter(Boolean).join(' ');
    if (vues.has(ligne)) return [];
    vues.add(ligne);
    return [ligne];
  }).join('\n');
});
const cible1 = async (texte, exact) => {
  const essais = [page.getByLabel(texte, { exact }), page.getByRole('button', { name: texte, exact }), page.getByText(texte, { exact }), page.getByPlaceholder(texte, { exact }), page.locator(`[id="${CSS_ID(texte)}"],[data-testid="${CSS_ID(texte)}"]`)];
  for (const e of essais) if (await e.first().isVisible().catch(() => false)) return e.first();
  return null;
};
const CSS_ID = (t) => t.replace(/["\\]/g, '\\$&');
const touche = async (texte, exact) => { const e = await cible1(texte, exact); if (!e) return `absent : ${texte}`; await e.click({ timeout: 5000 }); return 'ok'; };
const n = (r) => r.split(' ').map(Number);
const actions = {
  tree: async () => `${page.url().replace(adresse, '')}\n${await lis()}${erreurs.length ? `\nERREURS DE LA PAGE :\n${erreurs.splice(0).join('\n')}` : ''}`,
  tap: (r) => touche(r, true), tapc: (r) => touche(r, false),
  xy: async (r) => { const [x, y] = n(r); await page.mouse.click(x, y); return 'ok'; },
  press: async (r) => { const [x, y, s] = n(r); await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(s * 1000); await page.mouse.up(); return 'ok'; },
  drag: async (r) => { const [a, b, c, d] = n(r); await page.mouse.move(a, b); await page.mouse.down(); await page.mouse.move(c, d, { steps: 12 }); await page.mouse.up(); return 'ok'; },
  type: async (r) => { await page.keyboard.type(r); return 'ok'; },
  key: async (r) => { await page.keyboard.press(r); return 'ok'; },
  url: async (r) => { if (!r.startsWith('/')) return 'adresse : un chemin de l’application, par exemple /chats'; await page.goto(adresse + r); return 'ok'; },
  sleep: async (r) => { await page.waitForTimeout(Math.min(Number(r) || 1, 30) * 1000); return 'ok'; },
  shot: async (r) => { await page.screenshot({ path: r }); return 'ok'; },
};
let file = Promise.resolve();
net.createServer((c) => {
  c.setEncoding('utf8');
  c.on('error', () => {});
  c.once('data', (d) => {
    const [verbe, ...reste] = d.trim().split(' ');
    file = file.then(async () => { const f = actions[verbe]; c.end(`${f ? await f(reste.join(' ')).catch((e) => `absent : ${e.message.split('\n')[0]}`) : `commande inconnue : ${verbe}`}\n<<END>>\n`); });
  });
}).listen(Number(port), '127.0.0.1', () => console.log('NAVIGATEUR PRÊT'));
