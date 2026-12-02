import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
const served = await startDistServer(new URL('../dist/', import.meta.url).pathname, { serviceWorker: false });
const browser = await launchChromium();
const TEXTS = '[data-suggestion-name],[data-person-name],[data-person-handle],[data-suggestion-reason],[data-request-message],[data-request-level],time,.kit-badge__content,[data-connection],[data-connection] span,[data-suggestion-message] span,[data-request-cancel] span,.friend-glass__disc';
const measure = async (page, scope) => {
  const items = await page.evaluate(([scope, TEXTS]) => {
    const cv=document.createElement('canvas'); cv.width=cv.height=1; const cx=cv.getContext('2d',{willReadFrequently:true}); const parse = (v) => { cx.clearRect(0,0,1,1); cx.fillStyle='#000'; cx.fillStyle=v; cx.fillRect(0,0,1,1); const d=cx.getImageData(0,0,1,1).data; const a=d[3]/255; return a===0?[0,0,0,0]:[d[0],d[1],d[2],a]; }; document.querySelectorAll('body *').forEach((e)=>{ if(getComputedStyle(e).position==='fixed' && !e.querySelector('.friend-glass')) e.style.visibility='hidden'; });
    return [...document.querySelectorAll(scope)].flatMap((host) => [...host.querySelectorAll(TEXTS)].filter((el)=>[...el.childNodes].some((n)=>n.nodeType===3&&n.textContent.trim()!=='')||el.matches('.friend-glass__disc')).map((el) => { const r=el.getBoundingClientRect(); return { what: (el.getAttributeNames().find((a)=>a.startsWith('data-'))??el.className??el.tagName)+':'+(el.textContent||'').slice(0,14), host: host.dataset.suggestion??host.dataset.request, color: parse(getComputedStyle(el).color), x:r.left,y:r.top,w:r.width,h:r.height, glyph: el.matches('.friend-glass__disc') }; })).filter((i)=>i.w>0&&i.y>=0&&i.y+i.h<=innerHeight&&i.x>=0&&i.x+i.w<=innerWidth);
  }, [scope, TEXTS]);
  const shown = (await page.screenshot()).toString('base64');
  const hide = await page.addStyleTag({ content: '.friend-glass *{color:transparent!important;-webkit-text-fill-color:transparent!important} .friend-glass :is(button,a) svg{visibility:hidden}' });
  await page.waitForTimeout(100);
  const hidden = (await page.screenshot()).toString('base64');
  await hide.evaluate((n)=>n.remove());
  return page.evaluate(async ([items, shown, hidden]) => {
    const load = async (b64) => { const img = new Image(); img.src='data:image/png;base64,'+b64; await img.decode(); const c=document.createElement('canvas'); c.width=img.width; c.height=img.height; const g=c.getContext('2d'); g.drawImage(img,0,0); return g; };
    const [gs, gh] = [await load(shown), await load(hidden)];
    const lum=(c)=>{const f=(v)=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
    return items.map((i)=>{ const box=[Math.floor(i.x),Math.floor(i.y),Math.max(1,Math.floor(i.w)),Math.max(1,Math.floor(i.h))]; const a=gs.getImageData(...box).data, d=gh.getImageData(...box).data; let worst=99, n=0; for(let p=0;p<d.length;p+=4){ if(Math.abs(a[p]-d[p])+Math.abs(a[p+1]-d[p+1])+Math.abs(a[p+2]-d[p+2])<24) continue; n++; const bg=[d[p],d[p+1],d[p+2]]; const al=i.color[3]; const fg=[0,1,2].map((j)=>i.color[j]*al+bg[j]*(1-al)); const [hi,lo]=[lum(fg),lum(bg)].sort((x,y)=>y-x); const r=(hi+.05)/(lo+.05); if(r<worst) worst=r; } return { ...i, ratio: worst, n }; }).filter((i)=>i.n>0);
  }, [items, shown, hidden]);
};
const report = (label, rows) => { const bad = rows.filter((r)=>r.ratio < (r.glyph?3:4.5)); const min = rows.reduce((m,r)=>r.ratio<m.ratio?r:m, {ratio:99}); console.log(`${label}: ${rows.length} mesures, min ${min.ratio.toFixed(2)} (${min.host} ${min.what})${bad.length?' ROUGE '+JSON.stringify(bad.map((b)=>[b.host,b.what,b.ratio.toFixed(2)])):''}`); };
try {
  for (const scheme of ['light','dark']) for (const accent of [null,'#000000','#ffffff']) {
    const context = await browser.newContext({ viewport: { width: 375, height: Number(process.env.VH ?? 1600) }, colorScheme: scheme, locale: 'fr-FR', deviceScaleFactor: 1 });
    const page = await context.newPage();
    const force = async () => { if (process.env.NOBLUR) await page.addStyleTag({ content: '.glass{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' }); if (process.env.RT) { const c = await context.newCDPSession(page); await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }, { name: 'prefers-color-scheme', value: scheme }] }); console.log('rt', await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches + ' bite=' + getComputedStyle(document.querySelector('.friend-glass')).getPropertyValue('--friend-bite'))); } if (accent) await page.addStyleTag({ content: `.friend-glass{--friend-accent:${accent}!important}` }); };
    await page.goto(served.base + '/discover'); await page.waitForSelector('[data-friends-section="suggestions"]'); await force();
    await page.click('[data-suggestion="u-nora"] [data-connection="none"]'); await page.waitForSelector('[data-suggestion="u-nora"][data-relationship="pendingSent"]'); await page.mouse.move(2,2);
    await page.waitForTimeout(6000);
    report(`amis ${scheme} accent=${accent ?? 'réel'}`, await measure(page, '.friend-glass'));
    await page.goto(served.base + '/chats'); await page.waitForSelector('[data-row]'); await page.waitForSelector('[data-friend-suggestions]', { state: 'attached' }); await force();
    await page.waitForSelector('[data-friend-suggestions] [data-suggestion]', { state: 'attached' }); await page.evaluate(() => { const s=[...document.querySelectorAll('*')].find(e=>e.scrollHeight>e.clientHeight+50 && getComputedStyle(e).overflowY!=='visible' && e.querySelector('[data-row]')); if(s) s.scrollTop=s.scrollHeight; window.scrollTo(0, document.body.scrollHeight); document.querySelector('[data-friend-suggestions]').scrollIntoView({block:'center'}); }); await page.waitForTimeout(500); console.log(await page.evaluate(()=>JSON.stringify([...document.querySelectorAll('[data-friend-suggestions] .friend-glass')].map(e=>{const r=e.getBoundingClientRect();return [r.left|0,r.top|0,innerHeight]}))));
    report(`bande ${scheme} accent=${accent ?? 'réel'}`, await measure(page, '[data-friend-suggestions] .friend-glass'));
    await context.close();
  }
} finally { await browser.close(); }
process.exit(0);
