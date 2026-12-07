/**
 * Piscada curta da lâmpada de novidades no ícone da barra.
 * why: o service worker MV3 pode dormir; a piscada é uma sequência finita de setTimeout curtos
 * (4 trocas × 600 ms = 2,4 s), nunca um laço. Todo desenho do ícone passa pela fila única daqui e
 * relê o estado real: ao parar (fim, ou novidade vista / captura no meio), o ícone termina no
 * estado atual, nunca num quadro da piscada.
 */

/** Intervalo entre trocas de ícone. */
export const NEWS_BLINK_STEP_MS = 600;
/** Trocas de ícone: normal, lâmpada, normal, lâmpada (2 piscadas, 4 trocas). */
export const NEWS_BLINK_STEPS = 4;

/** Quadros da piscada; o quadro 0 sai um intervalo depois do início, para a lâmpada aparecer antes. */
export function newsBlinkFrames(steps = NEWS_BLINK_STEPS) {
  return Array.from({ length: steps }, (_, i) => (i % 2 === 0 ? "normal" : "news"));
}

/** A lâmpada só aparece (e só pisca) com novidade pendente e sem contador de captura. */
export function newsLampShown({ pending = false, count = 0 } = {}) {
  return Boolean(pending) && !count;
}

/**
 * on = a novidade acendeu agora; startup = o navegador abriu.
 * Pisca só se a lâmpada está à mostra e (acendeu agora ou é a abertura do navegador).
 */
export function shouldBlinkNews({ shown = false, on = false, startup = false } = {}) {
  return Boolean(shown) && (Boolean(startup) || Boolean(on));
}

/**
 * render(frame): desenha o ícone da barra (global e por aba) e diz se a lâmpada ainda está à mostra.
 * frame = "news" | "normal" é um quadro da piscada; null = estado atual.
 * Quem desenha confere o estado real: sem lâmpada à mostra, o quadro "news" não vale.
 */
export function createNewsBlink({
  render,
  stepMs = NEWS_BLINK_STEP_MS,
  steps = NEWS_BLINK_STEPS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  const frames = newsBlinkFrames(steps);
  let timer = null;
  let generation = 0;
  let running = false;
  let frame = null;
  let queue = Promise.resolve();

  // why: fila única; um quadro atrasado nunca é desenhado depois do estado final
  function enqueue(task) {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  }

  function stopTimer() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function stop() {
    generation += 1;
    stopTimer();
    running = false;
    frame = null;
  }

  function schedule(gen, index) {
    timer = setTimer(() => {
      timer = null;
      enqueue(() => step(gen, index)).catch(() => {});
    }, stepMs);
  }

  async function step(gen, index) {
    if (gen !== generation) return;
    frame = frames[index];
    let shown = false;
    try {
      shown = await render(frame);
    } catch {
      shown = false;
    }
    if (gen !== generation) return;
    if (!shown || index + 1 >= frames.length) {
      stop();
      await render(null).catch(() => {});
      return;
    }
    schedule(gen, index + 1);
  }

  /**
   * Desenho de fora da piscada (updateBadge). draw(frame) recebe o quadro atual da piscada ou null.
   * lampShown = false (novidade vista, captura em andamento) para a piscada.
   */
  function paint(draw, { lampShown = true } = {}) {
    if (!lampShown && running) stop();
    return enqueue(() => draw(running ? frame : null));
  }

  /** Começa (ou recomeça) a piscada. A lâmpada continua até o primeiro quadro. */
  function start() {
    stop();
    running = true;
    schedule(generation, 0);
  }

  return {
    start,
    paint,
    isRunning: () => running,
    durationMs: () => stepMs * frames.length,
  };
}
