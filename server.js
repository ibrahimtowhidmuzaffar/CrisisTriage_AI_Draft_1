// CrisisTriage AI - minimal server. No dependencies. Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load .env (key stays on the server, never sent to the browser)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const PORT = process.env.PORT || 3000;
const KEY = process.env.NEBIUS_API_KEY;
const MODEL = process.env.NEBIUS_MODEL || 'Qwen/Qwen3-30B-A3B-Instruct-2507';
const DB_FILE = path.join(__dirname, 'board.json');

const TYPES = ['Rescue', 'Supply Offer', 'Shelter', 'Medical'];
const URGENCIES = ['Critical', 'High', 'Medium'];

let board = [];
try { board = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch {}
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(board, null, 2));

const SYSTEM_PROMPT = `You extract flood emergency reports from messy messages (English, Malay or mixed).
A message may hold several separate reports. Return ONLY a JSON array. Each item has:
- "type": one of "Rescue","Supply Offer","Shelter","Medical"
- "urgency": one of "Critical","High","Medium"
- "location": text as written, or "unknown"
- "people_count": a number, or null if not stated
- "needed_action": one short plain sentence
- "unverified": array of field names you are unsure about (e.g. ["location"])
Rules: never invent details; use "unknown"/null and list the field in "unverified".
Urgency: Critical = people trapped, rising water, children/elderly in danger, or a medical emergency. High = stranded but not in immediate danger, or urgent shortage. Medium = everything else (including most supply offers).`;

async function extractWithAI(text) {
  if (!KEY) throw new Error('No NEBIUS_API_KEY');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch('https://api.tokenfactory.nebius.com/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL, temperature: 0, max_tokens: 800,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: text }],
      }),
    });
    if (!r.ok) throw new Error('AI status ' + r.status);
    const j = await r.json();
    let out = j.choices[0].message.content.trim().replace(/^```(?:json)?|```$/gm, '').trim();
    const arr = JSON.parse(out);
    return Array.isArray(arr) ? arr : [arr];
  } finally { clearTimeout(timer); }
}

// Rough keyword fallback so the demo never dies if the AI is unreachable
function extractFallback(text) {
  const t = text.toLowerCase();
  const num = (t.match(/(\d+)\s*(orang|people|persons|elderly|kids|children|warga)?/) || [])[1];
  let type = 'Rescue';
  if (/(have|ada|offer|donat|available|bottles|food|makanan)/.test(t) && !/(trapped|stuck|need|tolong|help)/.test(t)) type = 'Supply Offer';
  else if (/(shelter|masjid|surau|evacuat|pusat pemindahan)/.test(t) && /(open|space|available|buka)/.test(t)) type = 'Shelter';
  else if (/(injur|medic|sick|bleeding|ubat|insulin|pregnan|asthma)/.test(t)) type = 'Medical';
  const critical = /(trapped|stuck|elderly|baby|child|drown|rising|kritikal|terperangkap|emergency)/.test(t);
  const loc = (text.match(/(?:at|di|near)\s+([A-Z][^,.;\n]{2,40})/) || [])[1];
  return [{
    type, urgency: critical ? 'Critical' : type === 'Supply Offer' ? 'Medium' : 'High',
    location: loc || 'unknown', people_count: num ? Number(num) : null,
    needed_action: text.slice(0, 100), unverified: ['location', 'people_count'],
  }];
}

function clean(item, original, source) {
  return {
    id: crypto.randomUUID(),
    type: TYPES.includes(item.type) ? item.type : 'Rescue',
    urgency: URGENCIES.includes(item.urgency) ? item.urgency : 'High',
    location: String(item.location || 'unknown').slice(0, 120),
    peopleCount: Number.isFinite(Number(item.people_count)) && item.people_count !== null ? Number(item.people_count) : null,
    neededAction: String(item.needed_action || '').slice(0, 200),
    unverified: Array.isArray(item.unverified) ? item.unverified.map(String).slice(0, 6) : [],
    original: original.slice(0, 1000),
    source, // 'ai' or 'fallback'
    claimedBy: null, claimedAt: null, resolved: false,
    createdAt: new Date().toISOString(),
  };
}

const readBody = (req) => new Promise((res, rej) => {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 20000) { rej(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch (e) { rej(e); } });
});
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    }
    if (req.method === 'GET' && url.pathname === '/api/board') return send(res, 200, board);

    if (req.method === 'POST' && url.pathname === '/api/triage') {
      const { text } = await readBody(req);
      if (!text || !String(text).trim()) return send(res, 400, { error: 'Please paste a message first.' });
      const msg = String(text).trim().slice(0, 4000);
      let items, source = 'ai';
      try { items = await extractWithAI(msg); }
      catch (e) { console.log('AI failed, using fallback:', e.message); items = extractFallback(msg); source = 'fallback'; }
      const cards = items.slice(0, 10).map((i) => clean(i, msg, source));
      board.push(...cards); save();
      return send(res, 200, { added: cards, source });
    }

    if (req.method === 'POST' && url.pathname === '/api/claim') {
      const { id, name } = await readBody(req);
      const card = board.find((c) => c.id === id);
      if (!card) return send(res, 404, { error: 'Card not found.' });
      if (!name || !String(name).trim()) return send(res, 400, { error: 'Enter your name or team.' });
      if (card.claimedBy) return send(res, 409, { error: `Already claimed by ${card.claimedBy}.` });
      card.claimedBy = String(name).trim().slice(0, 60); card.claimedAt = new Date().toISOString(); save();
      return send(res, 200, card);
    }
    if (req.method === 'POST' && url.pathname === '/api/release') {
      const { id } = await readBody(req);
      const card = board.find((c) => c.id === id);
      if (!card) return send(res, 404, { error: 'Card not found.' });
      card.claimedBy = null; card.claimedAt = null; save();
      return send(res, 200, card);
    }
    if (req.method === 'POST' && url.pathname === '/api/resolve') {
      const { id } = await readBody(req);
      const card = board.find((c) => c.id === id);
      if (!card) return send(res, 404, { error: 'Card not found.' });
      card.resolved = !card.resolved; save();
      return send(res, 200, card);
    }
    if (req.method === 'POST' && url.pathname === '/api/clear') { board = []; save(); return send(res, 200, []); }

    send(res, 404, { error: 'Not found' });
  } catch (e) { send(res, 500, { error: 'Server error' }); }
});

server.listen(PORT, () => console.log(`CrisisTriage AI running at http://localhost:${PORT}  (AI key ${KEY ? 'loaded' : 'MISSING'})`));
