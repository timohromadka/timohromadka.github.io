// Web Worker: owns the commutator index so searches never block the UI.
import { CommutatorIndex, verify } from './search.js';

let index = null;
let familiesKey = '';

self.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      const key = msg.families.slice().sort().join(',');
      if (!index || key !== familiesKey) {
        index = new CommutatorIndex(msg.families, 3);
        familiesKey = key;
      }
      self.postMessage({ type: 'ready', id: msg.id, stats: index.stats });
    } else if (msg.type === 'search') {
      const out = index.search(msg.query);
      // Safety net: re-simulate every returned algorithm from scratch.
      out.results = out.results.filter((r) => verify(r.simplified, msg.query).ok);
      self.postMessage({ type: 'results', id: msg.id, ...out });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, message: String(err && err.stack || err) });
  }
};
