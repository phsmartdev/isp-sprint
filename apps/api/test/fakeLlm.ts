/**
 * OpenAI e Anthropic SIMULADOS (testes): mesmos caminhos e formatos das APIs oficiais
 * (/v1/chat/completions com usage.prompt_tokens; /v1/messages com usage.input_tokens). Nunca use em produção.
 */
import { createServer, type Server } from 'node:http';

export async function startFakeLlm() {
  const calls: { path: string; body: any; headers: Record<string, unknown> }[] = [];
  const fail: { openai: number[]; anthropic: number[] } = { openai: [], anthropic: [] };
  let reply = '{"status":"completed","findings":["ok"],"requires_human_validation":true}';
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ path: req.url ?? '', body, headers: req.headers });
      const send = (code: number, v: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
      if (req.url === '/v1/chat/completions') {
        if (req.headers.authorization !== 'Bearer sk-teste') return send(401, { error: { message: 'Incorrect API key provided' } });
        const f = fail.openai.shift(); if (f) return send(f, { error: { message: `falha simulada ${f}` } });
        return send(200, { id: 'x', choices: [{ message: { role: 'assistant', content: reply } }], usage: { prompt_tokens: 1200, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 200 } } });
      }
      if (req.url === '/v1/messages') {
        if (req.headers['x-api-key'] !== 'sk-ant-teste' || req.headers['anthropic-version'] !== '2023-06-01') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
        const f = fail.anthropic.shift(); if (f) return send(f, { type: 'error', error: { type: 'overloaded_error', message: `falha simulada ${f}` } });
        return send(200, { id: 'msg', type: 'message', role: 'assistant', content: [{ type: 'text', text: reply }], usage: { input_tokens: 900, output_tokens: 250, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 } });
      }
      send(404, { error: { message: 'not found' } });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, calls, fail, setReply: (t: string) => { reply = t; }, close: () => new Promise<void>((r) => server.close(() => r())) };
}
