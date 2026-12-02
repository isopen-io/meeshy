import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
const served = await startDistServer(new URL('../dist/', import.meta.url).pathname, { serviceWorker: false });
const browser = await launchChromium();
const ctx = await browser.newContext({ viewport: { width: 390, height: 2400 }, colorScheme: 'dark', locale: 'fr-FR' });
const p = await ctx.newPage();
await p.goto(served.base + '/chats', { waitUntil: 'load' }); await p.waitForSelector('[data-friend-suggestions] [data-suggestion]', { state: 'attached' }); await p.waitForTimeout(500);
console.log(await p.evaluate(() => { const sec=document.querySelector('[data-friend-suggestions]'); const card=sec.querySelector('[data-suggestion="u-tiago"]'); const t=card.getBoundingClientRect().top; const rel=(e)=>{const r=e.getBoundingClientRect(); return [Math.round(r.top-t), Math.round(r.height)]}; return JSON.stringify({ section: Math.round(sec.getBoundingClientRect().height), h2: Math.round(sec.querySelector('h2').getBoundingClientRect().height), track: Math.round(sec.querySelector('ul').getBoundingClientRect().height), card: Math.round(card.getBoundingClientRect().height), parts: [...card.querySelectorAll('[data-suggestion-profile] > *, [data-connection], [data-suggestion-profile]')].map((e)=>[e.tagName+(e.getAttributeNames().find(a=>a.startsWith('data-'))??''), ...rel(e)]) }); }));
await browser.close(); process.exit(0);
