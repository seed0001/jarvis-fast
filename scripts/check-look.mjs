// Live check of the screen's look (src/screen/look.js) on the real screen, read by one of Travis's subscriptions.
// Every call to the eyes-hands helper is noted: the check fails if any of them could touch the screen.
//   SUB_ORDER=codex node scripts/check-look.mjs "question"     (or SUB_ORDER=claude)
import 'dotenv/config';
import { EyesHands } from '../src/screen/eyes-hands.js';
import { look } from '../src/screen/look.js';

const EYES_ONLY = new Set(['screen', 'capture', 'foreground', 'windows', 'tree']);
const q = process.argv[2] || 'What is on the screen right now? Name each window you can see and what it shows.';
const eh = await new EyesHands().start();
const ops = [];
const call = eh.call.bind(eh);
eh.call = (op, args) => { ops.push(op); return call(op, args); };
try {
  const t0 = Date.now();
  const out = await look(eh, q);
  const touched = ops.filter((o) => !EYES_ONLY.has(o));
  console.log(out);
  console.log(`\n${touched.length ? 'FAIL' : 'PASS'} engine order ${process.env.SUB_ORDER || 'codex,claude'}: ${((Date.now() - t0) / 1000).toFixed(1)} s; helper calls: ${[...new Set(ops)].join(', ')}${touched.length ? `; TOUCHED: ${touched.join(', ')}` : ''}`);
} finally { eh.stop(); }
