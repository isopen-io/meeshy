export const INK = '#1c1941';
const esc = (s) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export const heart = (x,y,s,c='#f43f5e') => `<path d="M${x} ${y+s*.9} C${x-s*1.7} ${y-s*.1} ${x-s*.9} ${y-s*1.2} ${x} ${y-s*.35} C${x+s*.9} ${y-s*1.2} ${x+s*1.7} ${y-s*.1} ${x} ${y+s*.9}Z" fill="${c}"/>`;
export const star = (x,y,r,c='#fbbf24') => { const p=[...Array(10)].map((_,i)=>{const a=Math.PI/5*i-Math.PI/2, rr=i%2?r*.45:r; return `${(x+Math.cos(a)*rr).toFixed(1)} ${(y+Math.sin(a)*rr).toFixed(1)}`}); return `<path d="M${p.join(' L')}Z" fill="${c}"/>`; };
export const sparkle = (x,y,s,c='#fde047') => `<path d="M${x} ${y-s} Q${x+s*.2} ${y-s*.2} ${x+s} ${y} Q${x+s*.2} ${y+s*.2} ${x} ${y+s} Q${x-s*.2} ${y+s*.2} ${x-s} ${y} Q${x-s*.2} ${y-s*.2} ${x} ${y-s}Z" fill="${c}"/>`;
export const g = (cls, inner, tr='') => `<g ${tr?`transform="${tr}"`:''}><g class="${cls}">${inner}</g></g>`;

/* ---------- FACES ---------- */
const eye = (k,x,y,s) => {
  const r=4.2*s;
  switch(k){
    case 'dot': return `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r*1.15}" fill="${INK}"/><circle cx="${x+r*.35}" cy="${y-r*.4}" r="${r*.38}" fill="#fff"/>`;
    case 'joy': return `<path d="M${x-r*1.3} ${y+r*.4} q${r*1.3} ${-r*2} ${r*2.6} 0" fill="none" stroke="${INK}" stroke-width="${2.6*s}" stroke-linecap="round"/>`;
    case 'heart': return heart(x,y,r*1.15,'#e11d48');
    case 'star': return star(x,y,r*1.5,'#f59e0b');
    case 'x': return `<path d="M${x-r} ${y-r} L${x+r} ${y+r} M${x+r} ${y-r} L${x-r} ${y+r}" stroke="${INK}" stroke-width="${2.6*s}" stroke-linecap="round"/>`;
    case 'sad': return `<ellipse cx="${x}" cy="${y+r*.2}" rx="${r*.9}" ry="${r}" fill="${INK}"/><circle cx="${x+r*.3}" cy="${y-r*.2}" r="${r*.35}" fill="#fff"/><path d="M${x-r*1.4} ${y-r*1.5} L${x+r*1.2} ${y-r*2.3}" transform="${x<100?'':`scale(-1 1) translate(${-2*x} 0)`}" stroke="${INK}" stroke-width="${2.2*s}" stroke-linecap="round"/>`;
    case 'angry': return `<ellipse cx="${x}" cy="${y+r*.3}" rx="${r*.9}" ry="${r*.8}" fill="${INK}"/><path d="M${x-r*1.5} ${y-r*2} L${x+r*1.3} ${y-r*.9}" transform="${x<100?'':`scale(-1 1) translate(${-2*x} 0)`}" stroke="${INK}" stroke-width="${2.8*s}" stroke-linecap="round"/>`;
    case 'sleepy': return `<path d="M${x-r*1.2} ${y} q${r*1.2} ${r*1.2} ${r*2.4} 0" fill="none" stroke="${INK}" stroke-width="${2.4*s}" stroke-linecap="round"/>`;
    case 'wide': return `<circle cx="${x}" cy="${y}" r="${r*1.5}" fill="#fff" stroke="${INK}" stroke-width="${2*s}"/><circle cx="${x}" cy="${y}" r="${r*.7}" fill="${INK}"/>`;
    case 'spiral': return `<path d="M${x} ${y} m-1 0 a1 1 0 1 1 2 0 a2.5 2.5 0 1 1 -5 0 a4 4 0 1 1 8 0 a5.5 5.5 0 1 1 -11 0" transform="translate(${x} ${y}) scale(${s}) translate(${-x} ${-y})" fill="none" stroke="${INK}" stroke-width="1.8"/>`;
    case 'teary': return `${eye('dot',x,y,s)}<path d="M${x-r*.2} ${y+r*1.2} q${-r*.8} ${r*1.6} 0 ${r*2.2} q${r*.8} ${-r*.6} 0 ${-r*2.2}Z" fill="#60a5fa"/>`;
    case 'cool': return '';
  }
  return '';
};
const mouth = (k,x,y,s) => {
  const w=7*s, sw=2.6*s;
  switch(k){
    case 'smile': return `<path d="M${x-w} ${y} q${w} ${w*.9} ${w*2} 0" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/>`;
    case 'open': return `<path d="M${x-w} ${y-1} q${w} ${w*1.6} ${w*2} 0 z" fill="${INK}"/><path d="M${x-w*.5} ${y+w*.55} q${w*.5} ${w*.4} ${w} 0" fill="#fb7185"/>`;
    case 'frown': return `<path d="M${x-w*.8} ${y+w*.5} q${w*.8} ${-w*.8} ${w*1.6} 0" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/>`;
    case 'wavy': return `<path d="M${x-w} ${y} q${w/2} ${-w/3} ${w} 0 q${w/2} ${w/3} ${w} 0" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/>`;
    case 'o': return `<ellipse cx="${x}" cy="${y+2*s}" rx="${w*.45}" ry="${w*.6}" fill="${INK}"/>`;
    case 'tongue': return `<path d="M${x-w} ${y} q${w} ${w*.9} ${w*2} 0" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/><path d="M${x+w*.1} ${y+w*.4} q${w*.5} ${w*1.2} ${w} 0" fill="#fb7185" stroke="${INK}" stroke-width="${1.4*s}"/>`;
    case 'grit': return `<rect x="${x-w}" y="${y-w*.3}" width="${w*2}" height="${w*.9}" rx="${w*.3}" fill="#fff" stroke="${INK}" stroke-width="${sw*.8}"/><path d="M${x-w*.35} ${y-w*.3} v${w*.9} M${x+w*.35} ${y-w*.3} v${w*.9}" stroke="${INK}" stroke-width="${1.2*s}"/>`;
    case 'flat': return `<path d="M${x-w*.7} ${y+2} h${w*1.4}" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/>`;
    case 'kiss': return `<path d="M${x-1} ${y-w*.4} q${w*.7} ${w*.3} 0 ${w*.6} q${w*.7} ${w*.3} 0 ${w*.6}" fill="none" stroke="${INK}" stroke-width="${sw}" stroke-linecap="round"/>`;
    case 'drool': return `${mouth('open',x,y,s)}<path d="M${x+w*.7} ${y+w*.5} q${-w*.3} ${w} 0 ${w*1.3} q${w*.3} ${-w*.3} 0 ${-w*1.3}" fill="#7dd3fc"/>`;
  }
  return '';
};
/* face(cfg, cx, cy, s, gap) */
export function face(f, cx, cy, s=1, gap=13){
  const blush = f.blush ? `<ellipse cx="${cx-gap*s-5*s}" cy="${cy+7*s}" rx="${5*s}" ry="${3*s}" fill="#fb7185" opacity=".55"/><ellipse cx="${cx+gap*s+5*s}" cy="${cy+7*s}" rx="${5*s}" ry="${3*s}" fill="#fb7185" opacity=".55"/>` : '';
  const shades = f.eyes==='cool' ? `<path d="M${cx-gap*s-9*s} ${cy-5*s} h${(gap*2+18)*s} v${3*s} q${-2*s} ${10*s} ${-9*s} ${10*s} h${-3*s} q${-6*s} 0 ${-gap*s+3*s} ${-8*s} q${-1*s} ${8*s} ${-gap*s+3*s} ${8*s} h${-3*s} q${-7*s} 0 ${-9*s} ${-10*s} z" fill="${INK}"/><path d="M${cx-gap*s-4*s} ${cy-2*s} l${4*s} 0" stroke="#fff" stroke-width="${1.6*s}" stroke-linecap="round" opacity=".7"/>` : '';
  return `${blush}<g class="e">${eye(f.eyes,cx-gap*s,cy,s)}${eye(f.eyes,cx+gap*s,cy,s)}</g>${shades}${mouth(f.mouth,cx,cy+12*s,s)}`;
}

/* ---------- MOODS ---------- */
export const MOODS = {
  joie:      { label:'Joie', face:{eyes:'joy',mouth:'open',blush:true}, anim:'hop', fx:'sparkles' },
  amour:     { label:'In love', face:{eyes:'heart',mouth:'smile',blush:true}, anim:'beat', fx:'hearts' },
  rage:      { label:'Rage', face:{eyes:'angry',mouth:'grit'}, anim:'shake', fx:'steam' },
  tristesse: { label:'Tristesse', face:{eyes:'teary',mouth:'frown'}, anim:'droop', fx:'tears' },
  'coeur-brise': { label:'Cœur brisé', face:{eyes:'sad',mouth:'wavy'}, anim:'sway', fx:'broken' },
  morose:    { label:'Morose', face:{eyes:'sleepy',mouth:'flat'}, anim:'sink', fx:'cloud' },
  fatigue:   { label:'Fatigue', face:{eyes:'sleepy',mouth:'o'}, anim:'melt', fx:'zzz' },
  faim:      { label:'Faim', face:{eyes:'star',mouth:'drool'}, anim:'wobble', fx:'cutlery' },
  surprise:  { label:'Surprise', face:{eyes:'wide',mouth:'o'}, anim:'pop', fx:'exclaim' },
  peur:      { label:'Peur', face:{eyes:'wide',mouth:'wavy'}, anim:'tremble', fx:'sweat' },
  fete:      { label:'Fête', face:{eyes:'joy',mouth:'tongue',blush:true}, anim:'dance', fx:'confetti' },
  cool:      { label:'Cool', face:{eyes:'cool',mouth:'smile'}, anim:'nod', fx:'shine' },
};

/* fx layers: class x (animated with mood fx anim) */
export function fx(kind, box){
  const [l,t,r] = box; // left, top, right of body
  switch(kind){
    case 'sparkles': return `<g class="x">${sparkle(l-6,t+20,8)}${sparkle(r+6,t+6,10)}${sparkle(r+2,t+48,6,'#a5f3fc')}</g>`;
    case 'hearts': return `<g class="xr">${heart(l-4,t+18,8)}${heart(r+6,t+4,10,'#fb7185')}${heart(r-4,t-14,6)}</g>`;
    case 'steam': return `<g class="xr"><path d="M${l+6} ${t-2} q-6 -8 0 -16 q6 -8 0 -16" fill="none" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/><path d="M${r-6} ${t-2} q6 -8 0 -16 q-6 -8 0 -16" fill="none" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/></g><g class="x"><path d="M${r-2} ${t+6} q4 0 4 -6 M${r+8} ${t} q0 4 6 4 M${r+14} ${t+10} q-4 0 -4 6 M${r+4} ${t+16} q0 -4 -6 -4" fill="none" stroke="#ef4444" stroke-width="3" stroke-linecap="round"/></g>`;
    case 'tears': return `<g class="xf"><path d="M${l+8} ${t+40} q-5 8 0 11 q5 -3 0 -11z" fill="#60a5fa"/><path d="M${r-8} ${t+44} q-5 8 0 11 q5 -3 0 -11z" fill="#60a5fa"/></g>`;
    case 'broken': return `<g class="xl"><path d="M${r+8} ${t+14} C${r-12} ${t+2} ${r-2} ${t-12} ${r+8} ${t-2} L${r+5} ${t+4} L${r+10} ${t+7}Z" fill="#e11d48"/></g><g class="xrr"><path d="M${r+8} ${t+14} C${r+28} ${t+2} ${r+18} ${t-12} ${r+8} ${t-2} L${r+5} ${t+4} L${r+10} ${t+7}Z" fill="#e11d48"/></g>`;
    case 'cloud': return `<g class="xd"><path d="M${(l+r)/2-26} ${t-14} a10 10 0 0 1 8 -16 a13 13 0 0 1 24 -4 a11 11 0 0 1 20 10 a8 8 0 0 1 -2 10 z" fill="#64748b"/></g><g class="xf"><path d="M${(l+r)/2-14} ${t-4} l-2 6 M${(l+r)/2} ${t-2} l-2 6 M${(l+r)/2+14} ${t-4} l-2 6" stroke="#60a5fa" stroke-width="3" stroke-linecap="round"/></g>`;
    case 'zzz': return `<g class="xr"><text x="${r+2}" y="${t+6}" font-size="18" font-weight="900" fill="#6366f1" font-family="system-ui,sans-serif">z</text><text x="${r+14}" y="${t-8}" font-size="13" font-weight="900" fill="#818cf8" font-family="system-ui,sans-serif">z</text></g>`;
    case 'cutlery': return `<g class="x"><path d="M${l-10} ${t+10} v40 M${l-14} ${t+10} v12 q4 4 8 0 v-12" fill="none" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/><path d="M${r+10} ${t+50} v-40 q9 8 0 20" fill="#cbd5e1" stroke="#94a3b8" stroke-width="2"/></g>`;
    case 'exclaim': return `<g class="x"><text x="${r+4}" y="${t+14}" font-size="34" font-weight="900" fill="#ef4444" font-family="system-ui,sans-serif">!</text><text x="${l-22}" y="${t+18}" font-size="26" font-weight="900" fill="#8b5cf6" font-family="system-ui,sans-serif">?</text></g>`;
    case 'sweat': return `<g class="xf"><path d="M${r-4} ${t+6} q-6 9 0 13 q6 -4 0 -13z" fill="#7dd3fc" stroke="#38bdf8" stroke-width="1"/></g><g class="x"><path d="M${l-8} ${t+30} h-10 M${l-6} ${t+40} h-14 M${r+8} ${t+36} h12" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/></g>`;
    case 'confetti': return `<g class="x">${[[l-8,t+8,'#f43f5e'],[r+8,t-2,'#22d3ee'],[r+12,t+40,'#fbbf24'],[l-14,t+44,'#a78bfa'],[(l+r)/2,t-18,'#34d399']].map(([x,y,c],i)=>`<rect x="${x}" y="${y}" width="8" height="12" rx="2" fill="${c}" transform="rotate(${i*37} ${x} ${y})"/>`).join('')}</g>`;
    case 'shine': return `<g class="x">${sparkle(r+4,t+4,9,'#fde047')}${sparkle(l-4,t+30,6,'#fff')}</g>`;
  }
  return '';
}

export const ANIMS = {
  hop:'@keyframes hop{0%,80%,100%{transform:translateY(0) scale(1)}15%{transform:translateY(0) scale(1.08,.9)}40%{transform:translateY(-22px) scale(.95,1.06)}65%{transform:translateY(0) scale(1.05,.95)}}',
  beat:'@keyframes beat{0%,50%,100%{transform:scale(1)}12%{transform:scale(1.12)}24%{transform:scale(1)}36%{transform:scale(1.08)}}',
  shake:'@keyframes shake{0%,100%{transform:translateX(0)}10%,30%,50%,70%,90%{transform:translateX(-5px) rotate(-2deg)}20%,40%,60%,80%{transform:translateX(5px) rotate(2deg)}}',
  droop:'@keyframes droop{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(5px) scale(1.03,.96)}}',
  sway:'@keyframes sway{0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}}',
  sink:'@keyframes sink{0%,100%{transform:translateY(0)}50%{transform:translateY(8px)}}',
  melt:'@keyframes melt{0%,100%{transform:scale(1)}50%{transform:scale(1.12,.82)}}',
  wobble:'@keyframes wobble{0%,100%{transform:rotate(0)}20%{transform:rotate(-10deg)}40%{transform:rotate(8deg)}60%{transform:rotate(-5deg)}80%{transform:rotate(3deg)}}',
  pop:'@keyframes pop{0%,40%,100%{transform:scale(1)}55%,85%{transform:scale(1.16)}}',
  tremble:'@keyframes tremble{0%,100%{transform:translate(0,0)}25%{transform:translate(-2px,1px)}50%{transform:translate(2px,-1px)}75%{transform:translate(-1px,-1px)}}',
  dance:'@keyframes dance{0%,100%{transform:rotate(-10deg) translateX(-5px)}25%,75%{transform:translateY(-10px)}50%{transform:rotate(10deg) translateX(5px)}}',
  nod:'@keyframes nod{0%,60%,100%{transform:rotate(0)}15%,45%{transform:rotate(7deg)}30%{transform:rotate(0)}}',
  twinkle:'@keyframes twinkle{0%,100%{opacity:.35;transform:scale(.7)}50%{opacity:1;transform:scale(1.1)}}',
  rise:'@keyframes rise{0%{transform:translateY(10px);opacity:0}25%{opacity:1}100%{transform:translateY(-26px);opacity:0}}',
  fall:'@keyframes fall{0%{transform:translateY(-6px);opacity:0}20%{opacity:1}100%{transform:translateY(26px);opacity:0}}',
  drift:'@keyframes drift{0%,100%{transform:translateX(-6px)}50%{transform:translateX(6px)}}',
  brkL:'@keyframes brkL{0%,30%,100%{transform:translate(0,0) rotate(0)}55%,85%{transform:translate(-6px,5px) rotate(-18deg)}}',
  brkR:'@keyframes brkR{0%,30%,100%{transform:translate(0,0) rotate(0)}55%,85%{transform:translate(6px,5px) rotate(18deg)}}',
  blink:'@keyframes blink{0%,88%,100%{transform:scaleY(1)}93%{transform:scaleY(.1)}}',
  spin:'@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}',
};
const DUR = { hop:1.2, beat:1.2, shake:.8, droop:2.4, sway:2.4, sink:2.4, melt:2.4, wobble:1.2, pop:1.2, tremble:.3, dance:1.2, nod:1.2 };
export const L = 2.4; // loop length for filming
export function css(root, anim){
  const d = DUR[anim] ?? 1.2;
  const b = `.${root} .b{animation:${anim} ${d}s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 100%}`;
  const e = `.${root} .e{animation:blink 2.4s infinite;transform-box:fill-box;transform-origin:50% 50%}`;
  const x = `.${root} .x{animation:twinkle 1.2s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 50%}.${root} .xr{animation:rise 1.2s ease-out infinite}.${root} .xf{animation:fall 1.2s ease-in infinite}.${root} .xd{animation:drift 2.4s ease-in-out infinite}.${root} .xl{animation:brkL 2.4s infinite;transform-box:fill-box;transform-origin:100% 100%}.${root} .xrr{animation:brkR 2.4s infinite;transform-box:fill-box;transform-origin:0% 100%}.${root} .sp{animation:spin 2.4s linear infinite;transform-box:fill-box;transform-origin:50% 50%}`;
  return b+e+x;
}
export const dieCut = (id) => `<defs><filter id="${id}" x="-10%" y="-10%" width="120%" height="120%"><feMorphology in="SourceAlpha" operator="dilate" radius="4" result="g"/><feGaussianBlur in="g" stdDeviation="1.4" result="s"/><feComponentTransfer in="s" result="c"><feFuncA type="linear" slope="6" intercept="-1"/></feComponentTransfer><feFlood flood-color="#fff"/><feComposite in2="c" operator="in" result="p"/><feGaussianBlur in="c" stdDeviation="2.4" result="h"/><feOffset in="h" dy="2.4" result="d"/><feFlood flood-color="${INK}" flood-opacity=".25"/><feComposite in2="d" operator="in" result="sh"/><feMerge><feMergeNode in="sh"/><feMergeNode in="p"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
export const svg = (id, scene, anim, size=200) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 220 220" width="${size}" height="${size}" class="s-${id}">${dieCut('c-'+id)}<g filter="url(#c-${id})">${scene}</g><style>${css('s-'+id, anim)}</style></svg>`;
export { esc };
