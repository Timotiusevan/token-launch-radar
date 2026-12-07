// Token Launch Radar — ranking model.
//
// The model reads a sealed DefiLlama snapshot and ranks the protocols that
// record no token yet (and are not wrapped/staked/bridged derivatives of a
// token that already trades) by the value a launch token might plausibly
// carry if the protocol's current record held steady:
//
//   implied value = TVL
//                 x category multiple   (median market-cap / TVL of the
//                                        tokenised protocols in the same
//                                        DefiLlama category, from the
//                                        snapshot itself)
//                 x growth factor       (dampened 7-day TVL momentum)
//                 x maturity factor     (track-record premium from the day
//                                        DefiLlama began tracking it)
//                 x chain factor        (ecosystem depth of its home chain)
//
// Every factor is computed from the snapshot's own numbers, so the board is
// fully reproducible from the sealed input.

// ---------------------------------------------------------------------------
// Snapshot types (exactly the ten fields the snapshot carries per protocol).
// ---------------------------------------------------------------------------

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null; // per cent over seven days, null when unreported
  mcap_usd: number | null; // null when the protocol records no token
  listed_at: string | null; // UTC day DefiLlama began tracking it
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  category: string;
  chain: string;
  chains: string[];
  tvl_usd: number;
  implied_value_usd: number;
  category_multiple: number;
  growth_factor: number;
  maturity_factor: number;
  chain_factor: number;
  change_7d: number | null;
  listed_at: string | null;
  on_watchlist: boolean;
  summary: string;
  farm_steps: string[];
}

// ---------------------------------------------------------------------------
// Small helpers.
// ---------------------------------------------------------------------------

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

export function fmtUsd(n: number): string {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n).toString();
}

// Deterministic per-protocol phrase picker: the same slug always picks the
// same wording, different slugs spread across the variants, so no two rows
// read exactly alike.
function pick<T>(slug: string, salt: string, variants: readonly T[]): T {
  const text = slug + '|' + salt;
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return variants[hash % variants.length];
}

// ---------------------------------------------------------------------------
// Eligibility: no token recorded, and not a derivative of one that trades.
// ---------------------------------------------------------------------------

function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
}

// Categories whose products are, by construction, claims on another
// protocol's (usually tokenised) asset: wrappers, bridges and staking
// derivatives. A launch token for the wrapper itself is not the radar's
// subject — the underlying already trades. "Stablecoin Wrapper" and
// "Cross Chain Bridge" are in this set on purpose: a wrapped stablecoin
// (USDCx) or a bridge front-end for a traded asset (Circle Gateway) must
// never reach the board.
const DERIVATIVE_CATEGORIES = new Set([
  'Stablecoin Wrapper',
  'Cross Chain Bridge',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

// Centralised-exchange house products are not independent protocols with a
// plausible community launch; the snapshot's own watchlist rule drops them
// for the same reason.
const EXCHANGE_CATEGORIES = new Set(['CEX']);

const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

// A name carrying a version marker — attached ("CommunityV3") or spaced
// ("Some Protocol V2", "Some Protocol 2.0") — names a later deployment of a
// protocol that already exists, not a fresh launch candidate.
function hasVersionMarker(name: string): boolean {
  return /v\d+$/i.test(name.trim()) || /\s(v\d+|\d+\.\d+)$/i.test(name.trim());
}

function hasDerivativeWord(name: string): boolean {
  return /\b(wrapped|staked|staking)\b/i.test(name);
}

function hasExchangePrefix(name: string): boolean {
  return EXCHANGE_PREFIXES.some((prefix) =>
    new RegExp('^' + prefix + '\\b', 'i').test(name),
  );
}

function isEligible(p: Protocol): boolean {
  if (recordsToken(p)) return false;
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (p.category !== null && EXCHANGE_CATEGORIES.has(p.category)) return false;
  if (hasVersionMarker(p.name)) return false;
  if (hasDerivativeWord(p.name)) return false;
  if (hasExchangePrefix(p.name)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Factors.
// ---------------------------------------------------------------------------

// Category multiple: the median market-cap/TVL ratio among tokenised
// protocols in the same category. Categories with fewer than three
// tokenised members are too thin to trust, so they fall back to the global
// median across every tokenised protocol in the snapshot. The result is
// clamped so one frothy category cannot dominate the board.
function categoryMultiples(snapshot: Snapshot): Map<string, number> {
  const ratiosByCategory = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      allRatios.push(ratio);
      const key = p.category ?? '';
      const list = ratiosByCategory.get(key) ?? [];
      list.push(ratio);
      ratiosByCategory.set(key, list);
    }
  }
  const globalMedian = median(allRatios);
  const result = new Map<string, number>();
  for (const [category, ratios] of ratiosByCategory) {
    const raw = ratios.length >= 3 ? median(ratios) : globalMedian;
    result.set(category, clamp(raw, 0.05, 4));
  }
  result.set('', clamp(globalMedian, 0.05, 4)); // fallback bucket
  return result;
}

// Growth factor: the 7-day TVL change, halved because a single week is
// noisy, then clamped so a spike or a bad week bends the value without
// breaking it. Unreported momentum is neutral.
function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  return clamp(1 + (change7d / 100) * 0.5, 0.6, 1.6);
}

// Maturity factor: a protocol DefiLlama has tracked for two years or more
// earns the full track-record premium (1.00); a brand-new listing starts at
// 0.75 and climbs linearly. Unknown listing dates sit in between at 0.88.
function maturityFactor(listedAt: string | null, asOf: string): number {
  if (listedAt === null) return 0.88;
  const ageMs = Date.parse(asOf) - Date.parse(listedAt);
  const ageDays = Math.max(0, ageMs / 86400000);
  return clamp(0.75 + 0.25 * Math.min(ageDays / 730, 1), 0.75, 1);
}

// Chain factor: how deep the tokenised ecosystem on a chain is, measured by
// the total market cap of tokenised protocols whose primary chain it is,
// on a log scale against the deepest chain. A protocol inherits the factor
// of its primary (first-listed) chain; unknown chains are neutral.
function chainFactors(snapshot: Snapshot): Map<string, number> {
  const mcapByChain = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.chains.length > 0) {
      const primary = p.chains[0];
      mcapByChain.set(primary, (mcapByChain.get(primary) ?? 0) + p.mcap_usd);
    }
  }
  let maxLog = 0;
  for (const total of mcapByChain.values()) {
    maxLog = Math.max(maxLog, Math.log10(1 + total));
  }
  const result = new Map<string, number>();
  for (const [chain, total] of mcapByChain) {
    const share = maxLog === 0 ? 0 : Math.log10(1 + total) / maxLog;
    result.set(chain, clamp(0.85 + 0.3 * share, 0.85, 1.15));
  }
  return result;
}

// ---------------------------------------------------------------------------
// Farm plans. Every step names the protocol, its category and its chain, and
// the working steps come from a per-category playbook, so the plan for a
// lending market reads nothing like the plan for a perps venue.
// ---------------------------------------------------------------------------

interface Playbook {
  venue: string; // what the reader opens / joins
  coreA: string; // first working action, verb phrase
  coreB: string; // second working action
  earn: string; // the activity that plausibly counts toward a distribution
}

const PLAYBOOKS: Record<string, Playbook> = {
  Lending: {
    venue: 'lending markets',
    coreA: 'supply a blue-chip asset (ETH or a major stablecoin) to its main market',
    coreB: 'borrow a small, safely collateralised position against the supply and repay it in full',
    earn: 'keep both sides of the market active — supplied balance plus a history of borrows repaid on time',
  },
  Dexs: {
    venue: 'swap interface and liquidity pools',
    coreA: 'provide liquidity to a high-volume pair in a tight, actively managed position',
    coreB: 'route regular swaps through the exchange instead of an aggregator',
    earn: 'accumulate swap volume and LP fees across several pairs and several weeks',
  },
  Derivatives: {
    venue: 'perpetuals trading interface',
    coreA: 'open modest perpetual positions on the major pairs and close them in profit or at a planned stop',
    coreB: 'post margin and hold an open position through at least one funding cycle',
    earn: 'build genuine trading volume and open-interest history rather than one large wash trade',
  },
  CDP: {
    venue: 'vault (CDP) interface',
    coreA: 'open a vault with a conservative collateral ratio and mint its stablecoin',
    coreB: 'use the minted stablecoin inside the ecosystem, then top up collateral before volatility tests the vault',
    earn: 'keep the vault open and healthy through market swings — longevity of the position is the signal',
  },
  Yield: {
    venue: 'yield vaults',
    coreA: 'deposit into the flagship vault strategy and hold the receipt position',
    coreB: 'compound the harvested yield back into the same vault instead of withdrawing it',
    earn: 'maintain a continuous deposit across strategy rotations and reporting periods',
  },
  'Yield Aggregator': {
    venue: 'aggregator vaults',
    coreA: 'deposit into two or three vaults with different underlying strategies',
    coreB: 'let the aggregator auto-compound for a full quarter rather than chasing weekly APY changes',
    earn: 'hold vault shares through rebalances so the account shows strategy-level loyalty',
  },
  'Leveraged Farming': {
    venue: 'leveraged farming positions',
    coreA: 'open a modestly leveraged farm on a liquid pair and set the leverage conservatively',
    coreB: 'rebalance the position when the health factor drifts instead of letting it liquidate',
    earn: 'run the leveraged position continuously — an unbroken, well-managed position is the footprint',
  },
  RWA: {
    venue: 'real-world asset offerings',
    coreA: 'complete onboarding and subscribe to one of its tokenised real-world offerings',
    coreB: 'hold the position through a full distribution or coupon cycle',
    earn: 'stay invested across reporting periods and take part in any holder governance or attestations',
  },
  'Risk Curators': {
    venue: 'curated vaults',
    coreA: 'allocate to a vault run by its best-known curator and read the curator’s risk disclosures',
    coreB: 'split a second allocation across a differently-curated vault to diversify curator risk',
    earn: 'keep allocations in place through curator rebalances and market stress',
  },
  'Onchain Capital Allocator': {
    venue: 'allocator vaults',
    coreA: 'deposit into the main allocator vault and review how it routes capital underneath',
    coreB: 'add to the position on a schedule rather than in a single lump sum',
    earn: 'show a steady, growing allocation history across several allocation epochs',
  },
  'Basis Trading': {
    venue: 'basis positions',
    coreA: 'fund a delta-neutral basis position with a stablecoin deposit',
    coreB: 'hold the position through several funding settlements instead of exiting at the first payout',
    earn: 'maintain the hedge continuously — duration of the neutral position is what gets measured',
  },
  Indexes: {
    venue: 'index products',
    coreA: 'buy and hold one of its index baskets through the native interface',
    coreB: 'add to the basket position on a regular schedule to build an average cost base',
    earn: 'hold the index across rebalances so the account predates any snapshot by months',
  },
  Launchpad: {
    venue: 'launch platform',
    coreA: 'complete the platform’s registration or allowlist steps well before any sale opens',
    coreB: 'take part in a launch at a modest size and hold the allocation instead of flipping it day one',
    earn: 'build a participation record across more than one launch on the platform',
  },
  Payments: {
    venue: 'payment rails',
    coreA: 'route a real payment or transfer through the protocol instead of a custodial app',
    coreB: 'keep a working balance in the account so it is used, not dormant',
    earn: 'make the account a recurring payment route — repeated genuine transfers are the signal',
  },
  Options: {
    venue: 'options vaults and order book',
    coreA: 'deposit into an options vault strategy and hold through a full expiry cycle',
    coreB: 'trade a small listed option directly to learn the book and leave order history',
    earn: 'stay in the vault across expiries; option writers reward duration over size',
  },
  'Prediction Market': {
    venue: 'prediction markets',
    coreA: 'take positions in several liquid markets on outcomes you have actually researched',
    coreB: 'provide liquidity on a market’s order book where the interface supports it',
    earn: 'build a settled-markets history — resolved positions, win or lose, show a real participant',
  },
  Synthetics: {
    venue: 'synthetic asset platform',
    coreA: 'stake or deposit collateral and mint a synthetic asset against it',
    coreB: 'trade the synthetic on the platform’s exchange to generate fee history',
    earn: 'keep the debt position open and in good standing across funding and rebalances',
  },
  Insurance: {
    venue: 'cover marketplace',
    coreA: 'buy cover on a position you genuinely hold elsewhere',
    coreB: 'stake into a cover pool to underwrite risk and earn the pool’s premiums',
    earn: 'hold cover or underwriting stakes through a full policy period without an early exit',
  },
  Farm: {
    venue: 'farm contracts',
    coreA: 'stake liquidity or a single asset into its main farm contract',
    coreB: 'harvest and restake the rewards on a weekly rhythm',
    earn: 'keep the farm position open continuously — farms reward unbroken staking time',
  },
  'Liquidity Manager': {
    venue: 'managed liquidity vaults',
    coreA: 'deposit into a managed range vault on a liquid pair',
    coreB: 'leave the position through several automatic rebalances without withdrawing',
    earn: 'show vault shares held across rebalance history rather than timed entries and exits',
  },
  Chain: {
    venue: 'native ecosystem',
    coreA: 'bridge a working balance in and use the chain’s flagship native applications',
    coreB: 'transact regularly — swaps, transfers and contract interactions spread over weeks',
    earn: 'build an ordinary active address: many small real transactions beat one large one',
  },
  'Governance Incentives': {
    venue: 'governance platform',
    coreA: 'register, delegate or lock as its governance process requires',
    coreB: 'vote on live proposals and keep a participation record',
    earn: 'vote consistently across a season of proposals — governance history is the whole product',
  },
  'Token Locker': {
    venue: 'locking contracts',
    coreA: 'lock a token or LP position for a mid-length term rather than the minimum',
    coreB: 'renew or extend one lock before it expires',
    earn: 'keep value locked continuously; locker protocols measure total locked duration',
  },
  'Crypto Card Issuer': {
    venue: 'card programme',
    coreA: 'activate the card and make it a regular spending route for everyday purchases',
    coreB: 'keep the linked account funded so spending never bounces',
    earn: 'accumulate ordinary card spend across several statement periods',
  },
  'Dual-Token Stablecoin': {
    venue: 'stablecoin system',
    coreA: 'mint or acquire its stablecoin through the native route and hold it',
    coreB: 'provide liquidity for the stablecoin on its main venue',
    earn: 'hold and use the stablecoin continuously rather than minting and dumping',
  },
  CeDeFi: {
    venue: 'earn platform',
    coreA: 'deposit into a flagship earn product and hold through a full interest period',
    coreB: 'enable every account feature — referrals, tasks and tier programmes — that the platform tracks',
    earn: 'keep the deposit and the activity streak running across interest periods',
  },
};

const FALLBACK_PLAYBOOK: Playbook = {
  venue: 'main product',
  coreA: 'deposit a working position through its primary interface',
  coreB: 'use a second core feature so the account is not a single-action address',
  earn: 'keep the position and the activity running across several weeks without going dormant',
};

function farmPlan(p: Protocol, categoryLabel: string, chain: string): string[] {
  const book = PLAYBOOKS[p.category ?? ''] ?? FALLBACK_PLAYBOOK;
  const name = p.name;
  const tvl = fmtUsd(p.tvl_usd);
  const opener = pick(p.slug, 'opener', [
    'Start small and early',
    'Begin with a test position',
    'Open with a modest deposit',
    'Start before any announcement, not after',
  ]);
  const walletNote = pick(p.slug, 'wallet', [
    'Use one consistent wallet for everything below — a scattered history across addresses is worth less than one clean record.',
    'Keep every action in a single wallet so the protocol sees one coherent participant if it ever reviews activity.',
    'Do all of this from your main wallet; splitting activity across fresh addresses dilutes the record.',
  ]);
  const watchNote = pick(p.slug, 'watch', [
    'Follow its official channels and governance forum weekly; launch programmes are usually announced to existing users first.',
    'Check its announcements and documentation every week — eligibility windows for early users tend to be short.',
    'Monitor its official blog and community calls; the first sign of a token is usually a points or season programme.',
  ]);
  return [
    `${opener}: set up a wallet on ${chain}, fund it with gas plus a working balance, and open ${name} (${categoryLabel}, ${tvl} in TVL) through its official interface. ${walletNote}`,
    `Make the first real move in ${name}'s ${book.venue} on ${chain}: ${book.coreA}. Keep the size modest but meaningful — dust positions are easy to filter out.`,
    `Deepen the position: ${book.coreB}. The point is a second, different kind of interaction with ${name}, not a repeat of the first click.`,
    `Build the record that plausibly counts: ${book.earn}. Spread the activity over weeks on ${chain} rather than compressing it into a single day.`,
    `Stay active and informed: ${watchNote} If ${name} opens a points, season or testnet programme, join it from the same wallet immediately.`,
    `Prepare for a possible launch: keep records of your positions and dates, keep the ${name} position open, and be ready to check eligibility and claim quickly if a token is announced — never pay a third party to "unlock" a claim.`,
  ];
}

// ---------------------------------------------------------------------------
// Board assembly.
// ---------------------------------------------------------------------------

export interface BoardResult {
  rows: BoardRow[];
  modelNote: string;
}

export function buildBoard(snapshot: Snapshot): BoardResult {
  const multiples = categoryMultiples(snapshot);
  const chains = chainFactors(snapshot);
  const watchlist = new Set(snapshot.watchlist);

  // Eligible protocols, plus every watchlist protocol unconditionally: the
  // watchlist is the snapshot's own vetted floor (no token recorded, not a
  // wrapped or staked product), so a heuristic above must never drop one.
  const chosen = new Map<string, Protocol>();
  for (const p of snapshot.protocols) {
    if (isEligible(p)) chosen.set(p.slug, p);
  }
  for (const p of snapshot.protocols) {
    if (watchlist.has(p.slug) && !recordsToken(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const categoryLabel = p.category ?? 'Uncategorised';
    const multiple = multiples.get(p.category ?? '') ?? multiples.get('')!;
    const growth = growthFactor(p.change_7d);
    const maturity = maturityFactor(p.listed_at, snapshot.as_of);
    const primaryChain = p.chains[0] ?? 'Unknown';
    const chain = chains.get(primaryChain) ?? 1;
    const implied = Math.max(
      1,
      Math.round(p.tvl_usd * multiple * growth * maturity * chain),
    );
    return { p, categoryLabel, multiple, growth, maturity, chain, primaryChain, implied };
  });

  // Rank by implied value; TVL and then slug break ties deterministically.
  scored.sort(
    (a, b) =>
      b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug),
  );

  const rows: BoardRow[] = scored.map((s, i) => {
    const summary =
      `${s.p.name} is a ${s.categoryLabel.toLowerCase()} protocol on ${s.primaryChain} holding ${fmtUsd(s.p.tvl_usd)} of TVL; ` +
      `at its category's median ${s.multiple.toFixed(2)}x market-cap/TVL multiple, adjusted for momentum, track record and chain depth, ` +
      `the radar implies a launch value near ${fmtUsd(s.implied)}.`;
    return {
      slug: s.p.slug,
      name: s.p.name,
      rank: i + 1,
      category: s.categoryLabel,
      chain: s.primaryChain,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      implied_value_usd: s.implied,
      category_multiple: round4(s.multiple),
      growth_factor: round4(s.growth),
      maturity_factor: round4(s.maturity),
      chain_factor: round4(s.chain),
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      on_watchlist: watchlist.has(s.p.slug),
      summary,
      farm_steps: farmPlan(s.p, s.categoryLabel, s.primaryChain),
    };
  });

  const modelNote =
    'Implied value = TVL x category median MC/TVL (tokenised peers in the same snapshot) ' +
    'x growth factor (7d TVL change, half weight, clamped 0.60-1.60) ' +
    'x maturity factor (0.75-1.00 by tracking age) x chain factor (0.85-1.15 by tokenised ecosystem depth). ' +
    'Protocols recording a token, wrapped/staked/bridged derivatives, exchange house products and ' +
    'version-marked deployments are excluded; every watchlist protocol is included.';

  return { rows, modelNote };
}
