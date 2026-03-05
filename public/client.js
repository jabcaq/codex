const canvas = document.getElementById('arena');
const ctx = canvas.getContext('2d');

const leaderboardNode = document.getElementById('leaderboard');
const statusNode = document.getElementById('status');
const youNode = document.getElementById('you');
const fpsNode = document.getElementById('fps');
const overlayNode = document.getElementById('overlay');
const reconnectBtn = document.getElementById('reconnect');
const nameInput = document.getElementById('name');
const roomInput = document.getElementById('room');

let state = null;
let playerId = null;
let roomId = null;
let events = null;
let lastFrame = performance.now();
let smoothedFps = 60;

const gridPx = 8;
const camera = { x: 0, y: 0 };

async function send(message) {
  if (!playerId || !roomId) return;
  await fetch('/input', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId, roomId, message })
  });
}

async function connect() {
  if (events) events.close();
  statusNode.textContent = 'Łączenie...';

  const join = await fetch('/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: nameInput.value, roomId: roomInput.value })
  });

  if (!join.ok) {
    statusNode.textContent = 'Błąd połączenia';
    return;
  }

  const joined = await join.json();
  playerId = joined.playerId;
  roomId = joined.roomId;

  events = new EventSource(`/events?playerId=${encodeURIComponent(playerId)}&roomId=${encodeURIComponent(roomId)}`);
  events.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'state') {
      state = message;
      renderLeaderboard(message.scoreboard);
      updateHUD();
    }
  };
  events.onerror = () => {
    statusNode.textContent = 'Rozłączono';
  };
  events.onopen = () => {
    statusNode.textContent = `Pokój: ${roomId}`;
  };
}

function updateHUD() {
  if (!state) return;
  const me = state.players.find((p) => p.id === playerId);
  if (!me) return;
  youNode.textContent = `Ty: ${me.score}${me.speed ? ' ⚡' : ''}${me.shield ? ' 🛡️' : ''}`;
  overlayNode.classList.toggle('hidden', me.alive);
  overlayNode.textContent = me.alive ? '' : '💥 Eliminacja! Powrót za chwilę...';
}

function renderLeaderboard(entries) {
  leaderboardNode.innerHTML = entries.map((e) => `<li>${e.name} — <strong>${e.score}</strong>${e.alive ? '' : ' ☠️'}</li>`).join('');
}

const sendTurn = (direction) => send({ type: 'turn', direction });

window.addEventListener('keydown', (event) => {
  const map = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right'
  };
  const dir = map[event.key];
  if (dir) {
    event.preventDefault();
    sendTurn(dir);
  }
  if (event.code === 'Space') {
    event.preventDefault();
    send({ type: 'ability', ability: 'shield' });
  }
  if (event.code === 'Enter') connect();
});

for (const button of document.querySelectorAll('.touch-controls button')) {
  button.addEventListener('pointerdown', () => sendTurn(button.dataset.dir));
}
reconnectBtn.addEventListener('click', connect);

function drawGrid(size) {
  ctx.strokeStyle = 'rgba(111,156,244,0.12)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= size; x += 8) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke();
  }
  for (let y = 0; y <= size; y += 8) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
  }
}

function draw() {
  const now = performance.now();
  const dt = now - lastFrame;
  lastFrame = now;
  smoothedFps = smoothedFps * 0.9 + (1000 / Math.max(1, dt)) * 0.1;
  fpsNode.textContent = `FPS: ${smoothedFps.toFixed(0)}`;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!state) return requestAnimationFrame(draw);

  const me = state.players.find((p) => p.id === playerId);
  const worldPixel = state.worldSize * gridPx;

  if (me) {
    camera.x = me.snake[0].x * gridPx - canvas.width / 2;
    camera.y = me.snake[0].y * gridPx - canvas.height / 2;
  }

  camera.x = Math.max(0, Math.min(worldPixel - canvas.width, camera.x));
  camera.y = Math.max(0, Math.min(worldPixel - canvas.height, camera.y));

  ctx.save();
  ctx.translate(-camera.x, -camera.y);
  drawGrid(worldPixel);

  for (const food of state.foods) {
    ctx.fillStyle = '#6af2f0';
    ctx.beginPath();
    ctx.arc(food.x * gridPx + 4, food.y * gridPx + 4, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const boost of state.boosts) {
    ctx.fillStyle = '#f7ff70';
    ctx.beginPath();
    ctx.arc(boost.x * gridPx + 4, boost.y * gridPx + 4, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const p of state.players) {
    p.snake.forEach((cell, i) => {
      const alpha = i === 0 ? 1 : Math.max(0.35, 1 - i / 20);
      ctx.fillStyle = p.color.replace(')', ` / ${alpha})`);
      ctx.fillRect(cell.x * gridPx, cell.y * gridPx, gridPx, gridPx);
    });
    const head = p.snake[0];
    ctx.fillStyle = '#f5f7ff';
    ctx.font = '12px Inter';
    ctx.fillText(p.name, head.x * gridPx + 10, head.y * gridPx - 6);
    if (p.shield) {
      ctx.strokeStyle = 'rgba(122,227,255,0.8)';
      ctx.beginPath();
      ctx.arc(head.x * gridPx + 4, head.y * gridPx + 4, 9, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  ctx.restore();
  requestAnimationFrame(draw);
}

connect();
requestAnimationFrame(draw);
