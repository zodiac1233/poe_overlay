const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const images = new Set(fs.readdirSync(path.join(root, 'bundled-images'), { recursive: true })
  .map(name => name.replaceAll('\\', '/')));

for (const game of ['poe1', 'poe2']) {
  test(game + ' local catalog artwork resolves with exact packaged names', t => {
    const data = path.join(root, 'data', game);
    const missing = new Set();
    const checked = new Set();
    for (const file of fs.readdirSync(data, { recursive: true })) {
      if (!file.endsWith('.json')) continue;
      const raw = fs.readFileSync(path.join(data, file), 'utf8');
      if (!raw.includes('"imageLocal"')) continue;
      JSON.parse(raw, (_, item) => {
        if (!item?.imageLocal) return item;
        // Genesis section anchors have no effect and no rendered passive card.
        if (path.basename(file) === 'GenesisTree.json' && item.mods?.length === 0 && item.slug?.endsWith('StartNode')) return item;
        const name = (game === 'poe1' ? 'poe1/' : '') + item.imageLocal;
        checked.add(name);
        if (!images.has(name)) missing.add(file + ' -> ' + name);
        return item;
      });
    }
    t.diagnostic(checked.size + ' distinct image paths');
    assert.ok(checked.size > 0);
    assert.deepEqual([...missing], []);
  });
}
