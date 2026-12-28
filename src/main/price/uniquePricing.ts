import type { OverlayVersion } from '../../types/overlayVersion.js';

// Only used for known unique names on unidentified copies. For most items,
// include identified listings too. Keep the unopened price separate when
// random effects, seeds, variants or a decisive roll can dominate the value.
// These are editable search defaults, not estimates of current market prices.
export const unidOnlyUniques: Record<OverlayVersion, ReadonlySet<string>> = {
  poe1: new Set([
    "Admiral's Arrogance", "Ashes of the Stars", "Atziri's Splendour", "Aul's Uprising", "Azadi Crest",
    "Baleful Dominion", "Bloodnotch", "Bonemeld", "Bottled Faith", "Bound By Destiny", "Brutal Restraint",
    "Cadigan's Authority", "Cane of Kulemak", "Cinderswallow Urn", "Circle of Ambition", "Circle of Anguish",
    "Circle of Fear", "Circle of Guilt", "Circle of Nostalgia", "Circle of Regret", "Cowards' Wail",
    "Crest of Desire", "Crown of the Inward Eye", "Crystallised Omniscience", "Darkness Enthroned",
    "Death Rush", "Defiance of Destiny", "Destructive Aspiration", "Doedre's Elixir", "Doryani's Delusion",
    "Doryani's Invitation", "Echoforge", "Elegant Hubris", "Energy From Within", "Extinguishing Grasp",
    "Eyes of the Greatwolf", "Femurs of the Saints", "Festering Vengeance", "Fleshrender", "Forbidden Flame",
    "Forbidden Flesh", "Forbidden Shako", "Garb of the Ephemeral", "Glorious Vanity", "Grace of the Goddess",
    "Grand Spectrum", "Grasping Nightshade", "Hand of the Lords", "Haunting Memories", "Heroic Tragedy",
    "Immutable Force", "Impossible Escape", "Impresence", "Indigon", "Jiquani's Potential",
    "Khatal's Weeping", "Leadership's Price", "Legacy of the Rose", "Lethal Pride", "Lord of Steel",
    "Loreweave", "Maata's Teaching", "Mageblood", "March of the Legion", "Mask of the Tribunal",
    "Megalomaniac", "Melding of the Flesh", "Militant Faith", "Mystic Refractor", "Nebulis",
    "Offering to the Serpent", "Paradoxica", "Pearl of Tsoatha", "Perepiteia", "Precursor's Emblem",
    "Progenesis", "Putrid Seed", "Queen's Decree", "Rational Doctrine", "Reckless Defence",
    "Reclaimed Malevolence", "Replica Dragonfang's Flight", "Replica Loreweave", "Replica Paradoxica",
    "Replica Reckless Defence", "Rotmother's Mutiny", "Ryslatha's Coil", "Sap of the Seasons",
    "Screams of the Desiccated", "Seven Teachings", "Skin of the Lords", "Soul Ascension", "Soul Ripper",
    "Spinehail", "Split Personality", "Sublime Vision", "Subsume the Source", "Taryn's Shiver", "Tavukai",
    "That Which Was Taken", "The Adorned", "The Balance of Terror", "The Battle Within", "The Brass Dome",
    "The Celestial Brace", "The Dark Monarch", "The Devouring Diadem", "The Fulcrum", "The Grey Spire",
    "The Grey Wind", "The Light of Meaning", "The Perandus Pact", "The Queen's Hunger", "The Sword of Ages",
    "The Tides of Time", "The Unseen Hue", "The Utmost", "Thread of Hope", "Timeclasp", "Tombfist",
    "Triumvirate Authority", "Twisted Wish", "Twyzel", "Uul-Netol's Vow", "Venarius' Astrolabe",
    "Ventor's Gamble", "Vessel of Vinktar", "Vivinsect", "Voices", "Vorana's March", "Watcher's Eye",
    "Widowhail", "Wraithlord", "Yoke of Suffering", "Zana's Ingenuity",
  ]),
  poe2: new Set([
    "Against the Darkness", "Astramentis", "Atziri's Splendour", "Controlled Metamorphosis",
    "Darkness Enthroned", "Decree of Loyalty", "Fireflower", "Flesh Crucible", "From Nothing",
    "Glimpse of Chaos", "Grip of Kulemak", "Heart of the Well", "Heroic Tragedy", "Immaculate Adherence",
    "Indigon", "Ingenuity", "Loreweave", "Mageblood", "Mahuxotl's Machination", "Megalomaniac",
    "Morior Invictus", "Pale Sovereign's Demand", "Perfidy", "Pragmatism", "Prism of Belief",
    "Rite of Passage", "Rondel of Fragility", "Skin of the Loyal", "Split Personality", "Svalinn",
    "Temporalis", "The Adorned", "The Unborn Lich", "Thunderfist", "Undying Hate", "Ventor's Gamble",
    "Widowhail", "Yoke of Suffering",
  ]),
};
