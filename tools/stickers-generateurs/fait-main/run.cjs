const fs = require('fs');
function load(file) {
  const html = fs.readFileSync(file, 'utf8');
  const m = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/);
  const code = m[1];
  class DCLogic { constructor(p) { this.props = p || {}; this.state = {}; } setState(s) { this.state = Object.assign({}, this.state, typeof s === 'function' ? s(this.state) : s); } }
  const fn = new Function('DCLogic', code + '\n; return Component;');
  return fn(DCLogic);
}
module.exports = load;
