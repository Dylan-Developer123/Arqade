/* =========================================================================
 * Mining Simulator — standalone browser game
 * Canvas digging game: 25 stages (50 blocks each, stage 25 infinite),
 * 21-block-wide world, health/lava, upgrades, achievements, backpack.
 * Progress persists on the server (autosave every 60s).
 * All art is drawn programmatically on canvas — no external assets.
 * ========================================================================= */
'use strict';

/* ------------------------------- constants ----------------------------- */
const COLS = 21;                 // world width in blocks
const SPAWN_X = 10;              // middle column (0-based)
const STAGE_ROWS = 50;           // rows per stage (stages 1..24)
const STAGES = 100;
const MP_STAGE = 1001;       // multiplayer world
const LOUNGE_STAGE = 1002;   // admin's lounge
const SAVE_INTERVAL_MS = 60 * 1000;
const LAVA_DPS = 25;
const MAX_HP = 100;

const STAGE_NAMES = [
  'Meadow Mine', 'Pebble Depths', 'Copper Hollow', 'Rustic Burrows',
  'Iron Tunnels', 'Ember Veins', 'Golden Grotto', 'Shadow Shafts',
  'Molten Maze', 'Diamond Deep', 'Echo Caverns', 'Basalt Halls',
  'Amber Abyss', 'Fossil Flats', 'Magma Channels', 'Obsidian Outpost',
  'Quartz Crossing', 'Slate Sanctum', 'Pyrite Pass', 'Onyx Hollow',
  'Ember Deep', 'Fathom Falls', 'Core Corridors', 'Abyssal Plain',
  'The Endless Dark',
];
// Generate names for stages 26-100
{
  const adj = ['Crimson', 'Azure', 'Silent', 'Howling', 'Glimmering', 'Ancient', 'Frozen', 'Burning', 'Whispering', 'Thundering',
    'Misty', 'Radiant', 'Umbral', 'Prismatic', 'Jagged', 'Serene', 'Savage', 'Luminous', 'Hollow', 'Eternal',
    'Forgotten', 'Sunken', 'Rising', 'Falling', 'Twisted'];
  const noun = ['Depths', 'Tunnels', 'Caverns', 'Mines', 'Shafts', 'Grotto', 'Abyss', 'Hollow', 'Pass', 'Corridors',
    'Warrens', 'Vaults', 'Pits', 'Labyrinth', 'Sanctum'];
  for (let i = 26; i <= 100; i++) {
    STAGE_NAMES.push(`${adj[(i * 7) % adj.length]} ${noun[(i * 13) % noun.length]} ${i}`);
  }
}

// Block definitions: hp (hits), coin value, display name, base color.
const BLOCKS = {
  air:     { hp: 0,        value: 0,  name: 'Air' },
  grass:   { hp: 2,        value: 1,  name: 'Dirt' },
  dirt:    { hp: 2,        value: 1,  name: 'Dirt' },
  stone:   { hp: 6,        value: 2,  name: 'Stone' },
  coal:    { hp: 8,        value: 4,  name: 'Coal' },
  copper:  { hp: 10,       value: 6,  name: 'Copper' },
  iron:    { hp: 14,       value: 10, name: 'Iron' },
  gold:    { hp: 20,       value: 20, name: 'Gold' },
  diamond: { hp: 30,       value: 50, name: 'Diamond' },
  lava:    { hp: 12,       value: 15, name: 'Lava' },
  bedrock: { hp: Infinity, value: 0,  name: 'Bedrock' },
};
const ORE_ORDER = ['dirt', 'stone', 'coal', 'copper', 'iron', 'gold', 'diamond', 'lava'];
const ORE_COLORS = {
  dirt: '#8a5a33', stone: '#8d8d94', coal: '#4a4a52', copper: '#b0703a',
  iron: '#9aa4ad', gold: '#e3b93a', diamond: '#5fd0e8', lava: '#ff6a1f',
};

const ACHIEVEMENTS = [
  { id: 'rock-rookie', name: 'Rock rookie', desc: 'Break 10 blocks', coins: 50 },
  { id: 'block-buster', name: 'Block buster', desc: 'Break 100 blocks', coins: 200 },
  { id: 'mining-mogul', name: 'Mining mogul', desc: 'Break 1,000 blocks', coins: 1000 },
  { id: 'deep-paws',   name: 'Deep paws',   desc: 'Reach depth 25', coins: 150 },
  { id: 'deep-diver',  name: 'Deep diver',  desc: 'Reach depth 100', coins: 500 },
  { id: 'stage-explorer', name: 'Stage explorer', desc: 'Reach stage 10', coins: 300 },
  { id: 'big-swing',   name: 'Big swing',   desc: 'Reach 20 tap power', coins: 250 },
  { id: 'maxed-out',   name: 'Maxed out',   desc: 'Max all upgrades', coins: 2000 },
  { id: 'coin-starter', name: 'Coin starter', desc: 'Hold 1,000 coins', coins: 100 },
  { id: 'coin-tycoon', name: 'Coin tycoon', desc: 'Hold 100,000 coins', coins: 1000 },
  { id: 'gem-hunter',  name: 'Gem hunter',  desc: 'Find 10 gems', coins: 500 },
];

/* ------------------------------- API client ---------------------------- */
const api = {
  async req(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  },
  me: () => api.req('GET', '/api/me'),
  signup: (u, p, d, em) => api.req('POST', '/api/signup', { username: u, password: p, displayName: d, email: em }),
  signin: (u, p) => api.req('POST', '/api/signin', { username: u, password: p }),
  signout: () => api.req('POST', '/api/signout'),
  getSave: () => api.req('GET', '/api/save'),
  postSave: (save) => api.req('POST', '/api/save', { save }),
  leaderboard: () => api.req('GET', '/api/leaderboard'),
  updateAccount: (patch) => api.req('PATCH', '/api/account', patch),
  admin: (command, extra) => api.req('POST', '/api/admin', { command, ...(extra || {}) }),
};

/* --------------------------- deterministic RNG ------------------------- */
function hash4(a, b, c, d) {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) +
           Math.imul(c, 2246822519) + Math.imul(d, 3266489917)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/* ------------------------------- game state ---------------------------- */
const S = {
  user: null,
  // persistent save fields:
  coins: 0, gems: 0, blocksMined: 0,
  pickLevel: 1, armorLevel: 1, bagLevel: 1,
  stage: 1, depth: 0, maxDepth: 0,
  px: SPAWN_X + 0.5, py: -0.5,   // player pos in tiles (x=center, y=feet)
  health: MAX_HP, god: false,
  backpack: {},                  // oreType -> count
  achievements: [],
  enchants: {},                  // enchantId -> level (bought with gems)
  seeds: {},                     // stage -> seed
  cleared: new Set(),            // "stage:x:y" of mined blocks
  placed: new Map(),             // "stage:x:y" -> blockType of placed blocks
  selectedBlock: null,           // block type selected in inventory for placing
  // transient:
  vx: 0, vy: 0, onGround: false, facing: 1,
  inMp: false,                   // in multiplayer world?
  inLounge: false,               // in admin lounge?
  dmg: new Map(),                // "stage:x:y" -> hp remaining
  lastHurtAt: 0,
  started: false,
};
const tapPower = () => S.pickLevel * 2;
const bagCapacity = () => 20 + (S.bagLevel - 1) * 15;
const bagCount = () => Object.values(S.backpack).reduce((a, b) => a + b, 0);
const armorReduction = () => Math.min(0.75, (S.armorLevel - 1) * 0.05);

function stateToSave() {
  return {
    version: 1,
    coins: S.coins, gems: S.gems, blocksMined: S.blocksMined,
    pickLevel: S.pickLevel, armorLevel: S.armorLevel, bagLevel: S.bagLevel,
    stage: S.stage, depth: S.depth, maxDepth: S.maxDepth,
    px: S.px, py: S.py, health: S.health, god: !!S.god,
    backpack: S.backpack, achievements: S.achievements, enchants: S.enchants,
    seeds: S.seeds, cleared: [...S.cleared].slice(-20000),
    placed: [...S.placed.entries()].slice(-5000),
  };
}
function loadSave(save) {
  S.coins = save.coins | 0; S.gems = save.gems | 0; S.blocksMined = save.blocksMined | 0;
  S.pickLevel = save.pickLevel || 1; S.armorLevel = save.armorLevel || 1; S.bagLevel = save.bagLevel || 1;
  S.stage = save.stage || 1; S.depth = save.depth | 0; S.maxDepth = save.maxDepth | 0;
  S.px = (typeof save.px === 'number') ? save.px : SPAWN_X + 0.5;
  S.py = (typeof save.py === 'number') ? save.py : -0.5;
  S.enchants = (save.enchants && typeof save.enchants === 'object' && !Array.isArray(save.enchants)) ? save.enchants : {};
  S.health = (typeof save.health === 'number') ? Math.min(maxHp(), save.health) : maxHp();
  S.god = !!save.god;
  S.backpack = save.backpack || {};
  S.achievements = Array.isArray(save.achievements) ? save.achievements : [];
  S.seeds = save.seeds || {};
  S.cleared = new Set(Array.isArray(save.cleared) ? save.cleared : []);
  S.placed = new Map(Array.isArray(save.placed) ? save.placed : []);
  S.dmg.clear();
}

/* ------------------------------ world gen ------------------------------ */
function stageSeed(stage) {
  if (!S.seeds[stage]) S.seeds[stage] = (Math.random() * 1e9) | 0;
  return S.seeds[stage];
}
// Rarity multiplier: ores get progressively rarer in deeper stages.
function rarityMult(stage) { return Math.pow(0.985, stage - 1); }

function genBlock(stage, x, y) {
  if (y < 0) return 'air';
  const seed = stageSeed(stage);
  if ((stage === 1 || stage === MP_STAGE) && y === 0) return 'grass';
  if (stage > 1 && stage !== MP_STAGE && y === 0) return (x >= 9 && x <= 11) ? 'air' : 'stone'; // entry shaft
  const r = (salt) => hash4(seed, stage * 100003 + y, x * 31 + 7, salt);
  const m = rarityMult(stage);
  if (y >= 30 && r(1) < 0.020 * m) return 'diamond';
  if (y >= 22 && r(2) < 0.035 * m) return 'gold';
  if (y >= 14 && r(3) < 0.060 * m) return 'iron';
  if (y >= 8  && r(4) < 0.070 * m) return 'copper';
  if (y >= 3  && r(5) < 0.080 * m) return 'coal';
  if (y >= 18 && r(6) < 0.030) return 'lava';
  return y < 6 ? 'dirt' : 'stone';
}

function blockAt(stage, x, y) {
  if (x <= 0 || x >= COLS - 1) return 'bedrock';       // world borders
  if (stage === 1 && x === SPAWN_X && y === 0) return 'bedrock'; // spawn block
  if (y < 0) return 'air';
  // Admin Lounge: flat wooden floor, no mining
  if (stage === LOUNGE_STAGE) return y === 0 ? 'wood' : 'air';
  const key = stage + ':' + x + ':' + y;
  // Placed blocks
  if (S.placed.has(key)) return S.placed.get(key);
  // Multiplayer and lounge worlds use shared cleared set
  if (stage === MP_STAGE || stage === LOUNGE_STAGE) return MP.cleared.has(key) ? 'air' : genBlock(stage, x, y);
  if (S.cleared.has(key)) return 'air';
  return genBlock(stage, x, y);
}
const isSolid = (t) => t !== 'air';
const isMineable = (t) => t !== 'air' && t !== 'bedrock' && t !== 'wood';

/* ------------------------------ physics -------------------------------- */
const P = { w: 0.7, h: 0.95, speed: 6.5, jumpV: 14, grav: 48 };

function solidTile(tx, ty) {
  return isSolid(blockAt(S.stage, tx, ty));
}

function movePlayer(dt) {
  // horizontal input
  const left = input.left, right = input.right;
  const target = (right ? effSpeed() : 0) - (left ? effSpeed() : 0);
  S.vx += (target - S.vx) * Math.min(1, dt * 14);
  if (target !== 0) S.facing = target > 0 ? 1 : -1;

  // X axis
  S.px += S.vx * dt;
  {
    const edge = S.px + (S.vx >= 0 ? P.w / 2 : -P.w / 2);
    const tx = Math.floor(edge);
    for (const oy of [0.08, P.h - 0.08]) {
      const ty = Math.floor(S.py - oy);
      if (solidTile(tx, ty)) {
        S.px = S.vx >= 0 ? tx - P.w / 2 - 0.001 : tx + 1 + P.w / 2 + 0.001;
        S.vx = 0;
        break;
      }
    }
  }
  // Y axis
  S.vy += P.grav * dt;
  if (S.vy > 34) S.vy = 34;
  S.py += S.vy * dt;
  S.onGround = false;
  if (S.vy >= 0) {
    const ty = Math.floor(S.py);
    for (const ox of [-P.w / 2 + 0.08, P.w / 2 - 0.08]) {
      if (solidTile(Math.floor(S.px + ox), ty)) {
        S.py = ty - 0.001; S.vy = 0; S.onGround = true;
        break;
      }
    }
  } else {
    const ty = Math.floor(S.py - P.h);
    for (const ox of [-P.w / 2 + 0.08, P.w / 2 - 0.08]) {
      if (solidTile(Math.floor(S.px + ox), ty)) {
        S.py = ty + 1 + P.h + 0.001; S.vy = 0;
        break;
      }
    }
  }
  // jump
  if (input.jumpQueued && S.onGround) {
    S.vy = -effJumpV(); S.onGround = false;
  }
  input.jumpQueued = false;

  // stage transitions
  const ty = Math.floor(S.py);
  const rows = S.stage >= STAGES ? Infinity : STAGE_ROWS;
  if (ty >= rows && S.stage < STAGES) {
    S.stage++; S.py = -1.5; S.vy = 0;
    unlockAch('stage-explorer');
    toast(`Stage ${S.stage} / 100 · ${STAGE_NAMES[S.stage - 1]}`);
    refreshStageHeader();
  } else if (S.py < -4 && S.stage > 1) {
    S.stage--; S.py = STAGE_ROWS - 1.5; S.vy = 0;
    toast(`Stage ${S.stage} / 100 · ${STAGE_NAMES[S.stage - 1]}`);
    refreshStageHeader();
  }
  // clamp inside borders
  S.px = Math.max(1 + P.w / 2 + 0.01, Math.min(COLS - 2 - P.w / 2 - 0.01, S.px));

  // depth tracking + achievement
  const depth = (S.stage - 1) * STAGE_ROWS + Math.max(0, ty);
  S.depth = depth;
  if (depth > S.maxDepth) {
    S.maxDepth = depth;
    unlockAch('deep-paws');
    unlockAch('deep-diver');
  }

  // lava damage (25 dps, reduced by armor)
  const touchingLava = tilesOverlap('lava');
  if (touchingLava) {
    hurt(LAVA_DPS * (1 - armorReduction()) * lavaMult() * dt);
  } else if (performance.now() - S.lastHurtAt > 4000 && S.health < maxHp()) {
    S.health = Math.min(maxHp(), S.health + 3 * dt); // regen out of danger
  }
}

function tilesOverlap(type) {
  const x0 = Math.floor(S.px - P.w / 2), x1 = Math.floor(S.px + P.w / 2);
  const y0 = Math.floor(S.py - P.h), y1 = Math.floor(S.py);
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      if (blockAt(S.stage, x, y) === type) return true;
  return false;
}

function hurt(amount) {
  if (S.god) return; // god mode: no damage
  S.health -= amount;
  S.lastHurtAt = performance.now();
  if (S.health <= 0) {
    S.health = maxHp();
    goToSpawn(false);
    toast('You melted! Respawned at spawn.');
  }
}

/* ------------------------------- mining -------------------------------- */
function mineTarget() {
  // mouse/touch pointer target first
  if (pointer.active) {
    const t = screenToTile(pointer.x, pointer.y);
    const dx = (t.x + 0.5) - S.px, dy = (t.y + 0.5) - (S.py - P.h / 2);
    if (Math.hypot(dx, dy) <= 3.5) {
      const b = blockAt(S.stage, t.x, t.y);
      if (isMineable(b)) return { x: t.x, y: t.y, type: b };
    }
  }
  // otherwise: block under feet first (dig down), then adjacent in facing direction
  const px = Math.floor(S.px);
  const fx = px + S.facing;
  const fy = Math.floor(S.py);
  const cands = [
    [px, fy + 1],
    [fx, fy], [fx, fy - 1],
    [fx, fy + 1],
  ];
  for (const [x, y] of cands) {
    const b = blockAt(S.stage, x, y);
    if (isMineable(b)) return { x, y, type: b };
  }
  return null;
}

let mineCooldown = 0;
function updateMining(dt) {
  mineCooldown -= dt;
  if (!input.mineHeld || mineCooldown > 0) return;
  const t = mineTarget();
  if (!t) return;
  mineCooldown = 0.22;
  const key = S.stage + ':' + t.x + ':' + t.y;
  const def = BLOCKS[t.type];
  const remain = S.dmg.has(key) ? S.dmg.get(key) : def.hp;
  const left = remain - tapPower();
  if (left <= 0) {
    S.dmg.delete(key);
    if (S.inMp || S.inLounge) {
      MP.cleared.add(key);
    } else if (S.placed.has(key)) {
      S.placed.delete(key); // mined a placed block — just remove it
    } else {
      S.cleared.add(key);
    }
    // Tell other players about the break (multiplayer/lounge only)
    if (MP.ws && MP.ws.readyState === 1 && (S.inMp || S.inLounge)) {
      MP.ws.send(JSON.stringify({ t: 'break', stage: S.stage, x: t.x, y: t.y }));
    }
    S.blocksMined++;
    if (bagCount() < bagCapacity()) {
      S.backpack[t.type] = (S.backpack[t.type] || 0) + 1;
      if (t.type === 'diamond') { S.gems++; unlockAch('gem-hunter'); }
    } else {
      toast('Backpack full! Tap "Sell backpack" to sell anywhere.');
    }
    unlockAch('rock-rookie');
    unlockAch('block-buster');
    unlockAch('mining-mogul');
    refreshUI();
  } else {
    S.dmg.set(key, left);
  }
  S.swingAt = performance.now();
}

/* ----------------------------- progression ---------------------------- */
function upgradeCost(kind) {
  const lvl = kind === 'pick' ? S.pickLevel : kind === 'armor' ? S.armorLevel : S.bagLevel;
  const base = kind === 'pick' ? 35 : kind === 'armor' ? 30 : 25;
  return Math.round(base * Math.pow(lvl, 1.5));
}
function buyUpgrade(kind) {
  if ((kind === 'pick' && S.pickLevel >= 50) ||
      (kind === 'armor' && S.armorLevel >= 50) ||
      (kind === 'bag' && S.bagLevel >= 50)) { toast('Max level!'); return; }
  const cost = upgradeCost(kind);
  if (S.coins < cost) { toast('Not enough coins!'); return; }
  S.coins -= cost;
  if (kind === 'pick') { S.pickLevel++; unlockAch('big-swing'); }
  if (kind === 'armor') S.armorLevel++;
  if (kind === 'bag') S.bagLevel++;
  unlockAch('maxed-out');
  toast('Upgrade purchased!');
  refreshUI();
}

/* ------------------------------ enchants ------------------------------- */
// Player enchantments, bought with 💎 gems (earned from diamond blocks).
const ENCHANTS = [
  { id: 'swift',  name: 'Swift Paws',  icon: '🐾', max: 5, desc: '+8% move speed / level' },
  { id: 'bouncy', name: 'Bouncy Paws',  icon: '🦘', max: 5, desc: '+10% jump power / level' },
  { id: 'lucky',  name: 'Lucky Paws',   icon: '🍀', max: 5, desc: '+10% coins from selling / level' },
  { id: 'hardy',  name: 'Hardy Heart',  icon: '❤️', max: 4, desc: '+25 max health / level' },
  { id: 'lava',   name: 'Lava Paws',    icon: '🛡️', max: 5, desc: '−10% lava damage / level' },
];
const enchDef = (id) => ENCHANTS.find((e) => e.id === id);
const enchLvl = (id) => {
  const e = enchDef(id); if (!e) return 0;
  const v = S.enchants[id] | 0;
  return Math.max(0, Math.min(e.max, v));
};
const enchCost = (id) => 2 * (enchLvl(id) + 1); // gems for the next level
function buyEnchant(id) {
  const e = enchDef(id); if (!e) return;
  const lvl = enchLvl(id);
  if (lvl >= e.max) { toast('Max level!'); return; }
  const cost = enchCost(id);
  if (S.gems < cost) { toast('Not enough gems! Mine diamonds 💎'); return; }
  S.gems -= cost;
  S.enchants[id] = lvl + 1;
  if (id === 'hardy') S.health = Math.min(maxHp(), S.health + 25); // heal the new hearts
  toast(`✨ ${e.icon} ${e.name} Lv ${lvl + 1}!`);
  refreshUI(); saveNow(true);
}
// effect helpers
const maxHp = () => MAX_HP + 25 * enchLvl('hardy');
const effSpeed = () => P.speed * (1 + 0.08 * enchLvl('swift'));
const effJumpV = () => P.jumpV * (1 + 0.10 * enchLvl('bouncy'));
const sellMult = () => (1 + 0.10 * enchLvl('lucky')) * (window.ARQ_PASS2X ? 2 : 1); // 2X Coins gamepass doubles sell income
const lavaMult = () => 1 - 0.10 * enchLvl('lava');
function sellBackpack() {
  let total = 0;
  for (const [type, n] of Object.entries(S.backpack)) total += (BLOCKS[type]?.value || 0) * n;
  if (total === 0) { toast('Backpack is empty.'); return; }
  total = Math.round(total * sellMult());
  S.coins += total;
  S.backpack = {};
  unlockAch('coin-starter');
  unlockAch('coin-tycoon');
  toast(`Sold for ${total} coins!`);
  refreshUI();
}
function goToSpawn(sell = true) {
  if (sell) {
    let total = 0;
    for (const [type, n] of Object.entries(S.backpack)) total += (BLOCKS[type]?.value || 0) * n;
    total = Math.round(total * sellMult());
    if (total > 0) { S.coins += total; toast(`Teleported to spawn — sold backpack for ${total} coins!`); }
    else toast('Teleported to spawn.');
    S.backpack = {};
    unlockAch('coin-starter');
    unlockAch('coin-tycoon');
  }
  // Adapt spawn to current world
  if (S.inMp) {
    S.stage = MP_STAGE;
  } else if (S.inLounge) {
    S.stage = LOUNGE_STAGE;
  } else {
    S.stage = 1;
  }
  S.px = SPAWN_X + 0.5; S.py = -0.5;
  S.vx = 0; S.vy = 0; S.health = maxHp();
  refreshStageHeader(); refreshUI();
}
function unlockAch(id) {
  if (id === 'rock-rookie' && S.blocksMined < 10) return;
  if (id === 'block-buster' && S.blocksMined < 100) return;
  if (id === 'mining-mogul' && S.blocksMined < 1000) return;
  if (id === 'deep-paws' && S.maxDepth < 25) return;
  if (id === 'deep-diver' && S.maxDepth < 100) return;
  if (id === 'stage-explorer' && S.stage < 10) return;
  if (id === 'big-swing' && tapPower() < 20) return;
  if (id === 'maxed-out' && (S.pickLevel < 50 || S.armorLevel < 50 || S.bagLevel < 50)) return;
  if (id === 'coin-starter' && S.coins < 1000) return;
  if (id === 'coin-tycoon' && S.coins < 100000) return;
  if (id === 'gem-hunter' && S.gems < 10) return;
  if (S.achievements.includes(id)) return;
  S.achievements.push(id);
  const a = ACHIEVEMENTS.find((x) => x.id === id);
  if (a && a.coins) {
    S.coins += a.coins;
    toast(`🏆 ${a.name}! +${a.coins} 🪙`);
  } else {
    toast(`🏆 Achievement: ${a.name}!`);
  }
  refreshUI();
}

/* ------------------------------ rendering ------------------------------ */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let TILE = 40, camY = 0, dpr = 1;

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  // Set canvas size directly via JS (authoritative; bypasses any CSS/cache issues).
  // Width: game column width, clamped to the viewport so it can never overflow.
  const colW = document.getElementById('game-col').clientWidth || window.innerWidth;
  const w = Math.max(100, Math.min(colW, window.innerWidth - 16));
  // Height: fill the window while leaving room for topbar + controls.
  const h = Math.max(280, Math.min(window.innerHeight * 0.72, window.innerHeight - 340));
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  // HiDPI: scale drawing so CSS-pixel coordinates map to the backing store.
  // (Setting width/height resets the transform, so this must come after.)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // zoom: entire 21-block width (borders) always visible; clamp tile size so
  // blocks stay tappable on tiny screens and sane on huge ones
  TILE = Math.max(14, Math.min(72, w / COLS));
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
// Recompute whenever the canvas layout size changes for any reason
// (flex layout settling, panels toggling, split-view, etc.) so the
// 21-block world always fills the full canvas width.
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => resize()).observe(canvas);
}

function screenToTile(sx, sy) {
  const r = canvas.getBoundingClientRect();
  const cx = sx - r.left, cy = sy - r.top;
  return { x: Math.floor(cx / TILE), y: Math.floor(cy / TILE + camY) };
}

function blockColor(type, x, y, t) {
  switch (type) {
    case 'grass': return '#7c5230';
    case 'dirt': return '#8a5a33';
    case 'stone': return '#8d8d94';
    case 'coal': return '#55555e';
    case 'copper': return '#b0703a';
    case 'iron': return '#9aa4ad';
    case 'gold': return '#dfae2e';
    case 'diamond': return '#54c8e8';
    case 'lava': {
      const f = 0.5 + 0.5 * Math.sin(t / 180 + x * 1.7 + y * 2.3);
      return f > 0.5 ? '#ff6a1f' : '#ff3d00';
    }
    case 'bedrock': return '#2b2b31';
    default: return '#000';
  }
}

function drawBlock(bx, by, type, t) {
  const px = bx * TILE, py = (by - camY) * TILE;
  if (py + TILE < -TILE || py > canvas.height / dpr + TILE) return;
  ctx.fillStyle = blockColor(type, bx, by, t);
  ctx.fillRect(px, py, TILE, TILE);
  // deterministic speckles
  const n = type === 'bedrock' ? 3 : 4;
  for (let i = 0; i < n; i++) {
    const r = hash4(bx * 7 + 1, by * 13 + 2, i * 5 + 3, S.seeds[S.stage] || 1);
    const sx = px + r * (TILE - 5) + 2, sy = py + hash4(i, bx, by, 9) * (TILE - 5) + 2;
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    const s = Math.max(2, TILE * 0.09);
    ctx.fillRect(sx, sy, s, s);
  }
  if (type === 'grass') { // grassy top strip
    ctx.fillStyle = '#6fbf5a';
    ctx.fillRect(px, py, TILE, Math.max(3, TILE * 0.18));
  }
  if (type === 'diamond') { // sparkle
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    const sx = px + TILE * 0.3, sy = py + TILE * 0.3, s = Math.max(2, TILE * 0.08);
    ctx.fillRect(sx, sy, s, s * 2.4);
    ctx.fillRect(sx - s * 0.7, sy + s * 0.7, s * 2.4, s);
  }
  if (type === 'lava') {
    ctx.fillStyle = 'rgba(255,220,120,0.5)';
    const w = TILE * (0.3 + 0.2 * Math.sin(t / 240 + bx + by));
    ctx.fillRect(px + TILE * 0.2, py + TILE * 0.35, w, TILE * 0.3);
  }
  if (type === 'bedrock') { // rivets
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(px + TILE * 0.3, py + TILE * 0.3, TILE * 0.12, TILE * 0.12);
    ctx.fillRect(px + TILE * 0.6, py + TILE * 0.6, TILE * 0.12, TILE * 0.12);
  }
  // HIGH graphics: realistic details + waving grass
  if (GFX === 'high') {
    if (type === 'grass') {
      // Waving grass blades on top
      ctx.strokeStyle = '#4a9e3f';
      ctx.lineWidth = Math.max(1.5, TILE * 0.04);
      for (let i = 0; i < 5; i++) {
        const gx = px + TILE * (0.1 + i * 0.2);
        const sway = Math.sin(t / 300 + bx * 2 + i) * TILE * 0.08;
        const gh = TILE * (0.25 + hash4(i, bx, by, 7) * 0.2);
        ctx.beginPath();
        ctx.moveTo(gx, py + 2);
        ctx.quadraticCurveTo(gx + sway * 0.5, py + 2 - gh * 0.6, gx + sway, py + 2 - gh);
        ctx.stroke();
      }
    }
    if (type === 'stone') {
      // Cracks
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = Math.max(1, TILE * 0.03);
      const r1 = hash4(bx, by, 1, 5);
      ctx.beginPath();
      ctx.moveTo(px + TILE * 0.2, py + TILE * (0.3 + r1 * 0.2));
      ctx.lineTo(px + TILE * 0.6, py + TILE * (0.5 + r1 * 0.2));
      ctx.lineTo(px + TILE * 0.8, py + TILE * (0.7 + r1 * 0.1));
      ctx.stroke();
    }
    if (type === 'dirt') {
      // Pebbles
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      for (let i = 0; i < 3; i++) {
        const prx = px + hash4(i, bx, by, 11) * TILE * 0.8 + TILE * 0.1;
        const pry = py + hash4(bx, i, by, 13) * TILE * 0.8 + TILE * 0.1;
        ctx.beginPath();
        ctx.arc(prx, pry, Math.max(1.5, TILE * 0.05), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (type === 'gold' || type === 'diamond') {
      // Animated glint
      const glint = (Math.sin(t / 500 + bx * 3 + by * 2) + 1) / 2;
      ctx.fillStyle = `rgba(255,255,255,${0.2 + glint * 0.3})`;
      ctx.fillRect(px + TILE * 0.15, py + TILE * 0.15, TILE * 0.2, TILE * 0.08);
    }
    if (type === 'coal') {
      // Shiny specks
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      for (let i = 0; i < 2; i++) {
        const cx = px + hash4(bx, by, i, 17) * TILE * 0.7 + TILE * 0.15;
        const cy = py + hash4(by, bx, i, 19) * TILE * 0.7 + TILE * 0.15;
        ctx.fillRect(cx, cy, Math.max(2, TILE * 0.06), Math.max(2, TILE * 0.06));
      }
    }
  }
  // mining cracks
  const key = S.stage + ':' + bx + ':' + by;
  if (S.dmg.has(key)) {
    const frac = S.dmg.get(key) / BLOCKS[type].hp;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = Math.max(1, TILE * 0.05);
    ctx.beginPath();
    ctx.moveTo(px + TILE * 0.2, py + TILE * 0.2);
    ctx.lineTo(px + TILE * (0.5 + frac * 0.3), py + TILE * 0.6);
    ctx.lineTo(px + TILE * 0.75, py + TILE * 0.3);
    ctx.stroke();
  }
  // subtle grid
  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
}

function drawMiner(t) {
  const s = TILE;
  const cx = S.px * s;
  const feetY = (S.py - camY) * s;
  const u = s / 40; // unit scaled to tile
  ctx.save();
  ctx.translate(cx, feetY);
  if (S.facing < 0) ctx.scale(-1, 1);
  const swing = S.swingAt && (performance.now() - S.swingAt < 220)
    ? Math.sin((performance.now() - S.swingAt) / 220 * Math.PI) * 0.9 : 0;

  // legs (work pants)
  ctx.fillStyle = '#33549e';
  ctx.fillRect(-10 * u, -18 * u, 8 * u, 12 * u);
  ctx.fillRect(3 * u, -18 * u, 8 * u, 12 * u);
  // boots
  ctx.fillStyle = '#4a3220';
  ctx.fillRect(-11 * u, -7 * u, 10 * u, 6 * u);
  ctx.fillRect(2 * u, -7 * u, 10 * u, 6 * u);
  // body (work shirt + belt)
  ctx.fillStyle = '#2e86ab';
  roundRect(-12 * u, -30 * u, 24 * u, 14 * u, 5 * u); ctx.fill();
  ctx.fillStyle = '#7a5230';
  ctx.fillRect(-12 * u, -19 * u, 24 * u, 3 * u);
  // head (skin)
  ctx.fillStyle = '#f2c09a';
  roundRect(-9 * u, -44 * u, 22 * u, 17 * u, 6 * u); ctx.fill();
  // eyes + mouth
  ctx.fillStyle = '#2b2118';
  ctx.beginPath(); ctx.arc(1 * u, -36 * u, 2.2 * u, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(10 * u, -36 * u, 2.2 * u, 0, 7); ctx.fill();
  ctx.strokeStyle = '#b3764a'; ctx.lineWidth = 1.6 * u;
  ctx.beginPath(); ctx.arc(6 * u, -31 * u, 3 * u, 0.3, Math.PI - 0.6); ctx.stroke();
  // hard hat (yellow dome + brim + lamp)
  ctx.fillStyle = '#f5c542';
  ctx.beginPath(); ctx.arc(2 * u, -43 * u, 11.5 * u, Math.PI, 0); ctx.fill();
  roundRect(-12 * u, -45.5 * u, 29 * u, 3.6 * u, 1.8 * u); ctx.fill();
  ctx.fillStyle = '#fff6cf';
  ctx.beginPath(); ctx.arc(11 * u, -46 * u, 2.6 * u, 0, 7); ctx.fill();

  // pickaxe (visible, swings when mining)
  ctx.save();
  ctx.translate(13 * u, -24 * u);
  ctx.rotate(-0.5 + swing);
  ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 4 * u;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(16 * u, -14 * u); ctx.stroke();
  ctx.strokeStyle = '#9aa4ad'; ctx.lineWidth = 5 * u;
  ctx.beginPath(); ctx.moveTo(10 * u, -19 * u); ctx.lineTo(22 * u, -9 * u); ctx.stroke();
  ctx.restore();

  ctx.restore();
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function render(t) {
  // Self-heal: if the canvas CSS size changed without resize() running
  // (missed resize/observer event), re-sync backing store and tile size.
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) resize();
  const W = canvas.width / dpr, H = canvas.height / dpr;
  // Admin Lounge — draw the cozy room instead of blocks
  if (S.inLounge) {
    drawLounge(t);
    drawMiner(t);
    drawMpPlayers();
    return;
  }
  // background — dark like multiplayer
  ctx.fillStyle = '#171310'; ctx.fillRect(0, 0, W, H);

  const yStart = Math.max(0, Math.floor(camY) - 1);
  const yEnd = Math.ceil(camY + H / TILE) + 1;
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = blockAt(S.stage, x, y);
      if (b !== 'air') drawBlock(x, y, b, t);
    }
  }
  // spawn flag (stage 1)
  if (S.stage === 1) {
    const fx = SPAWN_X * TILE + TILE / 2, fy = (0 - camY) * TILE;
    ctx.strokeStyle = '#5a4632'; ctx.lineWidth = Math.max(2, TILE * 0.06);
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - TILE * 1.6); ctx.stroke();
    ctx.fillStyle = '#e14b4b';
    ctx.beginPath(); ctx.moveTo(fx, fy - TILE * 1.6);
    ctx.lineTo(fx + TILE * 0.9, fy - TILE * 1.35); ctx.lineTo(fx, fy - TILE * 1.1);
    ctx.closePath(); ctx.fill();
  }
  drawMiner(t);
  drawMpPlayers();
}

// Admin Lounge — a cozy room with couch and chairs (no mining here)
function drawLounge(t) {
  const W = canvas.width / dpr, H = canvas.height / dpr;
  // Wall (gradient on med/high, solid on low)
  if (GFX === 'low') {
    ctx.fillStyle = '#2a2018'; ctx.fillRect(0, 0, W, H);
  } else {
    const wg = ctx.createLinearGradient(0, 0, 0, H);
    wg.addColorStop(0, '#3a2c22'); wg.addColorStop(1, '#2a2018');
    ctx.fillStyle = wg; ctx.fillRect(0, 0, W, H);
  }
  // Wooden floor aligned to tile y=0 (where collision floor is)
  const floorY = (0 - camY) * TILE; // top of the y=0 block in screen coords
  ctx.fillStyle = '#6b4a2f'; ctx.fillRect(0, floorY, W, H - floorY);
  ctx.strokeStyle = '#5a3d26'; ctx.lineWidth = 2;
  for (let y = floorY + 12; y < H; y += 18) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  // Rug
  ctx.fillStyle = '#8b2e2e';
  const rugW = TILE * 8, rugH = TILE * 3;
  ctx.fillRect(W / 2 - rugW / 2, floorY + 10, rugW, rugH);
  ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 3;
  ctx.strokeRect(W / 2 - rugW / 2, floorY + 10, rugW, rugH);
  // Sign
  ctx.fillStyle = '#c9a227';
  ctx.font = `bold ${Math.max(16, TILE * 0.5)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText("👑 Admin Lounge", W / 2, H * 0.15);
  // Couch (left)
  drawCouch(W * 0.18, floorY);
  // Chairs (right)
  drawChair(W * 0.72, floorY, -1);
  drawChair(W * 0.85, floorY, 1);
  // Coffee table (center)
  const tx = W / 2, ty = floorY + rugH / 2;
  ctx.fillStyle = '#4a3320';
  ctx.fillRect(tx - TILE * 1.2, ty - TILE * 0.25, TILE * 2.4, TILE * 0.5);
  ctx.fillStyle = '#5a3d26';
  ctx.fillRect(tx - TILE * 1.3, ty - TILE * 0.35, TILE * 2.6, TILE * 0.15);
  // Lamp glow (high only)
  if (GFX === 'high') {
    const lg = ctx.createRadialGradient(W * 0.5, H * 0.3, 10, W * 0.5, H * 0.3, TILE * 4);
    lg.addColorStop(0, 'rgba(255, 220, 130, 0.25)');
    lg.addColorStop(1, 'rgba(255, 220, 130, 0)');
    ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H);
  }
}
function drawCouch(x, floorY) {
  const w = TILE * 3.2, h = TILE * 1.4;
  const y = floorY - h;
  // Base
  ctx.fillStyle = '#7a3b2e';
  ctx.fillRect(x - w / 2, y + TILE * 0.4, w, h - TILE * 0.4);
  // Backrest
  ctx.fillStyle = '#8b4a3a';
  ctx.fillRect(x - w / 2, y, w, TILE * 0.6);
  // Armrests
  ctx.fillStyle = '#6b3327';
  ctx.fillRect(x - w / 2 - TILE * 0.25, y + TILE * 0.3, TILE * 0.35, h - TILE * 0.3);
  ctx.fillRect(x + w / 2 - TILE * 0.1, y + TILE * 0.3, TILE * 0.35, h - TILE * 0.3);
  // Cushions
  ctx.fillStyle = '#9b5a4a';
  ctx.fillRect(x - w / 2 + TILE * 0.15, y + TILE * 0.65, w / 2 - TILE * 0.2, TILE * 0.45);
  ctx.fillRect(x + TILE * 0.05, y + TILE * 0.65, w / 2 - TILE * 0.2, TILE * 0.45);
}
function drawChair(x, floorY, dir) {
  const w = TILE * 1.2, h = TILE * 1.6;
  const y = floorY - h;
  // Backrest
  ctx.fillStyle = '#5a4a6b';
  ctx.fillRect(x - w / 2 + (dir * TILE * 0.2), y, w * 0.3, h * 0.6);
  // Seat
  ctx.fillStyle = '#6b5a7b';
  ctx.fillRect(x - w / 2, y + h * 0.55, w, TILE * 0.35);
  // Legs
  ctx.fillStyle = '#3a2f45';
  ctx.fillRect(x - w / 2 + 2, y + h * 0.55 + TILE * 0.35, 4, floorY - (y + h * 0.55 + TILE * 0.35));
  ctx.fillRect(x + w / 2 - 6, y + h * 0.55 + TILE * 0.35, 4, floorY - (y + h * 0.55 + TILE * 0.35));
}

/* ------------------------------ inventory ---------------------------- */
const BLOCK_ICONS = { dirt: '🟫', stone: '⬜', coal: '⬛', copper: '🟧', iron: '🔩', gold: '🟨', diamond: '💎', grass: '🟩', lava: '🟥' };
function renderInventory() {
  const el = document.getElementById('inv-slots');
  if (!el) return;
  el.innerHTML = '';
  const types = Object.keys(S.backpack).filter((t) => S.backpack[t] > 0);
  if (types.length === 0) {
    el.innerHTML = '<div class="inv-slot empty"><span class="inv-icon">🎒</span><span class="inv-count">Empty</span></div>';
    return;
  }
  for (const type of types) {
    const slot = document.createElement('div');
    slot.className = 'inv-slot' + (S.selectedBlock === type ? ' selected' : '');
    slot.innerHTML = `<span class="inv-icon">${BLOCK_ICONS[type] || '🧱'}</span><span class="inv-count">${S.backpack[type]}</span>`;
    slot.title = BLOCKS[type]?.name || type;
    slot.onclick = () => {
      S.selectedBlock = S.selectedBlock === type ? null : type;
      renderInventory();
      toast(S.selectedBlock ? `Placing: ${BLOCKS[type]?.name || type} — tap empty space` : 'Place mode off');
    };
    el.appendChild(slot);
  }
}
function tryPlaceBlock(bx, by) {
  if (!S.selectedBlock) return false;
  const type = S.selectedBlock;
  if ((S.backpack[type] || 0) <= 0) { S.selectedBlock = null; renderInventory(); return false; }
  // Can't place where a block already exists, or inside the player
  if (blockAt(S.stage, bx, by) !== 'air') return false;
  const ptx = Math.floor(S.px), pty = Math.floor(S.py);
  if ((bx === ptx && by === pty) || (bx === ptx && by === pty - 1)) {
    toast("Can't place inside yourself!");
    return false;
  }
  // Must be within reach (3 tiles)
  const dx = Math.abs(bx + 0.5 - S.px), dy = Math.abs(by + 0.5 - S.py);
  if (dx > 3.5 || dy > 3.5) { toast('Too far!'); return false; }
  const key = S.stage + ':' + bx + ':' + by;
  S.placed.set(key, type);
  S.backpack[type]--;
  if (S.backpack[type] <= 0) { delete S.backpack[type]; S.selectedBlock = null; }
  renderInventory(); refreshUI();
  return true;
}

/* -------------------------------- input -------------------------------- */
const input = { left: false, right: false, mineHeld: false, jumpQueued: false };
const pointer = { active: false, x: 0, y: 0 };

window.addEventListener('keydown', (e) => {
  if (e.repeat) { if (['ArrowUp', 'ArrowDown', ' '].includes(e.key)) e.preventDefault(); return; }
  switch (e.key) {
    case 'ArrowLeft': case 'a': case 'A': input.left = true; break;
    case 'ArrowRight': case 'd': case 'D': input.right = true; break;
    case 'ArrowUp': case 'w': case 'W': case ' ':
      input.jumpQueued = true; e.preventDefault(); break;
  }
  if (['ArrowDown', 'ArrowUp', ' '].includes(e.key)) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  switch (e.key) {
    case 'ArrowLeft': case 'a': case 'A': input.left = false; break;
    case 'ArrowRight': case 'd': case 'D': input.right = false; break;
  }
});

function bindHold(el, on, off) {
  const start = (e) => { e.preventDefault(); on(); };
  const end = (e) => { e.preventDefault(); off(); };
  el.addEventListener('pointerdown', start);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', end);
}
bindHold(document.getElementById('ctl-left'), () => input.left = true, () => input.left = false);
bindHold(document.getElementById('ctl-right'), () => input.right = true, () => input.right = false);
bindHold(document.getElementById('ctl-jump'), () => input.jumpQueued = true, () => {});
bindHold(document.getElementById('ctl-mine'), () => input.mineHeld = true, () => input.mineHeld = false);
function togglePanel(id) {
  const panel = document.getElementById(id);
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
document.getElementById('ctl-ach').addEventListener('click', () => togglePanel('ach-panel'));
document.getElementById('ctl-bag').addEventListener('click', () => togglePanel('bag-panel'));
document.getElementById('ctl-up').addEventListener('click', () => togglePanel('up-panel'));
document.getElementById('ctl-lb').addEventListener('click', () => togglePanel('lb-panel'));
document.getElementById('ctl-admin').addEventListener('click', () => togglePanel('admin-panel'));

canvas.addEventListener('pointerdown', (e) => {
  pointer.active = true; pointer.x = e.clientX; pointer.y = e.clientY;
  // If a block is selected in inventory, try to place it instead of mining
  if (S.selectedBlock) {
    const t = screenToTile(e.clientX, e.clientY);
    if (tryPlaceBlock(t.x, t.y)) return;
  }
  input.mineHeld = true;
  canvas.setPointerCapture(e.pointerId);
});
const pointerEnd = () => { pointer.active = false; input.mineHeld = false; };
canvas.addEventListener('pointerup', pointerEnd);
canvas.addEventListener('pointercancel', pointerEnd);
canvas.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/* --------------------------------- UI ---------------------------------- */
const $ = (id) => document.getElementById(id);
let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}
function refreshStageHeader() {
  if (S.inLounge) {
    $('stage-title').textContent = `👑 Admin Lounge`;
    $('stage-sub').textContent = 'Admins only!';
    return;
  }
  if (S.inMp) {
    $('stage-title').textContent = `🌐 Multiplayer World`;
    $('stage-sub').textContent = 'Mining with friends!';
    return;
  }
  $('stage-title').textContent = `Stage ${S.stage} / 100 · ${STAGE_NAMES[S.stage - 1]}`;
  $('stage-sub').textContent = S.stage === 1 ? 'Surface flag · Stage 1 begins below'
    : S.stage === 25 ? 'Endless depths below…' : `Stage ${S.stage} begins below`;
}
function refreshUI() {
  $('stat-coins').textContent = S.coins;
  $('stat-gems').textContent = S.gems;
  $('stat-blocks').textContent = S.blocksMined;
  $('stat-pick').textContent = S.pickLevel;
  $('stat-hp').textContent = Math.ceil(S.health);
  renderInventory();
  $('health-fill').style.width = (S.health / maxHp() * 100) + '%';
  $('health-fill').style.background = S.health > 50 ? 'var(--green)' : S.health > 25 ? 'var(--accent)' : 'var(--red)';
  $('hud-text').textContent = `Stage ${S.stage} · Depth ${S.depth} · Bag ${bagCount()}/${bagCapacity()}`;

  // backpack
  const grid = $('bag-grid'); grid.innerHTML = '';
  $('bag-count').textContent = `${bagCount()} / ${bagCapacity()} items`;
  let sellVal = 0;
  for (const ore of ORE_ORDER) {
    const n = S.backpack[ore] || 0;
    sellVal += n * (BLOCKS[ore]?.value || 0);
    const cell = document.createElement('div');
    cell.className = 'ore-cell';
    cell.innerHTML = `<div class="ore-dot" style="background:${ORE_COLORS[ore]}"></div><b>${n}</b>${(BLOCKS[ore]?.name || ore).toUpperCase()}`;
    grid.appendChild(cell);
  }
  $('sell-value').textContent = sellVal;

  // upgrades
  const ul = $('upgrade-list'); ul.innerHTML = '';
  const ups = [
    { kind: 'pick', name: 'Pickaxe', sub: `Tap power ${tapPower()}`, lvl: S.pickLevel },
    { kind: 'armor', name: 'Armor', sub: `${Math.round(armorReduction() * 100)}% lava protection`, lvl: S.armorLevel },
    { kind: 'bag', name: 'Backpack', sub: `Capacity ${bagCapacity()}`, lvl: S.bagLevel },
  ];
  for (const u of ups) {
    const row = document.createElement('div');
    row.className = 'upg-row';
    const maxed = u.lvl >= 50;
    row.innerHTML = `<div class="uinfo"><b>${u.name} <span class="muted">Lv ${u.lvl}</span></b><small>${u.sub}</small></div>`;
    const btn = document.createElement('button');
    btn.className = 'btn small' + (maxed ? '' : ' primary');
    btn.textContent = maxed ? 'MAX' : `🪙 ${upgradeCost(u.kind)}`;
    btn.disabled = maxed;
    btn.onclick = () => buyUpgrade(u.kind);
    row.appendChild(btn);
    ul.appendChild(row);
  }

  // player enchants (bought with gems)
  const el2 = $('enchant-list');
  if (el2) {
    el2.innerHTML = '';
    for (const e of ENCHANTS) {
      const lvl = enchLvl(e.id);
      const maxed = lvl >= e.max;
      const erow = document.createElement('div');
      erow.className = 'upg-row';
      erow.innerHTML = `<div class="uinfo"><b>${e.icon} ${e.name} <span class="muted">Lv ${lvl}/${e.max}</span></b><small>${e.desc}</small></div>`;
      const ebtn = document.createElement('button');
      ebtn.className = 'btn small' + (maxed ? '' : ' primary');
      ebtn.textContent = maxed ? 'MAX' : `💎 ${enchCost(e.id)}`;
      ebtn.disabled = maxed;
      ebtn.onclick = () => buyEnchant(e.id);
      erow.appendChild(ebtn);
      el2.appendChild(erow);
    }
  }

  // achievements
  const al = $('ach-list'); al.innerHTML = '';
  let done = 0;
  ACHIEVEMENTS.forEach((a, i) => {
    const has = S.achievements.includes(a.id);
    if (has) done++;
    const row = document.createElement('div');
    row.className = 'ach-row' + (has ? ' done' : '');
    row.innerHTML = `<div class="ach-num">${has ? '✓' : i + 1}</div><div><b>${a.name}</b><small>${a.desc}${a.coins ? ` · +${a.coins} 🪙` : ''}</small></div>`;
    al.appendChild(row);
  });
  $('ach-count').textContent = `${done} / ${ACHIEVEMENTS.length}`;
}
async function refreshLeaderboard() {
  try {
    const { leaderboard } = await api.leaderboard();
    const el = $('leaderboard');
    if (!leaderboard.length) { el.innerHTML = '<p class="muted">No miners yet.</p>'; return; }
    el.innerHTML = '<ol>' + leaderboard.map((r) =>
      `<li><b>${escapeHtml(r.displayName)}</b> ${tagHtml({ isOwner: r.tags.owner, isAdmin: r.tags.admin, isModerator: r.tags.moderator, isDeveloper: r.tags.developer })} — 🪙 ${r.coins}</li>`
    ).join('') + '</ol>';
  } catch { /* leaderboard is best-effort */ }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------ save / load ---------------------------- */
let saveTimer = null;
async function saveNow(silent) {
  if (!S.user || !S.started) return;
  try {
    await api.postSave(stateToSave());
    if (!silent) toast('Progress saved!');
  } catch (e) {
    if (!silent) toast('Save failed — check connection.');
  }
}
function startAutosave() {
  clearInterval(saveTimer);
  saveTimer = setInterval(() => saveNow(true), SAVE_INTERVAL_MS);
}
window.addEventListener('pagehide', () => {
  if (!S.user || !S.started) return;
  try {
    navigator.sendBeacon('/api/save', new Blob([JSON.stringify({ save: stateToSave() })], { type: 'application/json' }));
  } catch { /* best effort */ }
});

/* ------------------------------ game loop ------------------------------ */
let lastT = 0;
function loop(t) {
  requestAnimationFrame(loop);
  if (!S.started) return;
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0.016);
  lastT = t;
  movePlayer(dt);
  updateMining(dt);
  mpSendPos();
  // smooth camera follows player downward (and slightly horizontally)
  const targetCamY = S.py - P.h / 2 - (canvas.height / dpr / TILE) * 0.42;
  camY += (targetCamY - camY) * Math.min(1, dt * 6);
  if (S.stage === 1) camY = Math.min(camY, 2); // don't scroll far above surface... actually allow some sky
  render(t);
  // cheap per-frame HUD numbers
  $('stat-hp').textContent = Math.ceil(S.health);
  $('health-fill').style.width = (S.health / maxHp() * 100) + '%';
}

/* ------------------------------- wiring -------------------------------- */
$('btn-sell').onclick = sellBackpack;
$('btn-spawn').onclick = () => goToSpawn(true);
document.getElementById('btn-mp').addEventListener('click', () => mpJoin());
document.getElementById('btn-solo').addEventListener('click', () => mpLeave());
document.getElementById('btn-lounge').addEventListener('click', () => {
  if (S.inLounge) loungeLeave(); else loungeJoin();
});
document.getElementById('btn-voice').addEventListener('click', () => voiceToggle());
// Touch controls: hidden on keyboard/mouse devices via CSS; show if touch is used.
const controlsEl = document.getElementById('controls');
window.addEventListener('touchstart', () => controlsEl.classList.add('force-show'), { passive: true });
window.addEventListener('keydown', (e) => {
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown',' ','a','d','w','A','D','W'].includes(e.key)) {
    controlsEl.classList.remove('force-show');
  }
});
$('btn-save').onclick = () => saveNow(false);
// Settings live in the portal's Settings game now (Arqade → Settings) — this game
// only READS the saved theme + graphics choices when it loads.
try { if (localStorage.getItem('mc2-theme') === 'dark') document.body.classList.add('dark'); } catch (e) {}
// Graphics quality: low / medium / high
let GFX = 'high';
try { GFX = localStorage.getItem('mc2-gfx') || 'high'; } catch (e) {}
// Kept as a no-op: older flows still call it after login/leaderboard refreshes.
async function updateTagsBtn() {}

// admin buttons
document.querySelectorAll('[data-admin]').forEach((btn) => {
  btn.onclick = async () => {
    const cmd = btn.dataset.admin;
    if (cmd === 'wipe') {
      if (!confirm('Delete ALL accounts and all saved progress? This cannot be undone.')) return;
      if (!confirm('Really wipe everything? You will be signed out.')) return;
      try { await api.admin('wipe', {}); } catch (ex) { toast(ex.message); return; }
      location.reload();
      return;
    }
    try {
      const extra = cmd === 'coins' ? { amount: 1000000 }
        : cmd === 'gems' ? { amount: 100 }
        : cmd === 'upgrades' ? { pick: 50, armor: 50, bag: 50 } : {};
      const { save } = await api.admin(cmd, extra);
      loadSave(save);
      refreshStageHeader(); refreshUI(); refreshGodBtn();
      toast('Admin power used!');
    } catch (ex) { toast(ex.message); }
  };
});
// Ban / unban accounts
document.getElementById('ban-btn').addEventListener('click', () => banUser(true));
document.getElementById('unban-btn').addEventListener('click', () => banUser(false));
async function banUser(ban) {
  const target = document.getElementById('ban-input').value.trim();
  if (!target) { toast('Enter a username.'); return; }
  if (!confirm(`${ban ? 'Ban' : 'Unban'} "${target}"?`)) return;
  try {
    const r = await api.admin(ban ? 'ban' : 'unban', { target });
    toast(r.banned ? `Banned ${r.username}.` : `Unbanned ${r.username}.`);
    document.getElementById('ban-input').value = '';
  } catch (ex) { toast(ex.message); }
}
// Global broadcast message
document.getElementById('broadcast-btn').addEventListener('click', async () => {
  const message = document.getElementById('broadcast-input').value.trim();
  try {
    await api.admin('broadcast', { message });
    document.getElementById('broadcast-input').value = '';
    toast(message ? 'Broadcast sent!' : 'Broadcast cleared.');
    checkBroadcast();
  } catch (ex) { toast(ex.message); }
});
// Gift coins/gems to a friend (admin)
document.getElementById('gift-btn').addEventListener('click', async () => {
  const target = document.getElementById('gift-input').value.trim();
  const coins = Math.max(0, Math.floor(Number(document.getElementById('gift-coins').value) || 0));
  const gems = Math.max(0, Math.floor(Number(document.getElementById('gift-gems').value) || 0));
  if (!target) { toast('Enter a username.'); return; }
  if (!coins && !gems) { toast('Enter an amount.'); return; }
  if (!confirm(`Gift ${coins} 🪙 and ${gems} 💎 to "${target}"?`)) return;
  try {
    const r = await api.admin('gift', { target, coins, gems });
    toast(`Gifted ${r.coins} 🪙 + ${r.gems} 💎 to ${r.username}!`);
    document.getElementById('gift-input').value = '';
    document.getElementById('gift-coins').value = '';
    document.getElementById('gift-gems').value = '';
  } catch (ex) { toast(ex.message); }
});
// Reset a player's progress (admin)
async function resetProgress(target, isSelf) {
  if (!target && !isSelf) { toast('Enter a username.'); return; }
  const label = isSelf ? 'your own' : `"${target}"'s`;
  if (!confirm(`Reset ${label} progress? Coins, gems, upgrades, achievements — everything. Cannot be undone.`)) return;
  if (!confirm(`Really wipe ${label} progress?`)) return;
  try {
    const r = await api.admin('reset', { target: isSelf ? S.user.username : target });
    toast(`Reset ${r.username}'s progress.`);
    if (r.self) location.reload(); // re-login with fresh save
    else document.getElementById('reset-input').value = '';
  } catch (ex) { toast(ex.message); }
}
document.getElementById('reset-btn').addEventListener('click', () => {
  resetProgress(document.getElementById('reset-input').value.trim(), false);
});
document.getElementById('reset-self-btn').addEventListener('click', () => {
  resetProgress(null, true);
});
// Gift/remove tags (admin/moderator/developer — owner is exclusive)
async function changeTag(grant) {
  const target = document.getElementById('tag-input').value.trim();
  const tag = document.getElementById('tag-select').value;
  if (!target) { toast('Enter a username.'); return; }
  const action = grant ? 'GIVE' : 'REMOVE';
  if (!confirm(`${action} the ${tag.toUpperCase()} tag ${grant ? 'to' : 'from'} "${target}"?`)) return;
  try {
    const r = await api.admin('tag', { target, tag, grant });
    toast(r.granted ? `Gave ${r.tag} tag to ${r.username}!` : `Removed ${r.tag} tag from ${r.username}.`);
    document.getElementById('tag-input').value = '';
  } catch (ex) { toast(ex.message); }
}
document.getElementById('tag-grant-btn').addEventListener('click', () => changeTag(true));
document.getElementById('tag-revoke-btn').addEventListener('click', () => changeTag(false));
// 👥 Players list (admin) — every account from the server; tap fills the boxes below.
let adminPlayers = null;
function renderAdminPlayers() {
  const box = document.getElementById('players-list');
  const q = document.getElementById('players-search').value.trim().toLowerCase();
  box.innerHTML = '';
  if (!adminPlayers) { box.innerHTML = '<p class="muted" style="padding:8px 10px;margin:0;">Loading players…</p>'; return; }
  document.getElementById('players-count').textContent = '(' + adminPlayers.length + ')';
  const shown = adminPlayers.filter((p) => !q ||
    p.displayName.toLowerCase().includes(q) ||
    p.username.toLowerCase().includes(q) ||
    (p.email || '').toLowerCase().includes(q));
  if (!shown.length) { box.innerHTML = '<p class="muted" style="padding:8px 10px;margin:0;">No players match that search.</p>'; return; }
  for (const p of shown) {
    const row = document.createElement('button');
    row.type = 'button';
    row.style.cssText = 'display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid #8883;padding:8px 10px;cursor:pointer;color:inherit;font:inherit;';
    const tags = [p.isOwner && '👑', p.isAdmin && '🛠️', p.isModerator && '🛡️', p.isDeveloper && '💻'].filter(Boolean).join(' ');
    const name = document.createElement('div');
    name.style.fontWeight = '800';
    name.textContent = (p.online ? '🟢 ' : '') + p.displayName + (tags ? ' ' + tags : '');
    const meta = document.createElement('div');
    meta.className = 'muted';
    meta.style.cssText = 'font-size:12px;word-break:break-all;';
    meta.textContent = '@' + p.username + (p.email ? ' · ' + p.email : '') +
      ' · 🪙 ' + Number(p.coins || 0).toLocaleString() +
      ' · Orbs ' + Number(p.orbs || 0).toLocaleString() +
      (p.joined ? ' · joined ' + String(p.joined).slice(0, 10) : '') +
      (p.banned ? ' · 🚫 BANNED' : '');
    row.appendChild(name);
    row.appendChild(meta);
    row.onclick = () => {
      for (const id of ['ban-input', 'gift-input', 'reset-input', 'tag-input']) {
        const el = document.getElementById(id);
        if (el) el.value = p.username;
      }
      toast('👤 Selected @' + p.username);
    };
    box.appendChild(row);
  }
}
async function loadAdminPlayers() {
  try {
    const d = await api.admin('players', {});
    adminPlayers = Array.isArray(d.players) ? d.players : [];
    renderAdminPlayers();
  } catch (ex) { toast(ex.message); }
}
document.getElementById('players-refresh').addEventListener('click', loadAdminPlayers);
document.getElementById('players-search').addEventListener('input', renderAdminPlayers);
async function checkBroadcast() {
  try {
    const r = await fetch('/api/broadcast').then((x) => x.json());
    const bar = document.getElementById('broadcast-bar');
    if (r.message) {
      document.getElementById('broadcast-text').textContent = r.message;
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  } catch (e) { /* ignore */ }
}
setInterval(checkBroadcast, 60000);
function refreshGodBtn() {
  const b = document.querySelector('[data-admin="god"]');
  if (b) b.textContent = S.god ? '😇 God: ON' : '😇 God mode';
}

function tagHtml(u) {
  let h = '';
  if (u.isOwner) h += '<span class="tag owner">👑 OWNER</span> ';
  if (u.isAdmin) h += '<span class="tag dev">🛠️ ADMIN</span> ';
  if (u.isModerator) h += '<span class="tag mod">🛡️ MODERATOR</span> ';
  if (u.isDeveloper) h += '<span class="tag coder">💻 DEVELOPER</span>';
  return h.trim();
}
function updatePlayerTag() {
  const tag = $('player-tag');
  const showTags = S.user && !S.user.hideTags;
  if (showTags && (S.user.isOwner || S.user.isAdmin || S.user.isModerator || S.user.isDeveloper)) {
    tag.innerHTML = tagHtml(S.user);
    tag.classList.remove('hidden');
  } else {
    tag.classList.add('hidden');
  }
  // Admin panel access is based on actual permissions, NOT hideTags
  const hasTag = S.user && (S.user.isOwner || S.user.isAdmin || S.user.isModerator || S.user.isDeveloper);
  if (hasTag) {
    document.getElementById('ctl-admin').classList.remove('hidden');
    document.getElementById('btn-lounge').classList.remove('hidden');
  } else {
    document.getElementById('ctl-admin').classList.add('hidden');
    document.getElementById('btn-lounge').classList.add('hidden');
    $('admin-panel').classList.add('hidden');
  }
  // Tag gifting UI is owner-only
  const canGive = S.user && S.user.canGiveTags;
  document.querySelectorAll('.tag-admin-row').forEach((el) => {
    el.classList.toggle('hidden', !canGive);
  });
}

/* ------------------------------ multiplayer ---------------------------- */
const MP = { ws: null, id: null, players: new Map(), lastPos: 0, cleared: new Set(), soloStage: 1, soloX: 10.5, soloY: -0.5 };
// Admin lounge — separate world (stage 1002) for admins only
function loungeJoin() {
  if (S.inLounge) return;
  if (!S.user || !(S.user.isAdmin || S.user.isModerator || S.user.isDeveloper || S.user.isOwner)) {
    toast('Admins only!');
    return;
  }
  if (S.inMp) mpLeave();
  // Remember solo position
  MP.soloStage = S.stage; MP.soloX = S.px; MP.soloY = S.py;
  S.inLounge = true;
  S.stage = LOUNGE_STAGE;
  S.px = 10.5; S.py = -0.5; S.vx = 0; S.vy = 0;
  S.dmg.clear();
  refreshStageHeader(); refreshUI();
  toast('🛋️ Welcome to the admin lounge!');
  document.getElementById('btn-voice').classList.remove('hidden');
  updateWorldButtons();
}
function loungeLeave() {
  if (!S.inLounge) return;
  voiceLeave();
  S.inLounge = false;
  S.stage = MP.soloStage; S.px = MP.soloX; S.py = MP.soloY;
  S.vx = 0; S.vy = 0; S.dmg.clear();
  refreshStageHeader(); refreshUI();
  toast('Left the lounge.');
  document.getElementById('btn-voice').classList.add('hidden');
  updateWorldButtons();
}
function updateWorldButtons() {
  document.getElementById('btn-mp').classList.toggle('in-world', !!S.inMp);
  document.getElementById('btn-solo').classList.toggle('in-world', !S.inMp && !S.inLounge);
  document.getElementById('btn-lounge').classList.toggle('in-world', !!S.inLounge);
}
function mpJoin() {
  if (S.inMp) return;
  if (S.inLounge) loungeLeave();
  // Remember solo position
  MP.soloStage = S.stage; MP.soloX = S.px; MP.soloY = S.py;
  S.inMp = true;
  S.stage = MP_STAGE; // multiplayer world
  S.px = 10.5; S.py = -0.5; S.vx = 0; S.vy = 0;
  S.dmg.clear();
  refreshStageHeader(); refreshUI();
  toast('🌐 Joined multiplayer world!');
  updateWorldButtons();
}
function mpLeave() {
  if (!S.inMp) return;
  S.inMp = false;
  S.stage = MP.soloStage; S.px = MP.soloX; S.py = MP.soloY;
  S.vx = 0; S.vy = 0; S.dmg.clear();
  refreshStageHeader(); refreshUI();
  toast('Back to solo.');
  updateWorldButtons();
}
function mpConnect() {
  if (MP.ws) { try { MP.ws.close(); } catch (e) {} }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '/ws');
  MP.ws = ws;
  ws.onopen = () => console.log('[mp] connected');
  ws.onclose = () => {
    console.log('[mp] disconnected, retrying in 5s');
    setTimeout(() => { if (S.started) mpConnect(); }, 5000);
  };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.t === 'welcome') {
      MP.id = msg.id;
      MP.players.clear();
      for (const p of msg.players) MP.players.set(p.id, p);
      updateMpCount();
    } else if (msg.t === 'join') {
      MP.players.set(msg.player.id, msg.player);
      toast(`🟢 ${msg.player.displayName} joined!`);
      updateMpCount();
    } else if (msg.t === 'leave') {
      MP.players.delete(msg.id);
      updateMpCount();
    } else if (msg.t === 'pos') {
      const p = MP.players.get(msg.id);
      if (p) { p.x = msg.x; p.y = msg.y; p.stage = msg.stage; }
    } else if (msg.t === 'break') {
      // Someone else broke a block in multiplayer/lounge — remove it locally (no loot)
      if ((msg.stage === MP_STAGE || msg.stage === LOUNGE_STAGE) && (S.inMp || S.inLounge)) {
        MP.cleared.add(msg.stage + ':' + msg.x + ':' + msg.y);
      }
    } else if (msg.t === 'voice-join' || msg.t === 'voice-offer' || msg.t === 'voice-answer' || msg.t === 'voice-ice' || msg.t === 'voice-leave') {
      msg.from = msg.from || msg.id;
      voiceHandle(msg);
    } else if (msg.t === 'tags-updated') {
      // Owner gave/removed a tag — update live, no reload needed
      if (msg.user) {
        const hadAdmin = S.user && (S.user.isAdmin || S.user.isModerator || S.user.isDeveloper);
        S.user = { ...S.user, ...msg.user };
        S.user.canGiveTags = S.user.canGiveTags; // preserve
        updatePlayerTag();
        updateTagsBtn();
        // Show/hide admin panel and lounge button based on new tags
        const hasTag = S.user.isOwner || S.user.isAdmin || S.user.isModerator || S.user.isDeveloper;
        document.getElementById('ctl-admin').classList.toggle('hidden', !hasTag);
        document.getElementById('btn-lounge').classList.toggle('hidden', !hasTag);
        if (!hasTag) $('admin-panel').classList.add('hidden');
        toast('Your tags were updated!');
      }
    } else if (msg.t === 'leaderboard-refresh') {
      refreshLeaderboard();
    }
  };
}
function mpSendPos() {
  if (!MP.ws || MP.ws.readyState !== 1 || (!S.inMp && !S.inLounge)) return;
  const now = performance.now();
  if (now - MP.lastPos < 100) return; // 10 updates/sec max
  MP.lastPos = now;
  MP.ws.send(JSON.stringify({ t: 'pos', x: S.px, y: S.py, stage: S.stage }));
}
function updateMpCount() {
  const el = document.getElementById('mp-count');
  if (el) el.textContent = MP.players.size + 1;
}
// Draw other players (multiplayer/lounge only)
function drawMpPlayers() {
  if (!S.inMp && !S.inLounge) return;
  const myStage = S.inLounge ? LOUNGE_STAGE : MP_STAGE;
  const W = canvas.width / dpr, H = canvas.height / dpr;
  for (const p of MP.players.values()) {
    if (p.stage !== myStage) continue;
    const sx = p.x * TILE, sy = (p.y - camY) * TILE;
    if (sx < -50 || sy < -50 || sx > W + 50 || sy > H + 50) continue;
    // Simple person (miner): pants, shirt, head + hard hat
    ctx.fillStyle = '#33549e';
    ctx.fillRect(sx - TILE * 0.13, sy - TILE * 0.22, TILE * 0.26, TILE * 0.22);
    ctx.fillStyle = '#2e86ab';
    ctx.fillRect(sx - TILE * 0.18, sy - TILE * 0.52, TILE * 0.36, TILE * 0.32);
    ctx.fillStyle = '#f2c09a';
    ctx.beginPath();
    ctx.arc(sx, sy - TILE * 0.66, TILE * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f5c542';
    ctx.beginPath();
    ctx.arc(sx, sy - TILE * 0.70, TILE * 0.175, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(sx - TILE * 0.21, sy - TILE * 0.72, TILE * 0.42, TILE * 0.05);
    // Name
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(10, TILE * 0.28)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(p.displayName, sx, sy - TILE * 0.85);
  }
}

/* ------------------------------ voice chat ---------------------------- */
const Voice = { on: false, stream: null, peers: new Map(), audioEls: new Map() };
async function voiceToggle() {
  if (Voice.on) { voiceLeave(); return; }
  if (!S.inLounge) { toast('Join the lounge first!'); return; }
  try {
    Voice.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    toast('Microphone blocked.');
    return;
  }
  Voice.on = true;
  document.getElementById('btn-voice').textContent = '🔴 Mute';
  // Tell others we're on voice
  if (MP.ws && MP.ws.readyState === 1) MP.ws.send(JSON.stringify({ t: 'voice-join' }));
  toast('🎤 Voice on!');
}
function voiceLeave() {
  if (!Voice.on) return;
  Voice.on = false;
  if (MP.ws && MP.ws.readyState === 1) MP.ws.send(JSON.stringify({ t: 'voice-leave' }));
  for (const [id, pc] of Voice.peers) { try { pc.close(); } catch (e) {} }
  Voice.peers.clear();
  for (const [id, el] of Voice.audioEls) { try { el.remove(); } catch (e) {} }
  Voice.audioEls.clear();
  if (Voice.stream) { Voice.stream.getTracks().forEach((t) => t.stop()); Voice.stream = null; }
  const vb = document.getElementById('btn-voice');
  if (vb) vb.textContent = '🎤 Voice';
}
function voiceGetPeer(id, createOffer) {
  if (Voice.peers.has(id)) return Voice.peers.get(id);
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  Voice.peers.set(id, pc);
  if (Voice.stream) Voice.stream.getTracks().forEach((t) => pc.addTrack(t, Voice.stream));
  pc.onicecandidate = (e) => {
    if (e.candidate && MP.ws && MP.ws.readyState === 1) {
      MP.ws.send(JSON.stringify({ t: 'voice-ice', to: id, candidate: e.candidate }));
    }
  };
  pc.ontrack = (e) => {
    let el = Voice.audioEls.get(id);
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      document.body.appendChild(el);
      Voice.audioEls.set(id, el);
    }
    el.srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      try { pc.close(); } catch (e) {}
      Voice.peers.delete(id);
      const el = Voice.audioEls.get(id);
      if (el) { el.remove(); Voice.audioEls.delete(id); }
    }
  };
  if (createOffer) {
    pc.createOffer().then((offer) => pc.setLocalDescription(offer)).then(() => {
      if (MP.ws && MP.ws.readyState === 1) {
        MP.ws.send(JSON.stringify({ t: 'voice-offer', to: id, offer: pc.localDescription }));
      }
    }).catch(() => {});
  }
  return pc;
}
async function voiceHandle(msg) {
  if (!Voice.on) return;
  const from = msg.from;
  if (msg.t === 'voice-join') {
    // New voice user — we initiate the offer
    voiceGetPeer(from, true);
  } else if (msg.t === 'voice-offer') {
    const pc = voiceGetPeer(from, false);
    await pc.setRemoteDescription(new RTCSessionDescription(msg.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (MP.ws && MP.ws.readyState === 1) {
      MP.ws.send(JSON.stringify({ t: 'voice-answer', to: from, answer: pc.localDescription }));
    }
  } else if (msg.t === 'voice-answer') {
    const pc = Voice.peers.get(from);
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(msg.answer)).catch(() => {});
  } else if (msg.t === 'voice-ice') {
    const pc = Voice.peers.get(from);
    if (pc) await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
  } else if (msg.t === 'voice-leave') {
    const pc = Voice.peers.get(from);
    if (pc) { try { pc.close(); } catch (e) {} Voice.peers.delete(from); }
    const el = Voice.audioEls.get(from);
    if (el) { el.remove(); Voice.audioEls.delete(from); }
  }
}
let authMode = 'signup';
function setAuthMode(mode) {
  authMode = mode;
  $('tab-signup').classList.toggle('active', mode === 'signup');
  $('tab-signin').classList.toggle('active', mode === 'signin');
  $('auth-title').textContent = mode === 'signup' ? 'Create Account' : 'Sign In';
  $('field-name').style.display = mode === 'signup' ? '' : 'none';
  $('field-password2').style.display = mode === 'signup' ? '' : 'none';
  $('auth-password').placeholder = mode === 'signup' ? 'Create Password' : 'Password';
  $('auth-password').setAttribute('autocomplete', mode === 'signup' ? 'new-password' : 'current-password');
  $('auth-switch-text').textContent = mode === 'signup' ? 'Already have an account?' : 'Don\'t have an account?';
  $('auth-submit').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  $('auth-error').classList.add('hidden');
}
$('tab-signup').onclick = () => setAuthMode('signup');
$('tab-signin').onclick = () => setAuthMode('signin');

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('auth-error');
  err.classList.add('hidden');
  const email = $('auth-email').value.trim();
  const password = $('auth-password').value;
  try {
    let result;
    if (authMode === 'signup') {
      if (password !== $('auth-password2').value) throw new Error('Passwords do not match.');
      const displayName = ($('auth-firstname').value.trim() + ' ' + $('auth-lastname').value.trim()).trim().slice(0, 24);
      result = await api.signup('', password, displayName, email);
    } else {
      result = await api.signin(email, password);
    }
    const { user } = result;
    S.user = user;
    // Inside the Squarespace embed the session cookie is blocked and storage is
    // thrown away between loads, so the token rides in the hash for this hop —
    // the portal adopts it on load (see the embed helpers in miner-cat-2.html).
    location.href = '/' + ((window.ARQ_EMBEDDED && result.sessionToken) ? '#__arq=' + result.sessionToken : ''); // Arqade account ready — land on the portal, not inside Mining Simulator
  } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
});

async function startGame() {
  $('auth-overlay').classList.add('hidden');
  $('game-root').classList.remove('hidden');
  try {
    const { save } = await api.getSave();
    loadSave(save);
    toast('Save loaded — welcome back!');
  } catch {
    loadSave({}); // fresh game
  }
  // Always spawn at the spawn point on load
  S.px = SPAWN_X + 0.5; S.py = -0.5; S.vx = 0; S.vy = 0;
  updatePlayerTag(); refreshGodBtn();
  refreshStageHeader();
  refreshUI();
  updateWorldButtons();
  updateTagsBtn();
  refreshLeaderboard();
  setInterval(refreshLeaderboard, 60000);
  checkBroadcast();
  resize();
  startAutosave();
  S.started = true;
  mpConnect();
  requestAnimationFrame(loop);
}

(async function boot() {
  resize();
  setAuthMode('signup');
  try {
    const { user } = await api.me();
    S.user = user;
    await startGame();
  } catch {
    $('auth-overlay').classList.remove('hidden'); // not signed in -> show auth
  }
})();
