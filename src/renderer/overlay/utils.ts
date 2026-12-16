import { currencyId } from '../../shared/historyPrices';

// Multi-stat families in the catalogs sometimes lose the line break between
// effects. Only split adjacent tokens. A space before "Skills" or "#%" is part
// of an ordinary sentence, and a sign belongs with the following number.
export function formatJoinedModText(raw: unknown): string {
  if (!raw) return '';
  return String(raw)
    .replace(/%%RANGE\d+%%|%RANGE\b/g, '')
    .replace(/<hr\b[^>]*mod-same-family[^>]*>|<br\s*\/?>/gi, '\n')
    .replace(/(?<=[a-z])(?=[A-Z][a-z])|(?<=[a-zA-Z%)])(?=[+-]?(?:\(?\d|#))/g, '\n')
    .replace(/([%)])(?=[A-Z])/g, '$1\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .replace(/\s*\n\s*/g, '<br>');
}

// Match each roll once, including decimal ranges, signs and placeholders.
// Keep only the line breaks from the formatter as markup.
export function highlightText(text: string): string {
  return text.replace(/<br>|[<>&]|[+–-]?(?:\([+\d#.–%-]+\)|\d+(?:\.\d+)?|#)%?|[()%]/g, token => {
    if (token === '<br>') return token;
    if (token === '<' || token === '>' || token === '&') return escapeHtml(token);
    return '<span class="mod-value">' + token + '</span>';
  });
}

export function escapeHtml(str: any): string {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Match the same exact currencies for filtering, grouping and valuation.
export const normalizeCurrency = currencyId;

export function sanitizeCraftingHtml(html: any): string {
  if (!html) return '';
  let out = html as string;
  // Remove script/style entirely
  out = out.replace(/<script[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style[^>]*>[\s\S]*?<\/style>/gi,'');
  // Unwrap anchors
  out = out.replace(/<a\b[^>]*>/gi,'').replace(/<\/a>/gi,'');
  // Strip unwanted attributes except class on span.mod-value
  out = out.replace(/<(span)([^>]*)>/gi, (m, _tag, attrs) => {
    if (/class\s*=\s*"mod-value"/i.test(attrs)) return `<span class="mod-value">`;
    return '<span>';
  });
  // Remove any remaining on* handlers
  out = out.replace(/ on\w+="[^"]*"/gi,'');
  return out;
}

export type ChipChrome = {
  border: string;
  background: string;
  color: string;
};

export type ChipStyleOptions = {
  padding?: string;
  borderRadius?: string;
  display?: string;
  gap?: string;
  alignItems?: string;
  textTransform?: string;
  fontWeight?: string;
};

export function applyFilterChipChrome(el: HTMLElement, chrome: ChipChrome, opts: ChipStyleOptions = {}): void {
  const {
    padding = '2px 6px',
    borderRadius = '4px',
    display = 'inline-flex',
    gap = '4px',
    alignItems = 'center',
    textTransform,
    fontWeight,
  } = opts;

  el.style.cursor = 'pointer';
  el.style.userSelect = 'none';
  el.style.padding = padding;
  el.style.borderRadius = borderRadius;
  el.style.border = chrome.border;
  el.style.background = chrome.background;
  el.style.color = chrome.color;
  el.style.display = display;
  el.style.alignItems = alignItems;
  el.style.gap = gap;
  el.style.textTransform = textTransform ?? '';
  el.style.fontWeight = fontWeight ?? '500';
  el.style.transition = 'background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease';
  el.style.outline = 'none';
}
