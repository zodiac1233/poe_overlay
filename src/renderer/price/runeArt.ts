import type { RuneArt } from '../../shared/price';

const glyph = () => (document.getElementById('runeGlyph') as HTMLTemplateElement).content.cloneNode(true);

// Keep duplicate sockets visible as a count. A combined stat with ambiguous
// rolls gets a neutral socket mark, never a guessed tier's artwork.
export function runeIcons(art: (RuneArt | undefined)[], fallback = 'Rune effect, exact augment unknown') {
  const root = document.createElement('span');
  root.className = 'rune-art';
  const groups = new Map<string, { image?: string; count: number }>();
  for (const icon of art.length ? art : [undefined]) {
    const name = icon?.name || fallback;
    const group = groups.get(name);
    if (group) group.count++;
    else groups.set(name, { image: icon?.imageLocal, count: 1 });
  }
  for (const [name, { image, count }] of groups) {
    const mark = document.createElement('span');
    mark.className = 'rune-icon';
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
