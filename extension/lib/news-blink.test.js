import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  NEWS_BLINK_STEP_MS,
  NEWS_BLINK_STEPS,
  createNewsBlink,
  newsBlinkFrames,
  newsLampShown,
  shouldBlinkNews,
} from "./news-blink.js";

/** Relógio falso: só dispara quando o teste avança o tempo. */
function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    setTimer(fn, ms) {
      seq += 1;
      timers.set(seq, { fn, at: now + ms });
      return seq;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    pending: () => timers.size,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.t.at)) next = { id, t };
        if (!next) break;
        now = next.t.at;
        timers.delete(next.id);
        next.t.fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

async function flush() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** Ícone desenhado, como o background decide: quadro "normal" só vale com a lâmpada à mostra. */
function fakeIcon({ pending = true, count = 0 } = {}) {
  const state = { pending, count };
  const drawn = [];
  return {
    state,
    drawn,
    async render(frame) {
      const lamp = newsLampShown(state);
      drawn.push(lamp && frame !== "normal" ? "news" : "normal");
      return lamp;
    },
  };
}

test("piscada: 4 trocas de 600 ms (2,4 s), normal/lâmpada/normal/lâmpada", () => {
  assert.equal(NEWS_BLINK_STEP_MS, 600);
  assert.equal(NEWS_BLINK_STEPS, 4);
  assert.deepEqual(newsBlinkFrames(), ["normal", "news", "normal", "news"]);
  const total = NEWS_BLINK_STEP_MS * NEWS_BLINK_STEPS;
  assert.ok(total >= 2000 && total <= 3000);
});

test("piscada completa alterna 4 vezes e termina na lâmpada, sem timer sobrando", async () => {
  const clock = fakeClock();
  const icon = fakeIcon();
  const blink = createNewsBlink({ render: icon.render, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  blink.start();
  assert.equal(clock.pending(), 1);
  await clock.advance(600);
  await clock.advance(600);
  await clock.advance(600);
  assert.deepEqual(icon.drawn, ["normal", "news", "normal"]);
  assert.equal(blink.isRunning(), true);
  await clock.advance(600);
  assert.deepEqual(icon.drawn, ["normal", "news", "normal", "news", "news"]);
  assert.equal(blink.isRunning(), false);
  assert.equal(clock.pending(), 0, "nada continua agendado depois do fim");
  await clock.advance(10000);
  assert.equal(icon.drawn.length, 5, "sem laço");
});

test("novidade vista no meio da piscada: para e termina no ícone normal", async () => {
  const clock = fakeClock();
  const icon = fakeIcon();
  const blink = createNewsBlink({ render: icon.render, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  blink.start();
  await clock.advance(600); // normal
  await clock.advance(600); // lâmpada
  icon.state.pending = false;
  // o popup marca como visto: updateBadge desenha pela fila e para a piscada
  await blink.paint((frame) => icon.render(frame), { lampShown: newsLampShown(icon.state) });
  assert.equal(blink.isRunning(), false);
  assert.equal(clock.pending(), 0);
  await clock.advance(5000);
  assert.equal(icon.drawn.at(-1), "normal");
  assert.ok(icon.drawn.slice(2).every((d) => d === "normal"), "nenhuma lâmpada depois de vista");
});

test("novidade vista entre o timer e o desenho: o quadro não reacende a lâmpada no fim", async () => {
  const clock = fakeClock();
  const icon = fakeIcon();
  const blink = createNewsBlink({ render: icon.render, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  blink.start();
  await clock.advance(600);
  await clock.advance(600);
  await clock.advance(600);
  icon.state.pending = false; // vista antes do último quadro (lâmpada)
  await clock.advance(600);
  assert.equal(icon.drawn.at(-1), "normal");
  assert.equal(blink.isRunning(), false);
  assert.equal(clock.pending(), 0);
});

test("captura no meio da piscada: o contador vence e a piscada para", async () => {
  const clock = fakeClock();
  const icon = fakeIcon();
  const blink = createNewsBlink({ render: icon.render, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  blink.start();
  await clock.advance(600);
  icon.state.count = 2;
  await blink.paint((frame) => icon.render(frame), { lampShown: newsLampShown(icon.state) });
  await clock.advance(5000);
  assert.equal(blink.isRunning(), false);
  assert.equal(icon.drawn.at(-1), "normal");
});

test("desenho de fora durante a piscada mantém o quadro atual", async () => {
  const clock = fakeClock();
  const icon = fakeIcon();
  const frames = [];
  const blink = createNewsBlink({ render: icon.render, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  blink.start();
  await clock.advance(600); // quadro normal
  await blink.paint(async (frame) => {
    frames.push(frame);
    return icon.render(frame);
  }, { lampShown: true });
  assert.deepEqual(frames, ["normal"]);
  assert.equal(blink.isRunning(), true);
});

test("recomeçar a piscada descarta a anterior (um timer só)", async () => {
  const clock = fakeClock();
  const icon = fakeIcon();
  const blink = createNewsBlink({ render: icon.render, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  blink.start();
  await clock.advance(300);
  blink.start();
  assert.equal(clock.pending(), 1);
  await clock.advance(600 * 4);
  assert.deepEqual(icon.drawn, ["normal", "news", "normal", "news", "news"]);
  assert.equal(clock.pending(), 0);
});

test("quando piscar: novidade acendeu ou navegador abriu, só com a lâmpada à mostra", () => {
  assert.equal(shouldBlinkNews({ shown: true, on: true }), true);
  assert.equal(shouldBlinkNews({ shown: true, startup: true }), true);
  assert.equal(shouldBlinkNews({ shown: true }), false, "service worker acordou sem novidade nova");
  assert.equal(shouldBlinkNews({ shown: false, on: true, startup: true }), false, "sem lâmpada (vista ou captura)");
  assert.equal(newsLampShown({ pending: true, count: 0 }), true);
  assert.equal(newsLampShown({ pending: true, count: 1 }), false);
  assert.equal(newsLampShown({ pending: false }), false);
});

test("background: piscada na abertura do navegador, ao acender a novidade, e para ao ver", () => {
  const bg = readFileSync(new URL("../background.js", import.meta.url), "utf8");
  assert.match(bg, /refreshReleaseNotes\(\{ startup: true \}\)/);
  assert.match(bg, /newsLitPending = true/);
  assert.match(bg, /decideNewsBlink\(/);
  assert.match(bg, /newsBlink\.paint\(/);
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "0.3.4");
});
