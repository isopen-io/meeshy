const fs = require('fs');
const load = require('./run.cjs');
function get(scope, path) { path = path.trim(); if (path === 'true') return true; if (path === 'false') return false; return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope); }
function block(tpl, tag, from) {
  const open = tpl.indexOf('<' + tag, from); if (open < 0) return null;
  const openEnd = tpl.indexOf('>', open) + 1; let depth = 1; let i = openEnd;
  while (depth > 0) { const a = tpl.indexOf('<' + tag, i); const b = tpl.indexOf('</' + tag + '>', i); if (b < 0) throw new Error('unclosed ' + tag); if (a >= 0 && a < b) { depth++; i = a + 1; } else { depth--; i = b + 1; } }
  const closeStart = i - 1; return { open, openEnd, closeStart, end: closeStart + tag.length + 3, head: tpl.slice(open, openEnd), body: tpl.slice(openEnd, closeStart) };
}
function render(tpl, scope) {
  for (;;) {
    const f = block(tpl, 'sc-for', 0); const g = block(tpl, 'sc-if', 0);
    const b = f && g ? (f.open < g.open ? f : g) : (f || g); if (!b) break;
    let out = '';
    if (b === f) { const list = get(scope, b.head.match(/list="\{\{([^}]*)\}\}"/)[1]) || []; const as = b.head.match(/as="([^"]+)"/)[1]; list.forEach((it) => { out += render(b.body, Object.assign({}, scope, { [as]: it })); }); }
    else { const v = get(scope, b.head.match(/value="\{\{([^}]*)\}\}"/)[1]); if (v) out = render(b.body, scope); }
    tpl = tpl.slice(0, b.open) + out + tpl.slice(b.end);
  }
  tpl = tpl.replace(/\s(on[A-Z][a-zA-Z]*)="\{\{[^}]*\}\}"/g, '');
  return tpl.replace(/\{\{([^}]*)\}\}/g, (_, p) => { const v = get(scope, p); return v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); });
}
module.exports = function (file, mutate, out, localMap) {
  let html = fs.readFileSync(file, 'utf8');
  const C = load(file); const c = new C({}); if (mutate) mutate(c);
  const vals = c.renderVals();
  const helmet = (html.match(/<helmet>([\s\S]*?)<\/helmet>/) || [0, ''])[1];
  const dc = html.match(/<x-dc[^>]*>([\s\S]*?)<\/x-dc>/)[1].replace(/<helmet>[\s\S]*?<\/helmet>/, '');
  let page = '<!doctype html><meta charset=utf-8>' + helmet + '<body style="margin:0">' + render(dc, vals);
  Object.keys(localMap).forEach((k) => { page = page.split(k).join(localMap[k]); });
  fs.writeFileSync(out, page); return page.length;
};
