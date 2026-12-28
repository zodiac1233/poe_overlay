// PoE 1 transfigured gems. Trade lists each under its normal gem with a
// variant code, so "Arc of Surging" is Arc, variant alt_x. From Awakened PoE
// Trade v3.30.103 (MIT, see resources/price/NOTICE.txt).
const variants: Record<string, Record<string, string>> = {
  alt_x: {
    'Absolution': 'Inspiring', 'Animate Guardian': 'Smiting', 'Animate Weapon': 'Self Reflection', 'Arc': 'Surging',
    'Armageddon Brand': 'Volatility', 'Artillery Ballista': 'Cross Strafe', 'Ball Lightning': 'Orbiting', 'Bane': 'Condemnation',
    'Barrage': 'Volley Fire', 'Bear Trap': 'Skewers', 'Blade Blast': 'Unloading', 'Blade Flurry': 'Incision', 'Blade Trap': 'Greatswords',
    'Blade Vortex': 'the Scythe', 'Bladefall': 'Volleys', 'Bladestorm': 'Uncertainty', 'Blast Rain': 'Trarthus', 'Blight': 'Contagion',
    'Blink Arrow': 'Bombarding Clones', 'Bodyswap': 'Sacrifice', 'Boneshatter': 'Complex Trauma', 'Burning Arrow': 'Vigour',
    'Caustic Arrow': 'Poison', 'Chain Hook': 'Angling', 'Charged Dash': 'Projection', 'Cleave': 'Rage', 'Cold Snap': 'Power',
    'Consecrated Path': 'Endurance', 'Contagion': 'Subsiding', 'Crackling Lance': 'Branching', 'Creeping Frost': 'Floes',
    'Cremation': 'Exhuming', 'Cyclone': 'Tumult', 'Dark Bargain': 'Trarthus', 'Detonate Dead': 'Scavenging', 'Discharge': 'Misery',
    'Divine Blast': 'Radiance', 'Divine Ire': 'Holy Lightning', 'Dominating Blow': 'Inspiring', 'Double Strike': 'Impaling',
    'Dual Strike': 'Ambidexterity', 'Earthquake': 'Amplification', 'Earthshatter': 'Fragility', 'Elemental Hit': 'the Spectrum',
    'Essence Drain': 'Desperation', 'Ethereal Knives': 'Lingering Blades', 'Explosive Concoction': 'Destruction',
    'Explosive Trap': 'Shrapnel', 'Exsanguinate': 'Transmission', 'Eye of Winter': 'Finality', 'Fire Trap': 'Blasting',
    'Fireball': 'Radiation', 'Firestorm': 'Meteors', 'Flame Surge': 'Combusting', 'Flameblast': 'Celerity',
    'Flamethrower Trap': 'Stability', 'Flicker Strike': 'Power', 'Forbidden Rite': 'Soul Sacrifice', 'Frenzy': 'Onslaught',
    'Frost Blades': 'Katabasis', 'Frost Bomb': 'Instability', 'Frost Wall': 'Encroachment', 'Frostblink': 'Wintry Blast',
    'Frozen Legion': 'Rallying', 'Galvanic Arrow': 'Energy', 'Galvanic Field': 'Intensity', 'Glacial Cascade': 'the Fissure',
    'Glacial Hammer': 'Shattering', 'Ground Slam': 'Earthshaking', 'Hexblast': 'Contradiction', 'Holy Flame Totem': 'Ire',
    'Holy Hammers': 'Spirals', 'Holy Sweep': 'Hammerfalls', 'Ice Crash': 'Cadence', 'Ice Nova': 'Frostbolts', 'Ice Shot': 'Penetration',
    'Ice Spear': 'Splitting', 'Ice Trap': 'Hollowness', 'Icicle Mine': 'Fanning', 'Incinerate': 'Expanse', 'Infernal Blow': 'Immolation',
    'Kinetic Blast': 'Clustering', 'Kinetic Bolt': 'Fragmentation', 'Kinetic Fusillade': 'Detonation', 'Kinetic Rain': 'Impact',
    'Lacerate': 'Butchering', 'Lancing Steel': 'Spraying', 'Leap Slam': 'Groundbreaking', 'Lightning Arrow': 'Electrocution',
    'Lightning Conduit': 'the Heavens', 'Lightning Spire Trap': 'Zapping', 'Lightning Strike': 'Arcing',
    'Lightning Tendrils': 'Eccentricity', 'Lightning Trap': 'Sparking', 'Mirror Arrow': 'Bombarding Clones', 'Molten Strike': 'the Zenith',
    'Orb of Storms': 'Squalls', 'Penance Brand': 'Dissipation', 'Perforate': 'Duality', 'Poisonous Concoction': 'Bouncing',
    'Power Siphon': 'the Archmage', 'Puncture': 'Shanking', 'Purifying Flame': 'Revelations', 'Pyroclast Mine': 'Sabotage',
    'Rage Vortex': 'Berserking', 'Rain of Arrows': 'Artillery', 'Raise Spectre': 'Transience', 'Raise Zombie': 'Slamming',
    'Reap': 'Butchery', 'Reave': 'Refraction', 'Righteous Fire': 'Arcane Devotion', 'Scorching Ray': 'Immolation',
    'Scourge Arrow': 'Menace', 'Searing Bond': 'Detonation', 'Seismic Trap': 'Swells', 'Shattering Steel': 'Ammunition',
    'Shield Crush': 'the Chieftain', 'Shock Nova': 'Procession', 'Shockwave Totem': 'Authority', 'Shrapnel Ballista': 'Steel',
    'Siege Ballista': 'Splintering', 'Siphoning Trap': 'Pain', 'Smite': 'Divine Judgement', 'Soulrend': 'Reaping', 'Spark': 'the Nova',
    'Spectral Shield Throw': 'Shattering', 'Spectral Throw': 'Materialising', 'Split Arrow': 'Splitting', 'Splitting Steel': 'Ammunition',
    'Static Strike': 'Gathering Lightning', 'Storm Brand': 'Indecision', 'Storm Burst': 'Repulsion', 'Storm Call': 'Trarthus',
    'Storm Rain': 'the Conduit', 'Stormbind': 'Teleportation', 'Summon Carrion Golem': 'Hordes', 'Summon Chaos Golem': 'Hordes',
    'Summon Flame Golem': 'Hordes', 'Summon Holy Relic': 'Conviction', 'Summon Ice Golem': 'Hordes', 'Summon Lightning Golem': 'Hordes',
    'Summon Raging Spirit': 'Enormity', 'Summon Reaper': 'Revenants', 'Summon Skeletons': 'Archers', 'Summon Stone Golem': 'Hordes',
    'Sunder': 'Earthbreaking', 'Tectonic Slam': 'Cataclysm', 'Tornado Shot': 'Cloudburst', 'Toxic Rain': 'Sporeburst',
    'Viper Strike': 'the Mamba', 'Void Sphere': 'Rending', 'Volatile Dead': 'Confinement', 'Volcanic Fissure': 'Snaking',
    'Vortex': 'Projection', 'Wild Strike': 'Extremes',
  },
  alt_y: {
    'Animate Weapon': 'Ranged Arms', 'Arc': 'Oscillating', 'Armageddon Brand': 'Recall', 'Artillery Ballista': 'Focus Fire',
    'Ball Lightning': 'Static', 'Blade Blast': 'Dagger Detonation', 'Blade Trap': 'Laceration', 'Bladefall': 'Impaling',
    'Blight': 'Atrophy', 'Blink Arrow': 'Prismatic Clones', 'Boneshatter': 'Carnage', 'Chain Hook': 'Trarthus', 'Contagion': 'Transference',
    'Crackling Lance': 'Disintegration', 'Cremation': 'the Volcano', 'Detonate Dead': 'Chain Reaction', 'Divine Ire': 'Disintegration',
    'Double Strike': 'Momentum', 'Earthshatter': 'Prominence', 'Essence Drain': 'Wickedness', 'Ethereal Knives': 'the Massacre',
    'Explosive Trap': 'Magnitude', 'Eye of Winter': 'Transience', 'Firestorm': 'Pelting', 'Flame Dash': 'Return',
    'Flameblast': 'Contraction', 'Frost Bomb': 'Forthcoming', 'Galvanic Arrow': 'Surging', 'Heavy Strike': 'Trarthus', 'Hexblast': 'Havoc',
    'Ice Nova': 'Deep Freeze', 'Icicle Mine': 'Sabotage', 'Incinerate': 'Venting', 'Lacerate': 'Haemorrhage',
    'Lightning Spire Trap': 'Overloading', 'Lightning Tendrils': 'Escalation', 'Mirror Arrow': 'Prismatic Clones',
    'Penance Brand': 'Conduction', 'Perforate': 'Bloodshed', 'Rain of Arrows': 'Saturation', 'Raise Zombie': 'Falling',
    'Siege Ballista': 'Trarthus', 'Soulrend': 'the Spiral', 'Spark': 'Unpredictability', 'Spectral Helix': 'Trarthus',
    'Spectral Shield Throw': 'Trarthus', 'Spectral Throw': 'Trarthus', 'Storm Rain': 'the Fence', 'Summon Carrion Golem': 'Scavenging',
    'Summon Chaos Golem': 'the Maelström', 'Summon Flame Golem': 'the Meteor', 'Summon Ice Golem': 'Shattering',
    'Summon Reaper': 'Eviscerating', 'Summon Skeletons': 'Mages', 'Summon Stone Golem': 'Safeguarding', 'Sunder': 'Trarthus',
    'Tornado': 'Elemental Turbulence', 'Toxic Rain': 'Withering', 'Volatile Dead': 'Seething', 'Wave of Conviction': 'Trarthus',
  },
  alt_z: {
    'Bladefall': 'Trarthus',
  },
};

const types = new Map(Object.entries(variants).flatMap(([discriminator, gems]) =>
  Object.entries(gems).map(([gem, suffix]) => [`${gem} of ${suffix}` as string, { option: gem, discriminator }] as const)));

/** The Trade type for a transfigured gem's full name. */
export const transfiguredGem = (name: string) => types.get(name);
