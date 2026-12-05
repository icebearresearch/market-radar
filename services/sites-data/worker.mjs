// This Site remains owner-private. Sites dispatch authenticates service requests.
// Never change it to public: SQL and object access are server-to-server only.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
    if (url.pathname === '/health') {
      await env.DB.prepare('SELECT 1 AS ok').first();
      return json({ status: 'ok', service: 'market-radar-data' });
    }
    try {
      if (url.pathname === '/query' && request.method === 'POST') {
        const body = await request.text();
        if (body.length > 2_000_000) return json({ error: 'Request too large' }, 413);
        const input = JSON.parse(body);
        if (!Array.isArray(input.statements) || !input.statements.length || input.statements.length > 100) return json({ error: 'Invalid batch' }, 400);
        const statements = input.statements.map(item => {
          if (typeof item.sql !== 'string' || !/^(SELECT|INSERT|UPDATE|DELETE)\b/i.test(item.sql) || !Array.isArray(item.params) || item.params.some(p => p !== null && typeof p !== 'string' && (typeof p !== 'number' || !Number.isFinite(p)))) throw new Error('Invalid statement');
          return env.DB.prepare(item.sql).bind(...item.params);
        });
        const results = await env.DB.batch(statements);
        return json(results.map(result => result.results));
      }
      const object = url.pathname.match(/^\/objects\/([a-z0-9._-]{1,100})$/);
      if (object && request.method === 'GET') {
        const stored = await env.BUCKET.get(object[1]);
        return stored ? new Response(stored.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }) : json({ error: 'Not found' }, 404);
      }
      if (object && request.method === 'PUT') {
        const body = await request.arrayBuffer();
        if (body.byteLength > 12_000_000) return json({ error: 'Object too large' }, 413);
        await env.BUCKET.put(object[1], body);
        return json({ stored: true });
      }
      return json({ error: 'Not found' }, 404);
    } catch { return json({ error: 'Data operation failed' }, 400); }
  },
};
