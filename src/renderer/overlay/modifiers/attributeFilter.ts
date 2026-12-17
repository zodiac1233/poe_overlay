/**
 * Attribute filter module for gear modifiers.
 * Handles INT/STR/DEX attribute filtering for armor and shield categories.
 */

export type Attribute = 'str' | 'dex' | 'int';

export interface AttributeFilterState {
  baseCategory: string;
  selectedAttributes: Set<Attribute>;
}

/**
 * Categories that support attribute filtering
 */
const ATTRIBUTE_SUPPORTED_BASES = new Set([
  'Body_Armours',
  'Helmets',
  'Gloves',
  'Boots',
  'Shields'
]);

/**
 * Check if a category supports attribute filtering
 */
export function supportsAttributeFilter(category: string): boolean {
  const base = extractBaseCategory(category);
  return ATTRIBUTE_SUPPORTED_BASES.has(base);
}

/**
 * Extract base category name (without attribute suffix)
 * Examples:
 *   "Body_Armours_str_dex" -> "Body_Armours"
 *   "Gloves_int" -> "Gloves"
 *   "Amulets" -> "Amulets"
 */
export function extractBaseCategory(category: string): string {
  if (!category) return '';
  
  // Check each known base
  for (const base of ATTRIBUTE_SUPPORTED_BASES) {
    if (category === base || category.startsWith(base + '_')) {
      return base;
    }
  }
  
  return category;
}

/**
 * Extract attributes from category name
 * Examples:
 *   "Body_Armours_str_dex" -> ['str', 'dex']
 *   "Gloves_int" -> ['int']
 *   "Helmets" -> []
 */
export function extractAttributes(category: string): Attribute[] {
  const base = extractBaseCategory(category);
  if (base === category) {
    // No attributes in category name
    return [];
  }
  
  const suffix = category.substring(base.length + 1); // +1 for underscore
  const parts = suffix.split('_').filter(p => p === 'str' || p === 'dex' || p === 'int');
  return parts as Attribute[];
}

/**
 * Build category name from base and attributes
 * Follows game convention: str -> dex -> int order
 * Examples:
 *   buildCategoryName("Body_Armours", ['dex', 'str']) -> "Body_Armours_str_dex"
 *   buildCategoryName("Gloves", ['int']) -> "Gloves_int"
 */
export function buildCategoryName(base: string, attributes: Attribute[]): string {
  if (!attributes.length) {
    return base;
  }
  
  // Sort in canonical order: str, dex, int
  const order: Record<Attribute, number> = { str: 1, dex: 2, int: 3 };
  const sorted = [...attributes].sort((a, b) => order[a] - order[b]);
  
  return `${base}_${sorted.join('_')}`;
}

const ATTRIBUTE_LABELS: Record<Attribute, string> = {
  str: 'STR',
  dex: 'DEX',
  int: 'INT'
};

interface AttributeButtonState {
  isActive: boolean;
  targetCategory: string | null;
  isUnavailable: boolean;
  title: string;
}

function buildAvailableCategoryMap(availableCategories?: Iterable<string>): Map<string, string> | null {
  if (availableCategories == null) return null;
  const map = new Map<string, string>();
  for (const cat of availableCategories) {
    if (typeof cat === 'string' && cat) {
      map.set(cat.toLowerCase(), cat);
    }
  }
  return map;
}

function formatComboLabel(category: string): string {
  const base = extractBaseCategory(category).replace(/_/g, ' ');
  const attrs = extractAttributes(category).map(attr => ATTRIBUTE_LABELS[attr]);
  return attrs.length ? `${base} (${attrs.join('/')})` : base;
}

function getAttributeButtonState(
  currentCategory: string,
  attr: Attribute,
  selectedAttrs: Set<Attribute>,
  availableMap: Map<string, string> | null
): AttributeButtonState {
  const isActive = selectedAttrs.has(attr);
  const rawTarget = toggleAttribute(currentCategory, attr);
  const targetCategory = rawTarget && availableMap
    ? availableMap.get(rawTarget.toLowerCase()) ?? null
    : rawTarget;
  const isUnavailable = Boolean(rawTarget && availableMap && !targetCategory);
  const title = isUnavailable && rawTarget
    ? `${ATTRIBUTE_LABELS[attr]} unavailable (no ${formatComboLabel(rawTarget)} modifier pool)`
    : `${ATTRIBUTE_LABELS[attr]} requirement gear`;
  return { isActive, targetCategory, isUnavailable, title };
}

/**
 * Toggle an attribute in the current selection
 * Returns new category name or null if invalid or missing from availableCategories
 */
export function toggleAttribute(
  currentCategory: string,
  attribute: Attribute,
  availableCategories?: Iterable<string>
): string | null {
  const base = extractBaseCategory(currentCategory);
  const current = new Set(extractAttributes(currentCategory));
  
  if (current.has(attribute)) {
    // Remove attribute
    current.delete(attribute);
    // Don't allow removing all attributes - keep at least one
    if (current.size === 0) {
      return null;
    }
  } else {
    // Add attribute
    current.add(attribute);
    // Don't allow more than 3 attributes
    if (current.size > 3) {
      return null;
    }
  }
  
  const candidate = buildCategoryName(base, Array.from(current));
  const availableMap = buildAvailableCategoryMap(availableCategories);
  if (!availableMap) {
    return candidate;
  }
  return availableMap.get(candidate.toLowerCase()) ?? null;
}

/**
 * Get all valid attribute combinations for a base category
 */
export function getValidAttributeCombinations(
  base: string,
  availableCategories?: Iterable<string>
): string[] {
  if (!ATTRIBUTE_SUPPORTED_BASES.has(base)) {
    const availableMap = buildAvailableCategoryMap(availableCategories);
    if (!availableMap) return [base];
    const match = availableMap.get(base.toLowerCase());
    return match ? [match] : [];
  }
  
  const combinations: string[] = [];
  const attrs: Attribute[] = ['str', 'dex', 'int'];
  
  // No attributes (base only)
  combinations.push(base);
  
  // Single attributes
  for (const attr of attrs) {
    combinations.push(buildCategoryName(base, [attr]));
  }
  
  // Double attributes
  combinations.push(buildCategoryName(base, ['str', 'dex']));
  combinations.push(buildCategoryName(base, ['str', 'int']));
  combinations.push(buildCategoryName(base, ['dex', 'int']));
  
  // Triple attributes
  combinations.push(buildCategoryName(base, ['str', 'dex', 'int']));
  
  const availableMap = buildAvailableCategoryMap(availableCategories);
  if (!availableMap) {
    return combinations;
  }
  return combinations
    .map(combo => availableMap.get(combo.toLowerCase()))
    .filter((combo): combo is string => Boolean(combo));
}

/**
 * Create attribute filter UI buttons
 */
export function createAttributeButtons(
  containerId: string,
  currentCategory: string,
  onAttributeToggle: (newCategory: string) => void,
  availableCategories?: Iterable<string>
): void {
  const container = document.getElementById(containerId);
  if (!container) return;
  
  if (!supportsAttributeFilter(currentCategory)) {
    container.style.display = 'none';
    container.innerHTML = '';
    return;
  }
  
  const selectedAttrs = new Set(extractAttributes(currentCategory));
  const availableMap = buildAvailableCategoryMap(availableCategories);
  container.style.display = 'flex';
  
  const attributes: Attribute[] = ['str', 'dex', 'int'];
  
  container.innerHTML = attributes.map(attr => {
    const state = getAttributeButtonState(currentCategory, attr, selectedAttrs, availableMap);
    const classes = ['attr-filter-btn'];
    if (state.isActive) classes.push('active');
    if (state.isUnavailable) classes.push('disabled');
    const disabledAttr = state.isUnavailable ? 'disabled aria-disabled="true"' : 'aria-disabled="false"';
    const disabledStyle = state.isUnavailable ? 'style="opacity: 0.45; cursor: not-allowed;"' : '';
    return `
      <button 
        class="${classes.join(' ')}"
        data-attr="${attr}"
        title="${state.title}"
        type="button"
        ${disabledAttr}
        ${disabledStyle}
      >
        ${ATTRIBUTE_LABELS[attr]}
      </button>
    `;
  }).join('');
  
  // Add click handlers
  container.querySelectorAll('.attr-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if ((btn as HTMLButtonElement).disabled) return;
      const attr = btn.getAttribute('data-attr') as Attribute;
      const newCategory = toggleAttribute(currentCategory, attr, availableCategories);
      if (newCategory) {
        onAttributeToggle(newCategory);
      }
    });
  });
}

/**
 * Update button states based on current category
 */
export function updateAttributeButtons(
  containerId: string,
  currentCategory: string,
  availableCategories?: Iterable<string>
): void {
  const container = document.getElementById(containerId);
  if (!container) return;
  
  if (!supportsAttributeFilter(currentCategory)) {
    container.style.display = 'none';
    return;
  }
  
  container.style.display = 'flex';
  const selectedAttrs = new Set(extractAttributes(currentCategory));
  const availableMap = buildAvailableCategoryMap(availableCategories);
  
  container.querySelectorAll('.attr-filter-btn').forEach(btn => {
    const buttonEl = btn as HTMLButtonElement;
    const attr = buttonEl.getAttribute('data-attr') as Attribute;
    const state = getAttributeButtonState(currentCategory, attr, selectedAttrs, availableMap);
    buttonEl.classList.toggle('active', state.isActive);
    buttonEl.classList.toggle('disabled', state.isUnavailable);
    buttonEl.disabled = state.isUnavailable;
    buttonEl.setAttribute('aria-disabled', state.isUnavailable ? 'true' : 'false');
    buttonEl.title = state.title;
    buttonEl.style.opacity = state.isUnavailable ? '0.45' : '';
    buttonEl.style.cursor = state.isUnavailable ? 'not-allowed' : '';
  });
}
