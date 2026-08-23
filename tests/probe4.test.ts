import { test } from 'vitest';
import { resolveBuffer } from '../src/ime/fst';
import { RuqaaShaper } from '../src/otl/shaper';
import { fontBytes, oracleShape, oracleShapeLazy } from './helpers/oracle';

const shaper = RuqaaShaper.fromBytes(fontBytes());

const engine = (text: string, committed: boolean) => {
  const forms = resolveBuffer([...text], committed).map((t) => t.form);
  return shaper.shape(text, forms).map((g) => ({ g: g.gid, cl: g.cluster, ax: g.xAdvance, dx: g.xOffset, dy: g.yOffset }));
};

test('a) engine lazy == HarfBuzz+ZWJ for the lam word?', async () => {
  const text = 'د' + 'ل'.repeat(14);
  const mine = engine(text, false);
  const hb = await oracleShapeLazy(text);
  const match = JSON.stringify(mine) === JSON.stringify(hb);
  console.log(`\nengine==oracle(lazy) for "${text}": ${match}`);
  if (!match) {
    console.log('engine:', JSON.stringify(mine.slice(-3)));
    console.log('oracle:', JSON.stringify(hb.slice(-3)));
  }
});

test('b) does the SEALED dal move as lams are typed?', () => {
  console.log('\nsealed dal position across appends (lazy):');
  for (const n of [1, 2, 3, 4]) {
    const run = engine('د' + 'ل'.repeat(n), false);
    const dal = run.find((e) => e.cl === 0)!;
    console.log(`  د + ${n} lam: dal ax=${dal.ax} dx=${dal.dx}`);
  }
});

test('c) committed frames: does HarfBuzz ever pair deep tuck with flat lams?', () => {
  console.log('\ncommitted dal + lam-run elevation by closing letter:');
  for (const text of ['دللل', 'دللك', 'دللب', 'دللم', 'دللو']) {
    const run = engine(text, true);
    const dal = run.find((e) => e.cl === 0)!;
    const lam1 = run.find((e) => e.cl === 1)!;
    console.log(`  "${text}": dal dx=${dal.dx}  lam#1 dy=${lam1.dy}`);
  }
});

test('d) seal-segmented lazy composition', () => {
  // 'د' shaped alone (committed isol) + 'للل…' shaped alone (lazy) — what the
  // renderer would show if seals were shaping boundaries while molten.
  const dalAlone = engine('د', true);
  const lamsAlone = engine('ل'.repeat(14), false);
  console.log(`\nsegmented: dal alone ax=${dalAlone[0]!.ax} dx=${dalAlone[0]!.dx}`);
  console.log(`segmented: lam#1 (init) ax=${lamsAlone[lamsAlone.length - 1]!.ax} dy=${lamsAlone[lamsAlone.length - 1]!.dy}`);
  const single = engine('د' + 'ل'.repeat(14), false);
  const dalIn = single.find((e) => e.cl === 0)!;
  console.log(`single-run lazy (today): dal ax=${dalIn.ax} dx=${dalIn.dx}`);
  console.log(`→ horizontal breathing gained by segmentation: ${dalAlone[0]!.ax - dalAlone[0]!.dx - (dalIn.ax - dalIn.dx) + (dalIn.dx - dalAlone[0]!.dx) === 0 ? '' : ''}${(dalAlone[0]!.ax - dalIn.ax) + (dalIn.dx - dalAlone[0]!.dx) * -1} … see values above`);
});
