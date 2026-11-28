import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PROPS_PANEL_STORAGE_KEY,
  branchingAvailable,
  isPropsPanelShortcut,
  planToolbarOverflow,
  readPropsPanelOpen,
  stbPopPosition,
  writePropsPanelOpen,
} from "./editorLayout.js";
import { catalogs, SUPPORTED_LOCALES } from "./i18n.js";
import { MENU_HOME, MOVED_ENTRIES, duplicateActions } from "./menuRoutes.js";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
  };
}

test("o painel começa recolhido (sem escolha salva) e lembra quando foi aberto ou recolhido", () => {
  const storage = memoryStorage();
  assert.equal(readPropsPanelOpen(storage), false, "chave ausente = recolhido");
  writePropsPanelOpen(storage, true);
  assert.equal(storage.data[PROPS_PANEL_STORAGE_KEY], "1");
  assert.equal(readPropsPanelOpen(storage), true);
  writePropsPanelOpen(storage, false);
  assert.equal(storage.data[PROPS_PANEL_STORAGE_KEY], "0");
  assert.equal(readPropsPanelOpen(storage), false);
  // quem já tinha deixado o painel aberto continua com ele aberto
  assert.equal(readPropsPanelOpen(memoryStorage({ [PROPS_PANEL_STORAGE_KEY]: "1" })), true);
});

test("sem localStorage o painel fica recolhido", () => {
  const broken = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(readPropsPanelOpen(broken), false);
  assert.doesNotThrow(() => writePropsPanelOpen(broken, true));
  assert.equal(readPropsPanelOpen(null), false);
});

test("Ctrl/⌘ + \\ alterna o painel, inclusive no ABNT2", () => {
  assert.equal(isPropsPanelShortcut({ ctrlKey: true, code: "Backslash", key: "\\" }), true);
  assert.equal(isPropsPanelShortcut({ metaKey: true, code: "Backslash", key: "\\" }), true);
  assert.equal(isPropsPanelShortcut({ ctrlKey: true, code: "IntlBackslash", key: "]" }), true);
  assert.equal(isPropsPanelShortcut({ ctrlKey: true, code: "KeyX", key: "\\" }), true);
  assert.equal(isPropsPanelShortcut({ code: "Backslash", key: "\\" }), false);
  assert.equal(isPropsPanelShortcut({ ctrlKey: true, altKey: true, code: "Backslash" }), false);
  assert.equal(isPropsPanelShortcut({ ctrlKey: true, shiftKey: true, code: "Backslash" }), false);
  assert.equal(isPropsPanelShortcut({ ctrlKey: true, code: "KeyP", key: "p" }), false);
});

test("a barra do passo cabe inteira quando há espaço", () => {
  assert.deepEqual([...planToolbarOverflow([80, 200, 120, 180], [4, 1, 2, 3], 700, 13)], []);
});

test("sem espaço, sai primeiro o grupo de menor prioridade", () => {
  // 80 + 200 + 120 + 180 + 3 separadores (13) = 619
  assert.deepEqual([...planToolbarOverflow([80, 200, 120, 180], [4, 1, 2, 3], 600, 13)], [1]);
  assert.deepEqual([...planToolbarOverflow([80, 200, 120, 180], [4, 1, 2, 3], 300, 13)].sort(), [1, 2]);
  assert.deepEqual([...planToolbarOverflow([80, 200, 120, 180], [4, 1, 2, 3], 90, 13)].sort(), [1, 2, 3]);
});

test("empate de prioridade: sai o grupo mais à direita; nada cabe → tudo no menu", () => {
  assert.deepEqual([...planToolbarOverflow([100, 100, 100], [1, 1, 1], 250, 0)], [2]);
  assert.equal(planToolbarOverflow([100, 100], [1, 2], 10, 0).size, 2);
});

const html = readFileSync(new URL("../editor.html", import.meta.url), "utf8");

function block(startNeedle, endNeedle) {
  const start = html.indexOf(startNeedle);
  const end = html.indexOf(endNeedle, start);
  assert.ok(start > 0 && end > start, `${startNeedle} … ${endNeedle}`);
  return html.slice(start, end);
}

test("+ Passo, + Slide e + Cena são só ícone, com tooltip e aria-label", () => {
  const toolbar = block('class="canvas-toolbar"', 'id="step-toolbar"');
  for (const [id, icon] of [
    ["btn-add-step", "i-plus"],
    ["btn-add-slide", "i-slide"],
    ["btn-add-scene", "i-layers"],
  ]) {
    const at = toolbar.indexOf(`id="${id}"`);
    assert.ok(at > 0, id);
    const tag = toolbar.slice(toolbar.lastIndexOf("<button", at), toolbar.indexOf("</button>", at));
    assert.match(tag, /btn-icon/, id);
    assert.match(tag, /data-i18n-title="/, id);
    assert.match(tag, /data-i18n-aria="/, id);
    assert.match(tag, new RegExp(`href="#${icon}"`), id);
    assert.equal(/<span/.test(tag), false, `${id} sem texto`);
  }
  assert.equal(toolbar.includes("btn-watch-from"), false);
  assert.equal(toolbar.includes("btn-add-images"), false);
  assert.equal(/>\s*Este passo\s*</i.test(toolbar), false);
});

test("o header não tem mais o ícone de relógio do Preview automático", () => {
  const header = block("<header", "</header>");
  assert.equal(header.includes("btn-watch-from"), false);
  // Preview e ⚙ moraram no cabeçalho; agora ficam na barra de botões (toolbar-tools-end)
  assert.equal(header.includes("btn-play-from"), false);
  assert.match(html, /id="btn-play-from"/);
  assert.match(html, /id="preview-panel"/);
  assert.match(header, /class="share-label" data-i18n="topbar.share">Compartilhar</);
  assert.match(header, /id="file-panel"/);
  for (const id of ["btn-file-rename", "btn-export-json", "btn-file-optimize", "btn-file-restore-links", "btn-capture-desktop", "btn-file-delete"]) {
    assert.match(header, new RegExp(`id="${id}"`), id);
  }
  // GUI-32: Projetos, Novo, Abrir e Importar saíram do menu do projeto (moram no ☰)
  for (const id of ["btn-file-projects", "btn-file-new", "btn-file-open", "btn-file-import", "btn-menu-open", "btn-menu-results"]) {
    assert.equal(html.includes(`id="${id}"`), false, id);
  }
  const prefs = block('id="prefs-panel"', 'id="preview-split"');
  assert.match(prefs, /id="theme-panel"/);
  assert.match(prefs, /id="narration-panel"/);
  const appMenu = block('id="more-panel"', "</details>\n    <div class=\"topbar-brand\">");
  assert.equal(appMenu.includes('id="theme-panel"'), false);
});

test("o painel recolhido mantém um trilho com as seções", () => {
  const panel = block('id="props-panel"', "</aside>");
  // começa recolhido: o HTML já nasce com o botão em "abrir"
  assert.match(panel, /id="btn-props-toggle"[^>]*aria-expanded="false"/);
  for (const sec of ["image", "texts", "narration", "playback", "position"]) {
    assert.match(panel, new RegExp(`data-rail="${sec}"`), sec);
    assert.match(panel, new RegExp(`data-sec="${sec}"`), sec);
  }
  // Caminhos: ícone no trilho (abre o popover da barra do passo), sem seção no painel
  assert.match(panel, /data-rail="branching"/);
  assert.equal(panel.includes('data-sec="branching"'), false);
});

test("vídeo e Caminhos moram em popovers da barra do passo, fora do painel e fora dos grupos", () => {
  const panel = block('id="props-panel"', "</aside>");
  const bar = block('id="step-toolbar"', 'id="present-chrome"');
  const video = block('class="stb-pop stb-pop-video"', 'class="stb-pop stb-pop-branch"');
  const branch = block('class="stb-pop stb-pop-branch"', 'id="present-chrome"');
  for (const id of ["prop-media", "wrap-video", "prop-video-url", "btn-video-apply", "prop-video-status", "prop-video-current"]) {
    assert.match(video, new RegExp(`id="${id}"`), id);
    assert.equal(panel.includes(`id="${id}"`), false, `${id} só no popover`);
  }
  for (const id of ["prop-enable-branching", "prop-branch-title", "prop-branch-subtitle", "branching-options-list", "btn-add-branch-opt", "prop-return-branch", "wrap-return-branch"]) {
    assert.match(branch, new RegExp(`id="${id}"`), id);
    assert.equal(panel.includes(`id="${id}"`), false, `${id} só no popover`);
  }
  // a seleção de imagem continua no painel
  assert.match(panel, /id="btn-pick-image"/);
  // cada popover é role=dialog, nasce escondido e tem botão de fechar acessível
  for (const [name, part] of [["video", video], ["branch", branch]]) {
      assert.match(part, /role="dialog"[^>]*\shidden>/, name);
    assert.match(part, /data-stb-pop-close/, name);
    assert.match(part, /class="stb-pop-head"/, name);
    assert.match(part, /class="stb-pop-body"/, name);
    assert.ok(part.indexOf("stb-pop-head") < part.indexOf("stb-pop-body"), `${name}: cabeçalho antes do corpo`);
  }
  // popovers ficam fora dos grupos: o "…" move só os grupos, nunca o popover aberto
  const groupsEnd = bar.indexOf('id="stb-more"');
  assert.ok(groupsEnd > 0);
  assert.ok(bar.indexOf('id="stb-video-pop"') > groupsEnd);
  assert.ok(bar.indexOf('id="stb-branch-pop"') > groupsEnd);
  // ids únicos no HTML do editor
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual([...new Set(dup)], []);
});

test("Mostrar balão e Caminhos estão no grupo de interação da barra do passo", () => {
  const bar = block('id="step-toolbar"', 'id="stb-more"');
  const inter = bar.slice(bar.indexOf('data-stb-group="interaction"'), bar.indexOf('data-stb-group="ai"'));
  const balloon = inter.slice(inter.indexOf('id="stb-balloon"') - 60, inter.indexOf("</button>", inter.indexOf('id="stb-balloon"')));
  assert.match(balloon, /stb-screen-only/);
  assert.match(balloon, /data-i18n-title="props\.showPopover"/);
  assert.match(balloon, /aria-pressed="true"/);
  const branching = inter.slice(inter.indexOf('id="stb-branching"') - 80, inter.indexOf("</button>", inter.indexOf('id="stb-branching"')));
  assert.match(branching, /stb-slide-only/);
  assert.match(branching, /aria-controls="stb-branch-pop"/);
  assert.match(branching, /\shidden>/);
  const vid = bar.slice(bar.indexOf('id="stb-video"') - 80, bar.indexOf("</button>", bar.indexOf('id="stb-video"')));
  assert.match(vid, /aria-controls="stb-video-pop"/);
});

test("Caminhos: sempre no slide; na tela só com slide ramificado ou 'voltar às opções'; nunca em vídeo", () => {
  const branched = { type: "slide", branching: { options: [{}, {}] } };
  assert.equal(branchingAvailable({ type: "slide" }, [], false), true);
  assert.equal(branchingAvailable({ type: "screen" }, [{ type: "screen" }], false), false);
  assert.equal(branchingAvailable({ type: "screen" }, [branched], false), true);
  assert.equal(branchingAvailable({ type: "screen", returnToBranch: true }, [], false), true);
  assert.equal(branchingAvailable({ type: "slide" }, [], true), false);
  assert.equal(branchingAvailable({ type: "screen" }, [{ type: "slide", branching: { options: [{}] } }], false), false);
  assert.equal(branchingAvailable(null, [branched], false), false);
});

test("posição do popover: abaixo do botão, dentro da janela, também em largura estreita", () => {
  const size = { width: 360, height: 300 };
  // cabe: logo abaixo, alinhado à esquerda do botão
  assert.deepEqual(stbPopPosition({ left: 200, right: 230, top: 100, bottom: 130 }, size, { width: 1200, height: 800 }), { left: 200, top: 136, maxHeight: 656 });
  // perto da borda direita: alinha pela direita do botão
  assert.deepEqual(stbPopPosition({ left: 1100, right: 1130, top: 100, bottom: 130 }, size, { width: 1200, height: 800 }), { left: 770, top: 136, maxHeight: 656 });
  // janela mais estreita que o popover: nunca sai pela esquerda
  assert.equal(stbPopPosition({ left: 100, right: 130, top: 100, bottom: 130 }, size, { width: 320, height: 800 }).left, 8);
  // sem espaço embaixo: continua abaixo do botão e limita a altura (não sobe por cima da barra)
  assert.deepEqual(stbPopPosition({ left: 200, right: 230, top: 600, bottom: 630 }, size, { width: 1200, height: 800 }), { left: 200, top: 636, maxHeight: 156 });
});

test("editor liga os controles novos aos mesmos campos do painel (um só caminho de gravação)", () => {
  const editor = readFileSync(new URL("./editor.js", import.meta.url), "utf8");
  assert.match(editor, /els\.stbBalloon\?\.addEventListener\("click", \(\) => toggleCheckbox\(els\.propShowPopover\)\)/);
  assert.match(editor, /els\.stbBranching\?\.addEventListener\("click", \(\) => toggleStbPop\("branch"/);
  assert.match(editor, /btn\.dataset\.rail === "branching"[\s\S]{0,120}toggleStbPop\("branch"/);
  const video = readFileSync(new URL("./stepVideoEditor.js", import.meta.url), "utf8");
  assert.match(video, /ctx\.isSectionOpen\?\.\(\)/);
  // o botão Vídeo não abre mais o painel
  assert.equal(/openSection: \(sec\) => openPropsSection/.test(editor), false);
  // Mostrar balão desligado esconde o balão no canvas do editor, como no player
  assert.match(editor, /step\.popover\?\.hidden === true/);
  // abrir o popover de vídeo não troca o passo para vídeo; o campo do link fica visível para colar
  assert.match(video, /if \(els\.wrap\) els\.wrap\.hidden = false/);
  assert.equal(/if \(mediaKind\(\) === "image"\) choose\("video"\)/.test(video), false);
  // o popover limita a altura à janela e rola o corpo, com o cabeçalho fixo
  assert.match(editor, /pop\.style\.maxHeight = `\$\{pos\.maxHeight\}px`/);
  assert.match(editor, /Math\.max\(a\.bottom, bar\?\.bottom \?\? a\.bottom\)/);
  const css = readFileSync(new URL("../css/editor.css", import.meta.url), "utf8");
  assert.match(css, /\.stb-pop-body \{[\s\S]*?overflow-y:\s*auto/);
  assert.match(css, /\.branching-option-main \{[\s\S]*?grid-template-columns/);
});

test("textos que apontavam para o painel à direita agora falam da edição na tela (pt, en, es)", () => {
  for (const loc of SUPPORTED_LOCALES) {
    for (const key of ["editor.editHint", "canvas.missing", "help.editor1"]) {
      const v = catalogs[loc][key];
      assert.equal(typeof v, "string", `${loc} ${key}`);
      assert.equal(/painel (à|da) direita|panel derecho|right panel/i.test(v), false, `${loc} ${key}: ${v}`);
    }
    for (const key of ["stb.branch", "stb.branchTitle", "stb.branchPop", "stb.branchPopTitle", "stb.videoPop", "stb.videoPopTitle", "stb.popClose", "props.showPopover", "branching.addDescription"]) {
      assert.ok(String(catalogs[loc][key] || "").trim(), `${loc} ${key}`);
      assert.equal(/plataforma|intelig[êe]ncia|ecossistema|potencializar|platform|intelligence|ecosystem|empower/i.test(catalogs[loc][key]), false, `${loc} ${key}`);
    }
  }
  assert.equal(/painel (à|da) direita/i.test(html), false);
});

test("barra do passo fixa reúne todos os controles do passo", () => {
  const bar = block('id="step-toolbar"', 'class="stb-pop stb-pop-video"');
  for (const id of [
    "stb-type",
    "stb-image",
    "stb-side",
    "stb-align",
    "stb-simulate",
    "stb-zoom",
    "stb-hold",
    "btn-step-generate-copy",
    "pro-badge-copy-title",
    "btn-generate-caption",
    "pro-badge-audio",
    "btn-upload-caption",
    "btn-clear-caption-audio",
    "stb-show-caption",
    "stb-more",
    "stb-open-panel",
    "stb-balloon",
    "stb-branching",
    "stb-video",
  ]) {
    assert.match(bar, new RegExp(`id="${id}"`), id);
  }
  // Todo botão da barra tem tooltip e nome acessível (traduzidos).
  for (const m of bar.matchAll(/<button\b[^>]*>/g)) {
    const tag = m[0];
    if (/id="stb-open-panel"/.test(tag)) continue;
    if (/data-value="(start|center|end)"/.test(tag) && !/data-scope/.test(tag)) continue; // rótulo vem do JS
    assert.match(tag, /data-i18n-aria="/, tag);
    assert.match(tag, /data-i18n-title="/, tag);
  }
  assert.match(bar, /class="stb-btn stb-screen-only" id="stb-image"/);
  assert.match(bar, /id="stb-simulate"/);
  assert.equal((bar.match(/data-stb-group="/g) || []).length, 4);
});

test("sem barra flutuante nem título acima da imagem", () => {
  for (const id of ["float-toolbar", "canvas-titlebar", "canvas-step-title", "ftb-more"]) {
    assert.equal(html.includes(`id="${id}"`), false, id);
  }
});

test("barra de baixo é só o player do áudio", () => {
  const bar = block('id="narration-bar"', "</section>");
  for (const id of ["caption-player", "btn-caption-play", "caption-seek", "caption-time", "caption-duration", "btn-caption-rate"]) {
    assert.match(bar, new RegExp(`id="${id}"`), id);
  }
  for (const id of ["btn-generate-caption", "btn-upload-caption", "btn-clear-caption-audio", "prop-show-caption", "stb-show-caption", "btn-narr-write"]) {
    assert.equal(bar.includes(`id="${id}"`), false, id);
  }
  assert.match(bar, /^id="narration-bar"[^>]*\shidden>/);
  const panel = block('id="props-panel"', "</aside>");
  assert.equal(panel.includes('id="caption-player"'), false);
  assert.match(panel, /id="prop-caption"/);
  assert.match(panel, /id="caption-audio-status"/);
});

test("textos novos do layout existem em pt, es e en, sem falar em nuvem", () => {
  const keys = Object.keys(catalogs.pt).filter((k) =>
    /^(file|prefs|preview|panel|stb|narrbar)\./.test(k) ||
    ["toolbar.addStep", "toolbar.addSlide", "toolbar.addScene", "toolbar.cut", "toolbar.cutTitle", "toolbar.delete", "toolbar.deleteTitle", "toolbar.pos", "canvas.changeImage", "filmstrip.addImagesTitle"].includes(k)
  );
  assert.ok(keys.length >= 30, `poucas chaves: ${keys.length}`);
  for (const loc of SUPPORTED_LOCALES) {
    for (const key of keys) {
      const value = catalogs[loc][key];
      assert.equal(typeof value, "string", `${loc} ${key}`);
      assert.ok(value.trim(), `${loc} ${key}`);
      assert.equal(/nuvem|nube|\bcloud\b/i.test(value), false, `${loc} ${key}: ${value}`);
    }
  }
  const usedInHtml = [...html.matchAll(/data-i18n(?:-title|-aria|-placeholder|-alt)?="([^"]+)"/g)].map((m) => m[1]);
  for (const key of usedInHtml) {
    assert.equal(typeof catalogs.pt[key], "string", `editor.html usa ${key}`);
  }
});

test("topo da filmstrip: só a duração, com ícone de relógio e tooltip traduzido", () => {
  assert.match(html, /<symbol id="i-clock"/);
  const editor = readFileSync(new URL("./editor.js", import.meta.url), "utf8");
  assert.match(editor, /#i-clock/);
  assert.match(editor, /editor\.durationTitle/);
  assert.match(editor, /editor\.durationAria/);
  for (const loc of SUPPORTED_LOCALES) {
    for (const key of ["editor.durationLabel", "editor.durationTitle", "editor.durationAria"]) {
      assert.equal(typeof catalogs[loc][key], "string", `${loc} ${key}`);
    }
    assert.match(catalogs[loc]["editor.durationAria"], /\{time\}/, loc);
  }
  assert.equal(catalogs.pt["editor.durationTitle"], "Duração total do tour");
});

test("Preview ocupa a tela toda mesmo com o painel recolhido (sem grade de 3 colunas)", () => {
  const css = ["shell", "player", "editor"].map((n) => readFileSync(new URL(`../css/${n}.css`, import.meta.url), "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const offenders = [];
  let presentingOneColumn = false;
  for (const [, selectorList, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const cols = body.match(/grid-template-columns\s*:\s*([^;]+)/);
    if (!cols) continue;
    for (const raw of selectorList.split(",")) {
      const sel = raw.trim();
      if (!/^\.view-editor(?![\w-])/.test(sel) || /\s/.test(sel)) continue;
      if (/\.is-presenting(?!\))/.test(sel) && cols[1].trim() === "1fr") presentingOneColumn = true;
      // .view-editor sozinho perde para .view-editor.is-presenting; qualquer modificador a mais
      // (ex.: .is-props-collapsed) empata em especificidade e, vindo depois, sobrescreve o Preview.
      // A exclusão vai dentro de :where() para não subir a especificidade e vencer a regra
      // de 1 coluna do celular (.view-editor:not(.is-presenting)).
      const extraClasses = (sel.replace(/:where\((?:[^()]|\([^()]*\))*\)|:not\([^)]*\)/g, "").match(/\.[\w-]+/g) || []).length - 1;
      const multiColumn = cols[1].trim().split(/\s+(?![^(]*\))/).length > 1;
      if (multiColumn && extraClasses > 0 && !sel.includes(":where(:not(.is-presenting))")) offenders.push(sel);
    }
  }
  assert.equal(presentingOneColumn, true);
  assert.deepEqual(offenders, []);
});

test("topo da filmstrip e barra do canvas têm a mesma altura (variável compartilhada)", () => {
  const css = ["shell", "player", "editor"].map((n) => readFileSync(new URL(`../css/${n}.css`, import.meta.url), "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({
    sels: sel.split(",").map((s) => s.trim()),
    body,
  }));
  const defs = rules.filter((r) => /--editor-bar-h\s*:/.test(r.body));
  assert.equal(defs.length, 1, "--editor-bar-h definida uma vez só");
  assert.deepEqual(defs[0].sels, [".view-editor"]);
  const shared = rules.find(
    (r) =>
      r.sels.includes(".filmstrip-header") &&
      r.sels.includes(".canvas-toolbar") &&
      /(^|[;\s])height\s*:\s*var\(--editor-bar-h\)/.test(r.body)
  );
  assert.ok(shared, "uma regra só dá height: var(--editor-bar-h) às duas barras");
  assert.match(shared.body, /min-height\s*:\s*var\(--editor-bar-h\)/);
  assert.match(shared.body, /box-sizing\s*:\s*border-box/);
  assert.match(shared.body, /border-bottom\s*:\s*1px solid/);
  // Nenhuma outra regra de desktop muda a altura de uma das duas sozinha.
  for (const r of rules) {
    if (r === shared) continue;
    const one = r.sels.filter((s) => s === ".filmstrip-header" || s === ".canvas-toolbar");
    if (!one.length) continue;
    assert.equal(/(^|[;\s])(min-)?height\s*:/.test(r.body) && !/height\s*:\s*auto/.test(r.body), false, `${r.sels} muda a altura`);
  }
  // O topo da filmstrip só tem a duração: avisos ficam fora da barra de altura fixa.
  const header = block('class="filmstrip-header"', "</div>");
  assert.match(header, /id="filmstrip-metrics"/);
  assert.equal(header.includes("local-save"), false);
  assert.equal(header.includes("filmstrip-multi-hint"), false);
  assert.match(html, /class="filmstrip-notices">\s*<p class="local-save" id="local-save-editor"/);
  // O rótulo "Duração" não usa o cinza apagado e a dica não é o title nativo (abria por cima dele).
  const label = rules.filter((r) => r.sels.includes(".filmstrip-metrics .metrics-label")).pop();
  assert.equal(/color\s*:\s*var\(--ns-muted\)/.test(label.body), false);
  const editor = readFileSync(new URL("./editor.js", import.meta.url), "utf8");
  assert.match(editor, /el\.dataset\.tip = t\("editor\.durationTitle"\)/);
  assert.equal(/el\.title = compact \? full : t\("editor\.durationTitle"\)/.test(editor), false);
});

/** Ações (data-menu-action) de cada menu marcado com data-menu no editor.html. */
function menuActions() {
  const out = {};
  const opens = [...html.matchAll(/<(div|nav)\b[^>]*\sdata-menu="([a-z]+)"[^>]*>/g)];
  for (const m of opens) {
    // fecha no próximo menu marcado ou no fim do bloco do menu (</details> ou fim da folha)
    const start = m.index;
    const tail = html.slice(start + m[0].length);
    const stop = [tail.indexOf("</details>"), tail.indexOf('class="mobile-publish-end"'), tail.indexOf("\n  </div>\n")]
      .filter((i) => i >= 0)
      .reduce((a, b) => Math.min(a, b), tail.length);
    const body = tail.slice(0, stop);
    out[m[2]] = [...body.matchAll(/data-menu-action="([a-z-]+)"/g)].map((x) => x[1]);
  }
  return out;
}

test("GUI-32: nenhuma ação aparece em dois menus (☰, projeto, conta e Publicar)", () => {
  assert.deepEqual(duplicateActions(), []);
  const found = menuActions();
  assert.deepEqual(Object.keys(found).sort(), ["account", "app", "project", "publish"]);
  for (const [menu, actions] of Object.entries(MENU_HOME)) {
    assert.deepEqual([...found[menu]].sort(), [...actions].sort(), menu);
    assert.equal(new Set(found[menu]).size, found[menu].length, `${menu} repete item`);
  }
  assert.deepEqual(duplicateActions(found), []);
  // ☰ na ordem da proposta: Projetos, Novo, Importar, (Entrar no celular), Ajuda, Atalhos, Feedback, Sobre, Modo, Idioma
  assert.deepEqual(found.app, ["projects", "new", "import", "signin", "help", "shortcuts", "feedback", "about", "theme", "locale"]);
  assert.deepEqual(found.project, ["rename", "move-client", "export", "optimize", "restore", "capture-desktop", "delete"]);
  // o chip da Conta não recebe mais Ajuda/Modo/Idioma
  assert.equal(html.includes('id="account-help-slot"'), false);
  const app = readFileSync(new URL("./app.js", import.meta.url), "utf8");
  assert.equal(app.includes("placeHelpGroups"), false);
  assert.equal(/morePanel\.hidden = /.test(app), false, "o ☰ não some no editor");
});

test("GUI-32: todo destino antigo tem um caminho para o novo", () => {
  const menus = new Set(Object.keys(MENU_HOME));
  for (const e of MOVED_ENTRIES) {
    assert.ok(menus.has(e.from) && menus.has(e.to), JSON.stringify(e));
    assert.ok(MENU_HOME[e.to].includes(e.action), `${e.old} → ${e.to}/${e.action}`);
    assert.equal(MENU_HOME[e.from].includes(e.old), false, `${e.old} ainda está em ${e.from}`);
    // o menu antigo tem um aviso que leva ao novo
    const hint = [...html.matchAll(/data-moved-to="([a-z]+)"/g)].map((m) => m[1]);
    assert.ok(hint.includes(e.to), `sem aviso para ${e.to}`);
  }
  for (const [id, to] of [["btn-file-moved", "app"], ["btn-account-moved", "app"], ["btn-menu-moved-results", "publish"]]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*data-moved-to="${to}"`), id);
  }
  // os avisos começam ocultos; o app só mostra enquanto movedHintsActive(versão)
  for (const m of html.matchAll(/<[^>]*\sdata-moved-group\b[^>]*>/g)) assert.match(m[0], /\shidden\b/, m[0]);
  for (const loc of SUPPORTED_LOCALES) {
    for (const key of ["moved.results", "moved.fileMenu", "moved.account"]) {
      assert.equal(typeof catalogs[loc][key], "string", `${loc} ${key}`);
      assert.match(catalogs[loc][key], key === "moved.results" ? /Publi/ : /☰/, `${loc} ${key}`);
    }
  }
});
