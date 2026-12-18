import { FILTERS, CSS } from '../fait-main/kit.mjs';
export const FONTS = ['Bangers', 'Caveat Brush', 'Permanent Marker', 'Gochi Hand'];
export const MCSS = `
@keyframes flapA{0%{opacity:1}50%{opacity:0}}@keyframes flapB{0%{opacity:0}50%{opacity:1}}
.flapA{animation:flapA .25s steps(1) infinite}.flapB{animation:flapB .25s steps(1) infinite}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}.bob{animation:bob 1.125s ease-in-out infinite}
@keyframes bobS{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}.bobS{animation:bobS 2.25s ease-in-out infinite}
@keyframes wave{0%,100%{transform:rotate(0)}25%{transform:rotate(-22deg)}75%{transform:rotate(14deg)}}.wave{animation:wave .75s ease-in-out infinite}
@keyframes orbit{to{transform:rotate(360deg)}}.orbit{animation:orbit 1.125s linear infinite}
@keyframes steam{0%{transform:translate(0,6px) scale(.6);opacity:0}25%{opacity:1}100%{transform:translate(4px,-26px) scale(1.2);opacity:0}}.steam{animation:steam 1.125s ease-out infinite;transform-box:fill-box;transform-origin:50% 100%}
.steam2{animation:steam 1.125s ease-out infinite;animation-delay:-.56s;transform-box:fill-box;transform-origin:50% 100%}
@keyframes fire{0%,100%{transform:scale(1,1)}50%{transform:scale(1.08,.9)}}.fire{animation:fire .25s steps(2) infinite;transform-box:fill-box;transform-origin:50% 100%}
@keyframes zoomx{0%{transform:translateX(-30px)}100%{transform:translateX(30px)}}.zoomx{animation:zoomx 2.25s linear infinite}
@keyframes lines{0%{transform:translateX(30px);opacity:0}30%{opacity:1}100%{transform:translateX(-50px);opacity:0}}.lines{animation:lines .5625s linear infinite}
@keyframes shiver{0%,100%{transform:translate(0,0)}25%{transform:translate(-1.5px,.5px)}50%{transform:translate(1.5px,-.5px)}75%{transform:translate(-1px,-.5px)}}.shiver{animation:shiver .25s steps(4) infinite}
@keyframes tearL{0%{transform:translate(0,0) scale(.6);opacity:0}15%{opacity:1}100%{transform:translate(-22px,40px) scale(1);opacity:0}}.tearL{animation:tearL .75s ease-in infinite;transform-box:fill-box}
@keyframes tearR{0%{transform:translate(0,0) scale(.6);opacity:0}15%{opacity:1}100%{transform:translate(22px,40px) scale(1);opacity:0}}.tearR{animation:tearR .75s ease-in infinite;animation-delay:-.375s;transform-box:fill-box}
@keyframes popin{0%,10%{transform:scale(0)}22%{transform:scale(1.2)}30%,100%{transform:scale(1)}}.popin{animation:popin 2.25s ease-out infinite;transform-box:fill-box;transform-origin:50% 50%}
@keyframes thump{0%,100%{transform:translateX(0)}12%{transform:translateX(9px)}24%{transform:translateX(0)}}.thump{animation:thump .75s ease-out infinite}
@keyframes lean{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}.lean{animation:lean .5625s ease-in-out infinite}
@keyframes roll{0%,100%{transform:rotate(-14deg)}50%{transform:rotate(14deg)}}.roll{animation:roll .5625s ease-in-out infinite}
@keyframes zz{0%{transform:translate(0,0) scale(.5);opacity:0}30%{opacity:1}100%{transform:translate(14px,-30px) scale(1.1);opacity:0}}.zz{animation:zz 2.25s ease-out infinite;transform-box:fill-box}.zz2{animation:zz 2.25s ease-out infinite;animation-delay:-1.125s;transform-box:fill-box}
@keyframes splat{0%,8%{transform:translateX(-120px) scale(1,1)}20%{transform:translateX(0) scale(1,1)}24%{transform:translateX(4px) scale(.7,1.2)}30%,82%{transform:translateX(4px) scale(.72,1.18)}100%{transform:translateX(0) translateY(30px) scale(.9,1) rotate(20deg);opacity:0}}.splat{animation:splat 2.25s ease-in infinite}
@keyframes plate{0%{transform:translate(0,0) rotate(0)}60%{transform:translate(92px,-24px) rotate(540deg)}61%,100%{transform:translate(92px,-24px) rotate(540deg);opacity:0}}.plate{animation:plate 1.125s linear infinite;transform-box:fill-box;transform-origin:50% 50%}
@keyframes duck{0%,40%{transform:translateY(0)}50%,70%{transform:translateY(10px) scale(1,.92)}80%,100%{transform:translateY(0)}}.duck{animation:duck 1.125s ease-in-out infinite}
@keyframes knock{0%,100%{transform:rotate(0)}10%{transform:rotate(-18deg)}20%{transform:rotate(4deg)}30%{transform:rotate(-18deg)}40%,100%{transform:rotate(0)}}.knock{animation:knock 1.125s ease-in-out infinite}
@keyframes flash{0%,49%{opacity:1}50%,100%{opacity:0}}.flash{animation:flash .5s steps(1) infinite}
@keyframes chew{0%,100%{transform:scale(1,1)}50%{transform:scale(1.04,.96)}}.chew{animation:chew .25s steps(2) infinite;transform-box:fill-box;transform-origin:50% 100%}
@keyframes swing{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}}.swing{animation:swing 2.25s ease-in-out infinite}
@keyframes lift{0%,100%{transform:translateY(8px)}50%{transform:translateY(-10px)}}.lift{animation:lift 1.125s ease-in-out infinite}
@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.15)}}.pulse{animation:pulse .5625s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 50%}
@keyframes drift{0%{transform:translate(0,0);opacity:0}20%{opacity:1}100%{transform:translate(0,-60px);opacity:0}}.drift{animation:drift 2.25s ease-out infinite;transform-box:fill-box}.drift2{animation:drift 2.25s ease-out infinite;animation-delay:-.75s;transform-box:fill-box}.drift3{animation:drift 2.25s ease-out infinite;animation-delay:-1.5s;transform-box:fill-box}
@keyframes jitter{0%,100%{transform:translate(0,0) rotate(0)}25%{transform:translate(-4px,2px) rotate(-6deg)}50%{transform:translate(3px,-3px) rotate(5deg)}75%{transform:translate(4px,2px) rotate(-3deg)}}.jitter{animation:jitter .25s steps(4) infinite;transform-box:fill-box;transform-origin:50% 50%}
@keyframes peck{0%,100%{transform:translateX(0)}20%{transform:translateX(8px)}40%{transform:translateX(0)}}.peck{animation:peck .5625s ease-in-out infinite}
.peck2{animation:peck .5625s ease-in-out infinite;animation-delay:-.28s}
`;
const link = `<link href="https://fonts.googleapis.com/css2?${FONTS.map((f) => 'family=' + f.replace(/ /g, '+')).join('&')}&display=swap" rel="stylesheet">`;
export const page = (items, { size = 200, cols = 6, bg = 'transparent' } = {}) => `<!doctype html><html><head><meta charset="utf-8">${link}<style>${CSS}${MCSS}body{margin:0;background:${bg}}</style></head><body>${FILTERS}<div style="display:grid;grid-template-columns:repeat(${cols},${size}px)">${items.map((s) => `<div style="width:${size}px;height:${size}px"><svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 264 264" width="${size}" height="${size}" style="display:block;overflow:visible"><g filter="url(#cut)">${s.scene}</g></svg></div>`).join('')}</div><script>document.fonts.ready.then(()=>Promise.all(${JSON.stringify(FONTS)}.map(f=>document.fonts.load('40px "'+f+'"').catch(()=>{})))).then(()=>{window.READY=true})</script></body></html>`;
