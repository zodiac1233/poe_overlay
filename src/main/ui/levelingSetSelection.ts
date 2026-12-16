// This script runs inside the three generated build windows. Keep the regexes
// raw so JavaScript receives the same expressions as the TypeScript source.
export const levelingSetSelection = String.raw`
    function matchingSetIndex(sets, act, level) {
      let actIndex = -1;
      let levelIndex = -1;
      let milestoneIndex = -1;
      let milestone = 0;
      for (let i = 0; i < sets.length; i++) {
        const title = String(sets[i]?.title || '').trim();
        const actLabel = /\bacts?\s*([0-9]+)(?:\s*[-\u2013\u2014]\s*(?:acts?\s*)?([0-9]+))?\b/i.exec(title);
        const range = /\b(?:levels?|lvls?|lv)\.?\s*([0-9]+)(?:\s*[-\u2013\u2014]\s*([0-9]+))?\b/i.exec(title)
          || (!actLabel && /^([0-9]+)(?:\s*[-\u2013\u2014]\s*([0-9]+))?(?:\s|$|\+)/.exec(title));
        if (actLabel) {
          const first = Number(actLabel[1]);
          if (act < first || act > Number(actLabel[2] || first)) continue;
          if (!range) {
            if (actIndex < 0) actIndex = i;
            continue;
          }
        }
        // "Act 10" is never a match for a level 10 character in Act 1.
        if (!range) continue;
        const from = Number(range[1]);
        if (level < from) continue;
        if (range[2]) {
          if (level > Number(range[2])) continue;
          if (actLabel) return i;
          if (levelIndex < 0) levelIndex = i;
        } else if (from > milestone) {
          // Standalone levels mark the start of a new setup, until the next one.
          milestone = from;
          milestoneIndex = i;
        }
      }
      return actIndex >= 0 ? actIndex : levelIndex >= 0 ? levelIndex : milestoneIndex;
    }
`;
