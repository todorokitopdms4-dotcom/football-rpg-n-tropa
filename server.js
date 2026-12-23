import http from "node:http";
import { readFileSync } from "node:fs";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createGame, startPeriod, advance, play, setPaused, SIZES } from "./engine.js";

const { DISCORD_CLIENT_ID: ID, DISCORD_CLIENT_SECRET: SECRET, SESSION_SECRET: KEY } = process.env;
const BASE = process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000";
if (!ID || !SECRET || !KEY) throw new Error("Defina DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET e SESSION_SECRET");
const rooms = new Map(); // em memória: reiniciar o servidor apaga as partidas
const secure = BASE.startsWith("https") ? "; Secure" : "";
const mac = s => createHmac("sha256", KEY).update(s).digest("base64url");
const sign = o => { const p = Buffer.from(JSON.stringify(o)).toString("base64url"); return `${p}.${mac(p)}`; };
const cookie = (req, n) => (req.headers.cookie || "").split("; ").find(c => c.startsWith(n + "="))?.slice(n.length + 1);
const setCookie = (n, v, age) => `${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
function session(req) {
  const [p, m] = (cookie(req, "s") || "").split(".");
  if (!p || !m || m.length !== mac(p).length || !timingSafeEqual(Buffer.from(m), Buffer.from(mac(p)))) return null;
  const u = JSON.parse(Buffer.from(p, "base64url"));
  return u.exp > Date.now() ? u : null;
}
const send = (res, code, body, headers = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
const redirect = (res, to, cookies = []) => { res.writeHead(302, { Location: to, "Set-Cookie": cookies }); res.end(); };

function view(r, uid) {
  const g = r.game, m = g.match;
  return { code: r.code, size: r.size, owner: r.owner === uid, me: uid, seats: r.seats, players: g.players, ball: g.ball,
    actor: g.actor, step: g.step, action: g.pending?.type, score: g.score, events: g.events, phase: m.phase, paused: m.paused,
    elapsed: m.elapsed, turnId: m.turn?.id, left: m.turn ? m.turn.deadline - m.updatedAt : 0 };
}
const push = r => { for (const c of r.clients) c.res.write(`data: ${JSON.stringify(view(r, c.uid))}\n\n`); };

async function login(req, res, url) {
  const back = `${BASE}/auth/callback`;
  if (url.pathname === "/auth/discord") {
    const state = randomBytes(16).toString("hex");
    const q = new URLSearchParams({ client_id: ID, redirect_uri: back, response_type: "code", scope: "identify", state });
    return redirect(res, `https://discord.com/oauth2/authorize?${q}`, [setCookie("st", state, 600)]);
  }
  const code = url.searchParams.get("code"), state = url.searchParams.get("state");
  if (!code || !state || state !== cookie(req, "st")) return send(res, 400, { error: "Login inválido. Volte e tente de novo." });
  const t = await fetch("https://discord.com/api/oauth2/token", { method: "POST",
    body: new URLSearchParams({ client_id: ID, client_secret: SECRET, grant_type: "authorization_code", code, redirect_uri: back }) });
  if (!t.ok) return send(res, 502, { error: "O Discord recusou o login." });
  const me = await fetch("https://discord.com/api/users/@me", { headers: { Authorization: `Bearer ${(await t.json()).access_token}` } });
  if (!me.ok) return send(res, 502, { error: "Não foi possível ler o perfil." });
  const u = await me.json();
  const avatar = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`
    : `https://cdn.discordapp.com/embed/avatars/${(BigInt(u.id) >> 22n) % 6n}.png`;
  const s = sign({ uid: u.id, name: u.global_name || u.username, avatar, exp: Date.now() + 7 * 864e5 });
  redirect(res, "/", [setCookie("s", s, 604800), setCookie("st", "", 0)]);
}

function command(u, b) {
  if (b.type === "create") {
    if (!SIZES.includes(b.size)) throw new Error("Formato inválido");
    if (rooms.size >= 50) throw new Error("Limite de salas atingido");
    const code = randomBytes(3).toString("hex").toUpperCase();
    rooms.set(code, { code, size: b.size, owner: u.uid, seats: {}, clients: new Set(), game: createGame(b.size), used: Date.now() });
    return { code };
  }
  const r = rooms.get(b.code);
  if (!r) throw new Error("Sala não encontrada");
  const g = r.game, m = g.match, now = Date.now();
  r.used = now;
  if (b.type === "seat") {
    if (m.phase !== "NOT_STARTED") throw new Error("A partida já começou");
    if (!g.players.some(p => p.id === b.seat) || (r.seats[b.seat] && r.seats[b.seat].uid !== u.uid)) throw new Error("Vaga indisponível");
    for (const k in r.seats) if (r.seats[k].uid === u.uid) delete r.seats[k];
    r.seats[b.seat] = { uid: u.uid, name: u.name, avatar: u.avatar };
  } else if (b.type === "act") {
    if (r.seats[g.actor]?.uid !== u.uid) throw new Error("Não é o seu turno");
    r.game = play(g, g.actor, b.turnId, { type: b.action, sector: b.sector, target: b.target }, now);
  } else {
    if (r.owner !== u.uid) throw new Error("Só quem criou a sala pode fazer isso");
    if (b.type === "start") {
      if (Object.keys(r.seats).length < r.size * 2) throw new Error("Ainda há vagas livres");
      r.game = advance(startPeriod(g, now), now);
    } else if (b.type === "pause") r.game = { ...g, match: setPaused(m, !m.paused, now) };
    else throw new Error("Comando inválido");
  }
  push(r);
  return {};
}

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE);
    if (url.pathname.startsWith("/auth/")) return await login(req, res, url);
    if (url.pathname === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(readFileSync(new URL("./index.html", import.meta.url))); }
    const u = session(req);
    if (!u) return send(res, 401, { error: "Entre com o Discord" });
    if (url.pathname === "/api/me") return send(res, 200, { name: u.name });
    if (url.pathname === "/api/events") {
      const r = rooms.get(url.searchParams.get("code"));
      if (!r) return send(res, 404, { error: "Sala não encontrada" });
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const c = { res, uid: u.uid };
      r.clients.add(c); req.on("close", () => r.clients.delete(c));
      return push(r);
    }
    if (url.pathname === "/api/cmd" && req.method === "POST") {
      if (req.headers.origin !== new URL(BASE).origin) return send(res, 403, { error: "Origem recusada" });
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (raw.length > 2000) return send(res, 413, { error: "Grande demais" }); }
      return send(res, 200, command(u, JSON.parse(raw)));
    }
    send(res, 404, { error: "Não encontrado" });
  } catch (e) { send(res, 400, { error: e.message }); }
});

setInterval(() => {
  for (const r of rooms.values()) {
    r.game = advance(r.game, Date.now());
    push(r);
    if (!r.clients.size && Date.now() - r.used > 36e5) rooms.delete(r.code);
  }
}, 500).unref();
server.listen(process.env.PORT || 3000);
