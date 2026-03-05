import http from 'http';
import { readFile } from 'fs/promises';
import { extname, join } from 'path';

const PORT = process.env.PORT || 3000;
const TICK_RATE = 12;
const WORLD_SIZE = 120;
const BASE_SPEED = 1;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

const rooms = new Map();
const clients = new Map();

const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function randomFood(type = 'normal') {
  return { id: crypto.randomUUID(), x: randomInt(0, WORLD_SIZE - 1), y: randomInt(0, WORLD_SIZE - 1), type };
}

function createRoom(roomId = 'global') {
  return {
    id: roomId,
    players: new Map(),
    foods: Array.from({ length: 140 }, () => randomFood()),
    boosts: [randomFood('boost'), randomFood('boost')]
  };
}

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, createRoom(roomId));
  return rooms.get(roomId);
}

function randomStartPosition(room) {
  for (let tries = 0; tries < 50; tries += 1) {
    const position = { x: randomInt(8, WORLD_SIZE - 8), y: randomInt(8, WORLD_SIZE - 8) };
    const conflict = [...room.players.values()].some((player) =>
      player.snake.some((cell) => Math.abs(cell.x - position.x) < 2 && Math.abs(cell.y - position.y) < 2)
    );
    if (!conflict) return position;
  }
  return { x: randomInt(8, WORLD_SIZE - 8), y: randomInt(8, WORLD_SIZE - 8) };
}

function buildSnake(pos) {
  return [
    { x: pos.x, y: pos.y },
    { x: pos.x - 1, y: pos.y },
    { x: pos.x - 2, y: pos.y }
  ];
}

function newPlayer(id, name, room) {
  const start = randomStartPosition(room);
  return {
    id,
    name,
    color: `hsl(${randomInt(0, 360)} 95% 62%)`,
    snake: buildSnake(start),
    direction: { x: 1, y: 0 },
    pendingDirection: { x: 1, y: 0 },
    score: 0,
    alive: true,
    speedUntil: 0,
    shieldUntil: 0,
    boostCooldownUntil: 0,
    lastInputAt: Date.now()
  };
}

function normalizeDirection(dir) {
  return ({ up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } })[dir] || null;
}

const isOpposite = (a, b) => a.x === -b.x && a.y === -b.y;
const wrap = (v) => (v < 0 ? WORLD_SIZE - 1 : v >= WORLD_SIZE ? 0 : v);

function handleInput(room, playerId, payload) {
  const player = room.players.get(playerId);
  if (!player || !player.alive) return;
  if (payload?.type === 'turn') {
    const dir = normalizeDirection(payload.direction);
    if (dir && !isOpposite(player.direction, dir)) {
      player.pendingDirection = dir;
      player.lastInputAt = Date.now();
    }
  }
  if (payload?.type === 'ability' && payload.ability === 'shield') {
    const now = Date.now();
    if (now >= player.boostCooldownUntil) {
      player.boostCooldownUntil = now + 12000;
      player.shieldUntil = now + 3000;
    }
  }
}

function consumeFood(room, head, player) {
  let growth = 0;
  for (let i = room.foods.length - 1; i >= 0; i -= 1) {
    const food = room.foods[i];
    if (food.x === head.x && food.y === head.y) {
      growth += 1;
      player.score += 10;
      room.foods.splice(i, 1);
      room.foods.push(randomFood());
    }
  }
  for (let i = room.boosts.length - 1; i >= 0; i -= 1) {
    const boost = room.boosts[i];
    if (boost.x === head.x && boost.y === head.y) {
      growth += 2;
      player.score += 25;
      player.speedUntil = Date.now() + 4500;
      room.boosts.splice(i, 1);
      room.boosts.push(randomFood('boost'));
    }
  }
  return growth;
}

function markCollisions(room) {
  const occupancy = new Map();
  for (const p of room.players.values()) {
    if (!p.alive) continue;
    p.snake.forEach((cell, index) => {
      const key = `${cell.x},${cell.y}`;
      if (!occupancy.has(key)) occupancy.set(key, []);
      occupancy.get(key).push({ p, index });
    });
  }

  for (const p of room.players.values()) {
    if (!p.alive) continue;
    const head = p.snake[0];
    const collisions = occupancy.get(`${head.x},${head.y}`) || [];
    const hit = collisions.some(({ p: target, index }) => (target.id === p.id ? index > 0 : true));
    if (hit && Date.now() > p.shieldUntil) {
      p.alive = false;
      p.deathAt = Date.now();
    }
  }
}

function respawnPlayer(room, p) {
  const start = randomStartPosition(room);
  p.snake = buildSnake(start);
  p.direction = { x: 1, y: 0 };
  p.pendingDirection = { x: 1, y: 0 };
  p.alive = true;
  p.score = Math.max(0, Math.floor(p.score * 0.5));
  p.speedUntil = 0;
  p.shieldUntil = Date.now() + 1500;
}

function tickRoom(room) {
  const now = Date.now();
  for (const p of room.players.values()) {
    if (!p.alive) {
      if (p.deathAt && now - p.deathAt > 1800) respawnPlayer(room, p);
      continue;
    }
    const moves = now < p.speedUntil ? 2 : BASE_SPEED;
    for (let i = 0; i < moves; i += 1) {
      if (!isOpposite(p.direction, p.pendingDirection)) p.direction = p.pendingDirection;
      const head = p.snake[0];
      const next = { x: wrap(head.x + p.direction.x), y: wrap(head.y + p.direction.y) };
      p.snake.unshift(next);
      const growth = consumeFood(room, next, p);
      if (!growth) p.snake.pop();
    }
  }
  markCollisions(room);
}

function broadcast() {
  for (const room of rooms.values()) {
    tickRoom(room);
    const scoreboard = [...room.players.values()]
      .map((p) => ({ id: p.id, name: p.name, score: p.score, alive: p.alive, ping: Math.max(10, Date.now() - p.lastInputAt) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    const state = JSON.stringify({
      type: 'state',
      ts: Date.now(),
      worldSize: WORLD_SIZE,
      foods: room.foods,
      boosts: room.boosts,
      players: [...room.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        snake: p.snake,
        score: p.score,
        alive: p.alive,
        speed: Date.now() < p.speedUntil,
        shield: Date.now() < p.shieldUntil
      })),
      scoreboard
    });

    for (const [clientId, client] of clients) {
      if (client.roomId !== room.id) continue;
      try {
        client.res.write(`data: ${state}\n\n`);
      } catch {
        clients.delete(clientId);
        room.players.delete(client.playerId);
      }
    }
  }
}

setInterval(broadcast, 1000 / TICK_RATE);

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/join') {
    const payload = await parseBody(req).catch(() => null);
    if (!payload) {
      res.writeHead(400).end('bad request');
      return;
    }
    const roomId = (payload.roomId || 'global').slice(0, 24);
    const room = getRoom(roomId);
    const playerId = crypto.randomUUID();
    const player = newPlayer(playerId, (payload.name || 'Neo Snake').slice(0, 20), room);
    room.players.set(playerId, player);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ playerId, roomId }));
    return;
  }

  if (req.method === 'GET' && req.url.startsWith('/events')) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const playerId = url.searchParams.get('playerId');
    const roomId = url.searchParams.get('roomId');
    if (!playerId || !roomId) {
      res.writeHead(400).end('missing ids');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });

    clients.set(playerId, { res, roomId, playerId });
    req.on('close', () => {
      clients.delete(playerId);
      const room = rooms.get(roomId);
      if (!room) return;
      room.players.delete(playerId);
      if (!room.players.size) rooms.delete(roomId);
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/input') {
    const payload = await parseBody(req).catch(() => null);
    if (!payload?.playerId || !payload?.roomId) {
      res.writeHead(400).end('bad request');
      return;
    }
    const room = rooms.get(payload.roomId);
    if (room) handleInput(room, payload.playerId, payload.message);
    res.writeHead(204).end();
    return;
  }

  try {
    const path = req.url === '/' ? '/index.html' : req.url;
    const filePath = join(process.cwd(), 'public', path);
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 - Not Found');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Snake 2026 is online at http://localhost:${PORT}`);
});
