import type { RuneArt } from '../../shared/price';

const glyph = () => (document.getElementById('runeGlyph') as HTMLTemplateElement).content.cloneNode(true);

// Only the rune selector supplies estimates. Unidentified listing effects
// without a selected rune still use the neutral socket mark.
export function runeIcons(art: ((RuneArt & { estimated?: boolean }) | undefined)[], fallback = 'Rune effect, exact augment unknown') {
  const root = document.createElement('span');
  root.className = 'rune-art';
  const groups = new Map<string, { image?: string; estimated?: boolean; count: number }>();
  for (const icon of art.length ? art : [undefined]) {
    const name = icon ? icon.name + (icon.estimated ? ' (estimated)' : '') : fallback;
    const group = groups.get(name);
    if (group) group.count++;
    else groups.set(name, { image: icon?.imageLocal, estimated: icon?.estimated, count: 1 });
  }
  for (const [name, { image, count, estimated }] of groups) {
    const mark = document.createElement('span');
    mark.className = estimated ? 'rune-icon estimated' : 'rune-icon';
    mark.title = (count > 1 ? count + '× ' : '') + name;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', mark.title);
    if (image && /^augments\/[a-z0-9_-]+\.webp$/.test(image)) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.onerror = () => img.replaceWith(glyph());
      img.src = 'local-image:///' + image;
      mark.append(img);
    } else mark.append(glyph());
    if (count > 1) mark.append('×' + count);
    root.append(mark);
  }
  return root;
}
