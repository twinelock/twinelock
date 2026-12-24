// The public node says "too many requests" for a moment now and then, and this machine shares its address with other sites.
// Waiting a few seconds and asking again is enough. Any other error goes straight back to the caller.
export const BUSY = /too many requests|rate limit/i;
export function createCall(url, { waits = [1500, 3000, 6000], timeout = 15_000 } = {}) {
  const once = async (method, params) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeout) });
    const j = await r.json().catch(() => ({})), said = j.error?.message;
    if (r.ok && !j.error && 'result' in j) return j.result;
    const busy = r.status === 429 || BUSY.test(said ?? '');
    throw Object.assign(new Error(said?.slice(0, 120) ?? 'rpc ' + r.status), { busy, refused: r.ok && !!j.error && !busy }); // refused: it answered, and the answer is no
  };
  return async (method, params) => { for (let i = 0; ; i++) try { return await once(method, params); } catch (e) { if (!e.busy || i >= waits.length) throw e; await new Promise((k) => setTimeout(k, waits[i] * (0.8 + Math.random() * 0.4))); } };
}
