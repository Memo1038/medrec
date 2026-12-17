// Daily job (GitHub Actions): anchor each finished day's Merkle root on the chain. Also keeps the free database awake.
import postgres from 'postgres';
import { Contract, JsonRpcProvider, Wallet } from 'ethers';
import { anchorPendingDays, type AnchorDeps } from './anchor-job.ts';
import { dayLeaves } from './anchoring.ts';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
};

const ABI = [
  'function anchor(uint32 day, bytes32 root)',
  'function roots(uint32) view returns (bytes32)',
];
const ZERO = '0x' + '0'.repeat(64);

const sql = postgres(need('SUPABASE_DB_URL'), { prepare: false, max: 1, onnotice: () => {} });
const wallet = new Wallet(need('DEPLOYER_KEY'), new JsonRpcProvider(need('AMOY_RPC_URL')));
const contract = new Contract(need('ANCHOR_ADDRESS'), ABI, wallet);

const deps: AnchorDeps = {
  leaves: (day) => dayLeaves(sql, day),
  storedRoot: async (day) => (await sql`select root from public.anchors where day = ${day}`)[0]?.root ?? null,
  chainRoot: async (day) => {
    const r: string = await contract.roots(day);
    return r === ZERO ? null : r.slice(2);
  },
  anchorOnChain: async (day, root) => {
    const tx = await contract.anchor(day, '0x' + root);
    await tx.wait(1);
    return tx.hash as string;
  },
  saveRoot: async (day, root, tx) => {
    await sql`insert into public.anchors (day, root, tx_hash) values (${day}, ${root}, ${tx}) on conflict (day) do nothing`;
  },
};

const today = Number(new Date().toISOString().slice(0, 10).replaceAll('-', ''));
const results = await anchorPendingDays(
  today,
  async () => (await sql`select distinct day from public.events where day not in (select day from public.anchors)`).map((r) => Number(r.day)),
  deps,
);
// Re-check already-anchored days too so tampering shows up as a failed run.
const anchored = (await sql`select day from public.anchors order by day`).map((r) => Number(r.day));
const rechecked = await anchorPendingDays(today, async () => anchored, deps);
await sql.end();

for (const r of [...results, ...rechecked.filter((x) => x.status !== 'already')]) console.log(JSON.stringify(r));
console.log(`done: ${results.length} new day(s), ${rechecked.length} checked`);
if ([...results, ...rechecked].some((r) => r.status === 'error' || r.status === 'mismatch')) {
  console.error('FAILED: an error or a mismatch was found (see lines above)');
  process.exit(1);
}
