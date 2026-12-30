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
// "Sebastián", "sebastian " y "SEBASTIAN" son la misma persona
const nameKey = n => n.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ');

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
        await query(`INSERT INTO players (code, id, name, name_key) VALUES ($1, $2, $3, $4)`,
          [code, id, name, nameKey(name)]);
        return view(query, code, id);
      }
    }
    throw fail(500, 'No se pudo crear la sala');
  }

  const [room] = await query(`SELECT * FROM rooms WHERE code = $1`, [code]);
  if (!room) throw fail(404, 'No encuentro la sala ' + code);

  if (action === 'join') {
    await join(query, room, id, clean(body.name, 20) || 'Sin nombre');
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
  } else if (action === 'respin') {
    onlyHost();
    if (room.result) await draw(query, room);
  } else if (action === 'tier') {
    onlyHost();
    if (room.mode === 'wheel') await draw(query, room, true);
  } else if (action === 'again') {
    onlyHost();
    await query(`UPDATE rooms SET result = NULL WHERE code = $1`, [code]);
  } else if (action !== 'state') {
    throw fail(400, 'Acción desconocida');
  }

  return view(query, code, id);
}

// Un nombre por sala: si quien lo tenía está desconectado, se recupera su lugar
async function join(query, room, id, name) {
  const { code } = room;
  const key = nameKey(name);
  const rows = await query(
    `SELECT id, name, games, seen, seen > now() - interval '10 seconds' AS online
     FROM players WHERE code = $1`, [code]);
  const mine = rows.find(p => p.id === id);
  const same = rows.filter(p => p.id !== id && nameKey(p.name) === key);
  const taken = fail(409, 'Ya hay alguien conectado como ' + name + '. Si eres tú, espera 10 segundos e intenta de nuevo.');
  if (!mine && same.some(p => p.online)) throw taken;

  if (mine) {
    if (nameKey(mine.name) !== key && same.length) throw taken;
    await query(`UPDATE players SET name = $3, name_key = $4, seen = now() WHERE code = $1 AND id = $2`,
      [code, id, name, nameKey(mine.name) === key && same.length ? null : key]);
  } else if (same.length) {
    // Si había repetidos, se conserva el que tiene juegos y es el más reciente
    const [keep, ...rest] = same.sort((a, b) => b.games.length - a.games.length || new Date(b.seen) - new Date(a.seen));
    for (const p of rest.filter(p => !p.games.length)) {
      await query(`DELETE FROM players WHERE code = $1 AND id = $2`, [code, p.id]);
    }
    await query(`UPDATE players SET id = $3, name_key = $4, seen = now() WHERE code = $1 AND id = $2`,
      [code, keep.id, id, key]);
    if (same.some(p => p.id === room.host_id)) {
      await query(`UPDATE rooms SET host_id = $2 WHERE code = $1`, [code, id]);
    }
  } else {
    if (rows.length >= MAX_PLAYERS) throw fail(409, 'La sala está llena');
    const made = await query(
      `INSERT INTO players (code, id, name, name_key) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING RETURNING id`, [code, id, name, key]);
    if (!made.length) throw taken;
  }
}

async function draw(query, room, tier = false) {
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
    // Tierlist: orden en que van saliendo, decidido aquí para que todos vean lo mismo
    result = tier
      ? { mode: 'tier', items, order: shuffle(items.map((_, i) => i)) }
      : { mode: 'wheel', items, win: randomInt(items.length) };
  }
  result.n = room.draws + 1;
  await query(
    `UPDATE rooms SET result = $2::jsonb, draws = draws + 1 WHERE code = $1 AND draws = $3`,
    [room.code, JSON.stringify(result), room.draws]);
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
