// Offline maintainer tool. The app never downloads or executes trade metadata.
// node build/priceCatalog.cjs /path/to/poe1/stats.ndjson /path/to/poe2/stats.ndjson
const { readFileSync, writeFileSync } = require('node:fs');
const { join, dirname } = require('node:path');
const { createHash } = require('node:crypto');
const { brotliCompressSync, constants } = require('node:zlib');

const root = join(__dirname, '..');
const editions = [
  ['poe1', '4d8059c6320e1046a0038bfc01a4ca5ea7699fa9e5009666db2f6c7766c7be41',
    '3ebc8c324e2a0e974d8338d6ca93325d9e293e0cee7d8377bc29250133da7b11', 'poe1/PoE1Modules/items/bases'],
  ['poe2', '408340c457121deaed0e5fdc15e875afc4972afc54c01aa5da549b55edbb26a5',
    '1b90b120ed112c2267b32cba3f0df33d9b030cc1964411cbb34596820b92f759', 'poe2/Rise of the Abyssal']
];
function checked(file, sha) {
  const input = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const hash = text => createHash('sha256').update(text).digest('hex');
  if (![hash(input), hash(input.replace(/\n/g, '\r\n'))].includes(sha)) throw Error('Unexpected source for ' + file);
  return input;
}
for (const [index, [edition, sha, itemSha, baseDir]] of editions.entries()) {
  const file = process.argv[2 + index];
  if (!file) throw Error('Supply the two stats.ndjson files with their adjacent items.ndjson listed in resources/price/NOTICE.txt');
  const input = checked(file, sha);
  const rows = [];
  for (const line of input.trim().split('\n')) {
    const group = JSON.parse(line);
    for (const [i, stat] of (group.stats || [group]).entries()) {
      const scope = group.resolve?.test?.[i] ??
        (stat.id?.startsWith('local_minimum_added_') ? 'WEAPON' : null);
      if (scope != null && typeof scope !== 'string') continue;
      const ids = {};
      for (const [type, keys] of Object.entries(stat.trade?.ids || {})) {
        // Some IDs already include a passive or skill option. Keep the full
        // trusted ID, including the numeric option, for those trade filters.
        if (keys.length === 1 && /^[a-z]+\.[a-z_0-9]+(?:\|-?\d+){0,2}$/i.test(keys[0]) && type !== 'pseudo') ids[type] = keys[0];
      }
      if (!Object.keys(ids).length) continue;
      const matchers = stat.matchers.flatMap(m => {
        if (!m.string) return [];
        return [[m.string, m.negate ? -1 : 1, m.value ?? null]];
      });
      if (matchers.length) rows.push([ids, stat.better, !!stat.trade.inverted, !!stat.trade.option,
        scope ?? null, stat.id?.startsWith('local_') || false, matchers]);
    }
  }
  const { bases } = JSON.parse(readFileSync(join(root, 'data', baseDir, 'Bases.json')));
  const names = Object.fromEntries(Object.entries(bases).map(([key, items]) => [key, items.map(it => it.name)]));
  // Additional magic bases, such as Heist equipment and Relics, aren't in
  // the crafting panel. Only retain their class and English base name.
  const classes = {
    'Sanctum Relic': 'Relics', 'Heist Brooch': 'Heist_Brooches', 'Heist Gear': 'Heist_Gear',
    'Heist Blueprint': 'Blueprints', 'Heist Contract': 'Contracts', 'Cluster Jewel': 'Jewels',
    ExpeditionLogbook: 'Expedition_Logbooks', TowerAugment: 'Tablet', Staff: 'Staves',
    Warstaff: edition === 'poe1' ? 'Warstaves' : 'Quarterstaves', Focus: 'Foci',
    TrapTool: 'Traps', Map: edition === 'poe1' ? 'Maps' : 'Waystones'
  };
  for (const line of checked(join(dirname(file), 'items.ndjson'), itemSha).trim().split('\n')) {
    const { name, namespace, craftable } = JSON.parse(line);
    const type = craftable?.category;
    if (!name || !type || namespace !== 'ITEM') continue;
    const key = classes[type] || type.replace('-Handed', ' Hand').replace(/ /g, '_').replace(/s?$/, 's');
    const list = names[key] ??= [];
    if (!list.includes(name)) list.push(name);
  }
  // Retain the regular effects only. Bonded modifiers require a separate
  // character condition and do not change the item's displayed properties.
  let augments;
  if (edition === 'poe2') {
    const data = JSON.parse(readFileSync(join(root, 'data', baseDir, 'Augments.json')));
    augments = data.augments.map(({ name, implicitMods, imageLocal }) => {
      const end = implicitMods.indexOf('Bonded:');
      // Display names and art paths diverge on renamed augments, especially Idols.
      return { name, imageLocal, lines: implicitMods.slice(0, end < 0 ? undefined : end) };
    });
  }
  const bytes = brotliCompressSync(JSON.stringify({ names, rows, augments }), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
  writeFileSync(join(root, 'resources/price', edition + '.json.br'), bytes);
  console.log(edition, rows.length, 'stats,', bytes.length, 'bytes');
}
