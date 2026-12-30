import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_LIMIT = 10;     // tope de juegos por persona en la ruleta
const MAX_PLAYERS = 30;

const clean = (t, n) => String(t ?? '').trim().slice(0, n);
const shuffle = a => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const fail = (status, error) => Object.assign(new Error(error), { status });

/** query(texto, parametros) => filas. Se inyecta para poder probar sin Neon. */
export async function handle(query, body) {
  const action = String(body?.action ?? '');
  const id = clean(body?.id, 64);
  if (id.length < 16) throw fail(400, 'Identificador no válido');
  let code = clean(body?.code, 4).toUpperCase();

  if (action === 'create') {
    const name = clean(body.name, 20) || 'Sin nombre';
    await query(`DELETE FROM rooms WHERE created_at < now() - interval '1 day'`, []);
    for (let i = 0; i < 5; i++) {
      code = Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      const made = await query(
        `INSERT INTO rooms (code, host_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING code`, [code, id]);
      if (made.length) {
        await query(`INSERT INTO players (code, id, name) VALUES ($1, $2, $3)`, [code, id, name]);
        return view(query, code, id);
      }
    }
    throw fail(500, 'No se pudo crear la sala');
  }

  const [room] = await query(`SELECT * FROM rooms WHERE code = $1`, [code]);
  if (!room) throw fail(404, 'No encuentro la sala ' + code);

  if (action === 'join') {
    const [{ n }] = await query(`SELECT count(*)::int AS n FROM players WHERE code = $1 AND id <> $2`, [code, id]);
    if (n >= MAX_PLAYERS) throw fail(409, 'La sala está llena');
    await query(
      `INSERT INTO players (code, id, name) VALUES ($1, $2, $3)
       ON CONFLICT (code, id) DO UPDATE SET name = excluded.name, seen = now()`,
      [code, id, clean(body.name, 20) || 'Sin nombre']);
    return view(query, code, id);
  }

  const touched = await query(
    `UPDATE players SET seen = now() WHERE code = $1 AND id = $2 RETURNING id`, [code, id]);
  if (!touched.length) throw fail(403, 'No estás en esta sala');

  const onlyHost = () => { if (room.host_id !== id) throw fail(403, 'Solo el anfitrión puede hacer eso'); };

  if (action === 'add') {
    const game = clean(body.game, 40);
    if (game) {
      // Una sola sentencia: varios pueden escribir a la vez sin pisarse
      await query(
        `UPDATE players p SET games = CASE
           WHEN r.mode = 'swap' OR r.max_games = 1 THEN ARRAY[$3::text]
           WHEN cardinality(p.games) < r.max_games THEN array_append(p.games, $3::text)
           ELSE p.games END
         FROM rooms r
         WHERE r.code = p.code AND r.result IS NULL AND p.code = $1 AND p.id = $2`,
        [code, id, game]);
    }
  } else if (action === 'remove') {
    const i = Number(body.index);
    if (Number.isInteger(i) && i >= 0 && i < MAX_LIMIT && !room.result) {
      await query(
        `UPDATE players SET games = games[1:$3::int] || games[$3::int + 2:] WHERE code = $1 AND id = $2`,
        [code, id, i]);
    }
  } else if (action === 'mode') {
    onlyHost();
    const mode = body.mode === 'wheel' ? 'wheel' : 'swap';
    await query(`UPDATE rooms SET mode = $2 WHERE code = $1 AND result IS NULL`, [code, mode]);
    if (mode === 'swap') await query(`UPDATE players SET games = games[1:1] WHERE code = $1`, [code]);
  } else if (action === 'limit') {
    onlyHost();
    const max = Number(body.max);
    if (Number.isInteger(max) && max >= 1 && max <= MAX_LIMIT && !room.result) {
      await query(`UPDATE rooms SET max_games = $2 WHERE code = $1`, [code, max]);
      // Si baja el límite, a cada quien le quedan sus primeros juegos
      await query(`UPDATE players SET games = games[1:$2::int] WHERE code = $1`, [code, max]);
    }
  } else if (action === 'draw') {
    onlyHost();
    if (!room.result) await draw(query, room);
  } else if (action === 'again') {
    onlyHost();
    await query(`UPDATE rooms SET result = NULL WHERE code = $1`, [code]);
    await query(`UPDATE players SET games = '{}' WHERE code = $1`, [code]);
  } else if (action !== 'state') {
    throw fail(400, 'Acción desconocida');
  }

  return view(query, code, id);
}

async function draw(query, room) {
  const ready = await query(
    `SELECT seq, name, games FROM players WHERE code = $1 AND cardinality(games) > 0 ORDER BY seq`, [room.code]);
  let result;
  if (room.mode === 'swap') {
    if (ready.length < 2) return;
    // Permutación donde nadie recibe su propio juego
    let order;
    do { order = shuffle(ready.map((_, i) => i)); } while (order.some((v, i) => v === i));
    result = { mode: 'swap', pairs: ready.map((p, i) => ({
      seq: p.seq, name: p.name, game: ready[order[i]].games[0], by: ready[order[i]].name })) };
  } else {
    const items = shuffle(ready.flatMap(p => p.games));
    if (items.length < 2) return;
    result = { mode: 'wheel', items, win: randomInt(items.length) };
  }
  result.n = room.draws + 1;
  await query(
    `UPDATE rooms SET result = $2::jsonb, draws = draws + 1 WHERE code = $1 AND result IS NULL`,
    [room.code, JSON.stringify(result)]);
}

// Cada quien recibe solo sus juegos y nunca los identificadores de otros
async function view(query, code, id) {
  const [room] = await query(`SELECT * FROM rooms WHERE code = $1`, [code]);
  const rows = await query(
    `SELECT id, seq, name, games, seen > now() - interval '10 seconds' AS online
     FROM players WHERE code = $1 ORDER BY seq`, [code]);
  const me = rows.find(p => p.id === id);
  return {
    code, mode: room.mode, max: room.max_games, result: room.result,
    host: room.host_id === id,
    me: me?.seq, mine: me?.games ?? [],
    players: rows.map(p => ({ seq: p.seq, name: p.name, n: p.games.length, online: p.online }))
  };
}
