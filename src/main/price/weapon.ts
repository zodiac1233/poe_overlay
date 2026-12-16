// Both clipboard and listing properties already include current quality and
// socketed effects. Applying local modifiers again would inflate the totals.
export function weaponDamage(header: string) {
  const aps = Number(header.match(/^Attacks per Second: ([\d.]+)/mi)?.[1]);
  if (!Number.isFinite(aps) || aps <= 0) return;
  let phys = 0, ele = 0, chaos = 0, combined = 0;
  for (const [, kind, ranges] of header.matchAll(/^(Physical|Elemental|Fire|Cold|Lightning|Chaos) Damage: (.*)$/gmi)) {
    for (const [, low, high] of ranges.matchAll(/(\d+)\s*[-–]\s*(\d+)/g)) {
      const dps = (Number(low) + Number(high)) * aps / 2;
      if (/physical/i.test(kind)) phys += dps;
      else if (/chaos/i.test(kind)) chaos += dps;
      else if (/elemental/i.test(kind)) combined += dps;
      else ele += dps;
    }
  }
  ele = combined || ele;
  return { aps, dps: Math.round(phys + ele + chaos), pdps: Math.round(phys), edps: Math.round(ele) };
}
