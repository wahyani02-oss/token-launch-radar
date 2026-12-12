// Token Radar model v2 ("calibrated radar"): one sealed snapshot in, one ranked board out.
//
// The starter valued every pre-token protocol at a flat 0.25 x TVL. This model instead calibrates
// the multiple from the snapshot itself: for every protocol whose token already trades, the market
// states a multiple (market cap / TVL). We take the median multiple per category, shrink it toward
// the global median when the category sample is small, and apply that category's own multiple to
// the pre-token protocols in it. A lending protocol is therefore valued the way lending tokens
// actually trade, a DEX the way DEX tokens trade, and so on. No protocol name is special-cased.
//
//   multiple   = shrink(median mcap/TVL of live tokens in the category, toward the global median)
//   growth     = 1 + 0.30 x tanh(change_7d / 30)          (smooth, saturating)
//   maturity   = 0.75 + 0.25 x (1 - exp(-age_days / 540)) (seasoned protocols keep more multiple)
//   breadth    = 1 + 0.02 x min(chains - 1, 5)            (multi-chain TVL is harder to fake)
//   scale      = (tvl / $100M)^-0.05 above $100M          (huge TVL is often parked capital)
//   implied    = tvl x multiple x growth x maturity x breadth x scale
//
// Every row also carries a confidence score (how much of the estimate rests on observed data vs
// assumption) and a low/high scenario band whose width follows that confidence. Live-token
// protocols are never ranked on the board; they are shown apart with the market's own values, and
// they are the calibration set, so the reader can audit the multiple each row used.

export interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: SnapshotProtocol[]; watchlist: string[];
}
export interface CalibrationRow {
  category: string; live_count: number; median_multiple: number; used_multiple: number;
}
export interface ModelConstants {
  growth_weight: number; growth_scale: number; maturity_floor: number; maturity_range: number;
  maturity_tau_days: number; breadth_per_chain: number; scale_pivot_usd: number;
  scale_exponent: number; shrink_k: number; multiple_min: number; multiple_max: number;
}
export const MODEL: ModelConstants = {
  growth_weight: 0.3, growth_scale: 30, maturity_floor: 0.75, maturity_range: 0.25,
  maturity_tau_days: 540, breadth_per_chain: 0.02, scale_pivot_usd: 100_000_000,
  scale_exponent: -0.05, shrink_k: 10, multiple_min: 0.02, multiple_max: 0.9,
};
export const MODEL_VERSION = 'calibrated-radar-2';
export const EARLY_ROWS = 180;
export const LIVE_ROWS = 30;

export interface FarmStep { text: string; cost: string; time: string; }

export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null; token_status: 'pre-token';
  tier: 'watchlist' | 'early'; age_days: number | null;
  implied_value_usd: number; implied_low_usd: number; implied_high_usd: number;
  confidence: number; signals: string[];
  model: {
    category_multiple: number; category_live_count: number; growth_multiplier: number;
    maturity_multiplier: number; breadth_multiplier: number; scale_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; listed_at: string | null; age_days: number | null;
  tier: 'watchlist' | 'early'; implied_value_usd: number; implied_low_usd: number;
  implied_high_usd: number; confidence: number; signals: string[];
  category_multiple: number; category_live_count: number; growth_multiplier: number;
  maturity_multiplier: number; breadth_multiplier: number; scale_multiplier: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null; multiple: number | null;
}

export interface RadarData {
  as_of: string; source: string; floor_usd: number; model: ModelConstants; model_version: string;
  global_multiple: number; calibration: CalibrationRow[];
  watchlist_size: number; board_size: number; early_size: number; live_size: number;
  live_total: number; pretoken_total: number; board_tvl_usd: number; board_implied_usd: number;
  rows: RadarRow[]; live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) { super(message); this.name = 'SnapshotError'; }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const EXCLUDED_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** Rankable = records no token and is not a wrapped/staked/bridged product of a token that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p)
    && !(p.category !== null && EXCLUDED_CATEGORIES.has(p.category))
    && !VERSIONED.test(p.name) && !WRAPPED_WORD.test(p.name) && !EXCHANGE_PREFIX.test(p.name);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface Calibration {
  global_multiple: number; by_category: Map<string, CalibrationRow>; live_total: number;
}

/**
 * Calibrate category multiples from live tokens. Ratios are winsorized to [0.01, 3] so one bubble
 * token cannot drag a category; the median then shrinks toward the global median with weight
 * n/(n+k), so a category with two live tokens borrows most of the global figure.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): Calibration {
  const live = snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  // Category medians use only live tokens with at least $25M of TVL: a $12M-TVL outlier must not
  // set the multiple for $2.7B curators. The global median uses every live token.
  const calibrators = live.filter((p) => p.tvl_usd >= 25_000_000);
  const ratio = (p: SnapshotProtocol): number => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 3);
  const global = live.length > 0 ? median(live.map(ratio)) : 0.2;
  const groups = new Map<string, number[]>();
  for (const p of calibrators) {
    const key = p.category ?? 'Other';
    const list = groups.get(key) ?? [];
    list.push(ratio(p));
    groups.set(key, list);
  }
  const byCategory = new Map<string, CalibrationRow>();
  for (const [category, values] of groups) {
    const med = median(values);
    const used = clamp((values.length * med + model.shrink_k * global) / (values.length + model.shrink_k), model.multiple_min, model.multiple_max);
    byCategory.set(category, { category, live_count: values.length, median_multiple: round4(med), used_multiple: round4(used) });
  }
  return { global_multiple: round4(global), by_category: byCategory, live_total: live.length };
}

export interface Valuation {
  implied: number; low: number; high: number; confidence: number; multiple: number;
  liveCount: number; growthMult: number; maturityMult: number; breadthMult: number;
  scaleMult: number; age: number | null; signals: string[];
}

export function valueProtocol(
  p: SnapshotProtocol, snapshot: Snapshot, calibration: Calibration,
  tier: 'watchlist' | 'early', model: ModelConstants = MODEL,
): Valuation {
  const cal = calibration.by_category.get(p.category ?? 'Other');
  const multiple = cal ? cal.used_multiple : calibration.global_multiple;
  const liveCount = cal ? cal.live_count : 0;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const change = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null;
  const growthMult = 1 + model.growth_weight * Math.tanh((change ?? 0) / model.growth_scale);
  const maturityMult = age === null
    ? model.maturity_floor + model.maturity_range * 0.4
    : model.maturity_floor + model.maturity_range * (1 - Math.exp(-age / model.maturity_tau_days));
  const breadthMult = 1 + model.breadth_per_chain * Math.min(Math.max(p.chains.length - 1, 0), 5);
  const scaleMult = p.tvl_usd > model.scale_pivot_usd ? Math.pow(p.tvl_usd / model.scale_pivot_usd, model.scale_exponent) : 1;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * breadthMult * scaleMult));

  // Confidence: observed data earns points, assumptions lose them. It sets the scenario width.
  let confidence = 45;
  if (tier === 'watchlist') confidence += 15;
  if (liveCount >= 8) confidence += 15;
  else if (liveCount >= 3) confidence += 9;
  else if (liveCount >= 1) confidence += 4;
  if (age !== null && age >= 365) confidence += 10;
  else if (age !== null && age >= 90) confidence += 5;
  if (change !== null && Math.abs(change) <= 25) confidence += 7;
  if (p.chains.length >= 3) confidence += 5;
  else if (p.chains.length === 2) confidence += 3;
  if (p.tvl_usd >= snapshot.floor_usd) confidence += 3;
  confidence = clamp(Math.round(confidence), 5, 97);
  const spread = 1.15 - confidence / 100;
  const low = Math.max(1, Math.round(implied * Math.max(0.12, 1 - spread)));
  const high = Math.round(implied * (1 + spread * 1.6));

  const signals: string[] = [tier];
  if (change !== null && change >= 10) signals.push('fast growth');
  if (change !== null && change <= -10) signals.push('TVL falling');
  if (age !== null && age >= 730) signals.push('seasoned 2y+');
  else if (age !== null && age < 180) signals.push('new entrant');
  if (p.chains.length >= 4) signals.push('multi-chain');
  if (liveCount >= 8) signals.push('well-calibrated');
  if (p.tvl_usd >= 1_000_000_000) signals.push('$1B+ TVL');

  return { implied, low, high, confidence, multiple, liveCount, growthMult, maturityMult, breadthMult, scaleMult, age, signals };
}

export function buildBoard(snapshot: Snapshot, calibration: Calibration, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // Early radar: rankable pre-token protocols under the floor, chosen by implied value (not raw
  // TVL), so a fast-growing $40M DEX can outrank a stagnant $49M vault for a board slot.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ p, v: valueProtocol(p, snapshot, calibration, 'early', model) }))
    .sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const { p } of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const tier = watch.has(p.slug) ? ('watchlist' as const) : ('early' as const);
    return { p, tier, v: valueProtocol(p, snapshot, calibration, tier, model) };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category, chains: s.p.chains,
    tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at, gecko_id: s.p.gecko_id, symbol: s.p.symbol,
    token_status: 'pre-token', tier: s.tier, age_days: s.v.age,
    implied_value_usd: s.v.implied, implied_low_usd: s.v.low, implied_high_usd: s.v.high,
    confidence: s.v.confidence, signals: s.v.signals,
    model: {
      category_multiple: s.v.multiple, category_live_count: s.v.liveCount,
      growth_multiplier: round4(s.v.growthMult), maturity_multiplier: round4(s.v.maturityMult),
      breadth_multiplier: round4(s.v.breadthMult), scale_multiplier: round4(s.v.scaleMult),
      age_days: s.v.age,
    },
    farm_steps: farmSteps(s.p, s.v.age, s.tier).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it so both sides of the market record your wallet.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and make two or three swaps through it in the first week.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, use the bridged funds in one app there, and bridge a small amount back.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name}, open one small delta-neutral hedge, and close it after a few days.`;
  if (c.includes('prediction')) return `Fund $${capital} and place two small positions on ${name} in different markets, settling both to completion.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares; add a second smaller deposit a week later.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it rather than selling it on.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it through at least one yield distribution.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy until it expires.`;
  if (c.includes('privacy')) return `Shield $${capital} through ${name} on ${chain}, wait a day, and unshield half so both directions record activity.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it; rebalance once if the product offers it.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and use its main feature once in the first week.`;
}

function riskFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('dex') || c.includes('yield')) return 'Watch impermanent loss and pool liquidity; exit if the pool TVL halves or rewards stop.';
  if (c.includes('lend') || c.includes('cdp')) return 'Keep your health factor above 1.5 and exit if the collateral asset depegs or borrows spike.';
  if (c.includes('bridge')) return 'Bridges carry contract risk; never bridge more than you can afford to lose and check the relayer status weekly.';
  if (c.includes('perpetual') || c.includes('derivative')) return 'Funding can turn against a hedge; cap leverage at 2x and exit if margin falls below half the deposit.';
  if (c.includes('stable') || c.includes('rwa')) return 'Check the peg and the reserve reports weekly; exit on any depeg beyond 2% that lasts a day.';
  return 'Check the protocol page weekly for pauses or exploits, and exit if TVL falls by half in a week.';
}

/**
 * A concrete farm plan derived from the protocol's own record: budget tiers, the category's core
 * action, a weekly activity cadence, a hold window from its age, a risk exit, and claim safety.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, tier: 'watchlist' | 'early'): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = chain === 'Ethereum' ? 8 : 2;
  return [
    { text: `Use a fresh wallet for ${p.name} only, funded on ${chain}; keep the seed phrase offline and never connect it to a claim link someone sent you.`,
      cost: `under $${gas} of gas to fund and approve`, time: '5 minutes' },
    { text: actionFor(p, capital, chain),
      cost: `$${capital} of capital (scale to $${capital * 4} if you farm seriously) plus about $${gas} of gas`, time: '15 minutes to set up' },
    { text: `Repeat one qualifying action every week on ${p.name} (deposit, swap, borrow, vote or trade) so the wallet shows activity in several separate weeks, not one burst.`,
      cost: `about $${Math.max(1, gas / 4)} of gas a week`, time: '10 minutes a week' },
    { text: `Hold for at least ${hold} days${tier === 'early' ? ' - this protocol is below the watchlist floor, so early, sustained activity is the whole edge' : ''}; a position opened and closed in one snapshot rarely counts.`,
      cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: riskFor(p),
      cost: 'no fee to monitor; one exit transaction of gas if you leave', time: '5 minutes a week' },
    { text: `When ${p.name} announces a token, claim only from the link on its own site or verified account; a real claim never asks you to pay or to type a seed phrase.`,
      cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Log the wallet, dates, amounts and transaction hashes for ${p.name} in a farm log so you can prove activity, repeat the position, or unwind it cleanly.`,
      cost: 'nothing but the log', time: '5 minutes' },
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd, change_7d: p.change_7d,
      multiple: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank, slug: row.slug, name: row.name, category: row.category, chains: row.chains,
    tvl_usd: row.tvl_usd, change_7d: row.change_7d, listed_at: row.listed_at, age_days: row.age_days,
    tier: row.tier, implied_value_usd: row.implied_value_usd, implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd, confidence: row.confidence, signals: row.signals,
    category_multiple: row.model.category_multiple, category_live_count: row.model.category_live_count,
    growth_multiplier: row.model.growth_multiplier, maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier, scale_multiplier: row.model.scale_multiplier,
    farm_steps: row.farm_steps,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const calibration = calibrate(snapshot, model);
  const board = buildBoard(snapshot, calibration, model);
  const live = liveRows(snapshot);
  const calibrationRows = [...calibration.by_category.values()].sort((a, b) => b.live_count - a.live_count || (a.category < b.category ? -1 : 1));
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model, model_version: MODEL_VERSION, global_multiple: calibration.global_multiple,
    calibration: calibrationRows, watchlist_size: snapshot.watchlist.length,
    board_size: board.length, early_size: board.filter((r) => r.tier === 'early').length,
    live_size: live.length, live_total: calibration.live_total,
    pretoken_total: snapshot.protocols.filter((p) => isRankable(p)).length,
    board_tvl_usd: board.reduce((s, r) => s + r.tvl_usd, 0),
    board_implied_usd: board.reduce((s, r) => s + r.implied_value_usd, 0),
    rows: board.map(radarRow), live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100-row floor`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
