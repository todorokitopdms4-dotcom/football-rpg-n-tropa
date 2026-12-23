/** Setor (1-18) a partir de coordenadas normalizadas (GDD 6.8). */
export function sectorOf(x        , y        )         {
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new RangeError("coordenada inválida");
  const col = Math.min(Math.floor(x * 6), 5);
  const row = Math.min(Math.floor(y * 3), 2);
  return col * 3 + row + 1;
}

export const HALF_MS = 20 * 60_000; // tempo corrido, por etapa
export const TURN_MS = 10_000;

                                                                                         
                                                                      
                        
               
                                              
                                                              
                  
                    
                    
                     
                                                            
 

export const createMatch = ()        =>
  ({ phase: "NOT_STARTED", elapsed: 0, updatedAt: 0, paused: false, turn: null, nextTurnId: 1, log: [] });

const playing = (m       ) => m.phase === "FIRST_HALF" || m.phase === "SECOND_HALF";

function closeTurn(m       , action        )        {
  const t = m.turn ;
  return { ...m, turn: null, log: [...m.log, { turnId: t.id, userId: t.userId, action }] };
}

/** Avança o relógio até `now` (relógio do servidor). */
export function tick(m       , now        )        {
  if (now <= m.updatedAt) return m;
  if (!playing(m) || m.paused) return { ...m, updatedAt: now };
  const end = m.updatedAt + (HALF_MS - m.elapsed);
  const at = Math.min(now, end);
  let s        = { ...m, elapsed: m.elapsed + (at - m.updatedAt), updatedAt: now };
  if (s.turn && s.turn.deadline <= at) s = closeTurn(s, "MANTER_POSICAO");
  if (now >= end) {
    if (s.turn) s = closeTurn(s, "CANCELADO_FIM_DO_TEMPO");
    s = { ...s, phase: s.phase === "FIRST_HALF" ? "HALF_TIME" : "ENDED" };
  }
  return s;
}

export function startHalf(m       , now        )        {
  const s = tick(m, now);
  if (s.phase !== "NOT_STARTED" && s.phase !== "HALF_TIME") throw new Error("não é possível iniciar");
  return { ...s, phase: s.phase === "NOT_STARTED" ? "FIRST_HALF" : "SECOND_HALF", elapsed: 0, paused: false };
}

export function openTurn(m       , userId        , now        )        {
  const s = tick(m, now);
  if (!playing(s) || s.paused) throw new Error("partida não está em andamento");
  if (s.turn) throw new Error("já existe um turno aberto");
  const t = s.updatedAt;
  return { ...s, turn: { id: s.nextTurnId, userId, deadline: t + TURN_MS }, nextTurnId: s.nextTurnId + 1 };
}

export function submit(m       , userId        , turnId        , action        , now        ) 
                                {
  const s = tick(m, now);
  if (s.paused || !s.turn || s.turn.id !== turnId || s.turn.userId !== userId) return { match: s, ok: false };
  return { match: closeTurn(s, action), ok: true };
}

export function setPaused(m       , paused         , now        )        {
  const s = tick(m, now);
  if (!playing(s) || s.paused === paused) return s;
  if (paused) return { ...s, paused, pausedAt: s.updatedAt };
  return { ...s, paused, turn: s.turn && { ...s.turn, deadline: s.turn.deadline + (s.updatedAt - s.pausedAt ) }, pausedAt: undefined };
}




                             
                                                                               
                                                   
                                                                                                                                    
                       
                                                                                         
                                                                                                   
 

const LINE                     = [[1, 2], [2, 4], [3, 6], [5, 7], [8, 5], [7, 9], [9, 8]];
const mirror = (s        ) => (5 - Math.floor((s - 1) / 3)) * 3 + ((s - 1) % 3) + 1;
export const SIZES = [2, 3, 4, 5, 7];
const FORMATIONS                           = { 2: [1, 9], 3: [1, 5, 9], 4: [1, 2, 3, 9], 5: [1, 2, 3, 8, 9], 7: [1, 2, 3, 5, 8, 7, 9] };
const lineup = (kick      , size        )           => (["A", "B"]         ).flatMap(team =>
  LINE.filter(([num]) => FORMATIONS[size].includes(num)).map(([num, s]) => {
    const own = num === 9 && team !== kick ? 5 : s;
    return { id: team + num, team, num, sector: team === "A" ? own : mirror(own) };
  }));

const by = (g      , id        ) => g.players.find(p => p.id === id) ;
const name = (p        ) => `${p.team === "A" ? "Azul" : "Vermelho"} ${p.num}`;
const say = (g      , t        )       => ({ ...g, events: [t, ...g.events].slice(0, 6) });
const kickoff = (g      , t      )       =>
  ({ ...g, players: lineup(t, g.size), ball: t + 9, actor: t + 9, step: "PORTADOR", pending: null });

export const createGame = (size = 7)       => kickoff({ size, match: createMatch(), score: { A: 0, B: 0 }, rot: { A: 0, B: 0 }, events: [] }                   , "A");

export function startPeriod(g      , now        )       {
  const match = startHalf(g.match, now);
  return kickoff({ ...g, match }, match.phase === "FIRST_HALF" ? "A" : "B");
}

const pos = (s        ) => [Math.floor((s - 1) / 3), (s - 1) % 3];
function nearestOpponent(g      )         {
  const c = by(g, g.ball), [x, y] = pos(c.sector);
  const d = (p        ) => { const [a, b] = pos(p.sector); return Math.hypot(a - x, b - y); };
  return g.players.filter(p => p.team !== c.team).sort((a, b) => d(a) - d(b))[0];
}
const validSector = (s         ) => Number.isInteger(s) && s  >= 1 && s  <= 18;

export function isValid(g      , c        )          {
  if (g.step === "REACAO") return c.type === "REAGIR" || c.type === "MANTER";
  if (c.type === "MANTER") return true;
  if (g.step === "APOIO") return c.type === "MOVER" && validSector(c.sector);
  if (c.type === "CHUTAR") return true;
  if (c.type === "CONDUZIR") return validSector(c.sector);
  const t = g.players.find(p => p.id === c.target);
  return c.type === "PASSAR" && !!t && t.id !== g.ball && t.team === by(g, g.ball).team;
}

// Probabilidades PROVISÓRIAS: ainda não usam atributos.
function resolve(g      , reacted         , rng              )       {
  const act = g.pending , c = by(g, g.ball), d = by(g, g.actor);
  const lose = (t        , to = d.id) => say({ ...g, ball: to }, t);
  if (act.type === "PASSAR") {
    if (reacted && rng() < 0.35) return lose(`${name(d)} interceptou o passe`);
    const t = by(g, act.target );
    return say({ ...g, ball: t.id }, `${name(c)} passou para ${name(t)}`);
  }
  if (act.type === "CONDUZIR") {
    if (reacted && rng() < 0.5) return lose(`${name(d)} desarmou ${name(c)}`);
    return say({ ...g, players: g.players.map(p => p.id === c.id ? { ...p, sector: act.sector  } : p) }, `${name(c)} conduziu ao setor ${act.sector}`);
  }
  if (act.type === "CHUTAR") {
    if (reacted && rng() < 0.4) return lose(`${name(d)} bloqueou o chute`);
    const col = pos(c.sector)[0], dist = c.team === "A" ? 5 - col : col;
    const other       = c.team === "A" ? "B" : "A";
    if (rng() < [0.5, 0.3, 0.1, 0.03, 0.01, 0.01][dist]) {
      const score = { ...g.score, [c.team]: g.score[c.team] + 1 };
      return say(kickoff({ ...g, score }, other), `GOL de ${name(c)}!`);
    }
    return lose(`${name(c)} chutou e não marcou`, other + 1);
  }
  return say(g, `${name(c)} segurou a bola`);
}

function step(g      , choice        , rng              )       {
  if (g.step === "PORTADOR") return { ...g, pending: choice, step: "REACAO", actor: nearestOpponent(g).id };
  if (g.step === "REACAO") {
    const r = resolve(g, choice.type === "REAGIR", rng);
    if (r.pending === null) return r; // gol: nova saída de bola
    const team = by(r, r.ball).team;
    const others = r.players.filter(p => p.team === team && p.id !== r.ball);
    const line = others.filter(p => p.num !== 1), mates = line.length ? line : others;
    return { ...r, pending: null, step: "APOIO", actor: mates[r.rot[team] % mates.length].id, rot: { ...r.rot, [team]: r.rot[team] + 1 } };
  }
  const players = choice.type === "MOVER" ? g.players.map(p => p.id === g.actor ? { ...p, sector: choice.sector  } : p) : g.players;
  return { ...g, players, step: "PORTADOR", actor: g.ball };
}

/** Avança o relógio; prazo estourado vira "manter". Abre o próximo turno. */
export function advance(g      , now        , rng               = Math.random)       {
  const had = g.match.turn;
  let s = { ...g, match: tick(g.match, now) };
  const live = s.match.phase === "FIRST_HALF" || s.match.phase === "SECOND_HALF";
  if (!live || s.match.paused) return s;
  if (had && !s.match.turn) s = step(s, { type: "MANTER" }, rng);
  if (!s.match.turn) s = { ...s, match: openTurn(s.match, s.actor, now) };
  return s;
}

export function play(g      , actor        , turnId        , c        , now        , rng               = Math.random)       {
  const s = advance(g, now, rng);
  if (actor !== s.actor || !isValid(s, c)) return s;
  const r = submit(s.match, actor, turnId, c.type, now);
  return r.ok ? advance(step({ ...s, match: r.match }, c, rng), now, rng) : s;
}

