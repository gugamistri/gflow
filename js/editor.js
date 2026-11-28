import { popoverWithBalloon } from "./tour-schema/popoverVisibility.js";
import {
  IMAGE_CATALOG,
  createStepId,
  resolveImageSrc,
  shortImageLabel,
  ensureCustomImages,
  fileToDataUrl,
  ensureClickPoint,
  clickPointFromHotspot,
  clampClickToHotspot,
  followHotspot,
  hasHotspot,
  clickPointForCanvasClick,
  applyTheme,
  formToTheme,
  bindImage,
} from "./store.js";
import { stepImageAlt } from "./a11y.js";
import { createVideoStage } from "./videoStage.js";
import { createStepVideoEditor } from "./stepVideoEditor.js";
import { createCropTool } from "./cropTool.js";
import { createBlurTool } from "./blurTool.js";
import { stepVideo } from "./tour-schema/video.js";
import { createClickFxController } from "./clickFx.js";
import { clickDriverNext } from "./popoverFooter.js";
import {
  isTypingTarget,
  keyboardInsetShift,
  placePopoverBox,
  readInlineText,
  snapPopoverPlacement,
} from "./canvasEdit.js";
import { isCompactLandscape, isCompactTouch } from "./compact.js";
import { hasRichFormatting, renderRichText } from "./tour-schema/richText.js";
import { createRichTextToolbar } from "./richTextEditor.js";
import {
  TOUCH_DRAG_HOLD_MS,
  TOUCH_DRAG_SLOP,
  dropTargetAt,
  edgeScrollSpeed,
  insertBeforeFor,
} from "./filmDrag.js";
import {
  branchingAvailable as planBranchingAvailable,
  isPropsPanelShortcut,
  planToolbarOverflow,
  readPropsPanelOpen,
  stbPopPosition,
  writePropsPanelOpen,
} from "./editorLayout.js";
import {
  isPlausibleApiKey,
  defaultVoiceURI,
  narrationLanguage,
  voicesForLanguage,
  voiceForLanguage,
} from "./cartesia.js";
import { cartesiaKeyStatus, deleteCartesiaKey, putCartesiaKey } from "./cartesia-store.js";
import {
  buildChatMessages,
  buildStepContext,
  chatCompletions,
  defaultLlmSettings,
  isPlausibleLlmKey,
  listModels,
  LLM_DEFAULT_MODEL,
  LLM_PROVIDERS,
  normalizeBaseUrl,
  parseCopyJson,
  resolveProvider,
  shrinkImageDataUrl,
} from "./llm.js";
import {
  deleteLlmSettings,
  llmSettingsStatus,
  putLlmSettings,
  readLlmSettings,
} from "./llm-store.js";
import {
  CAPTION_PLAYBACK_RATES,
  DEFAULT_HOLD_SECONDS,
  NARRATION_VOICES,
  narrationVoiceId,
  narrationLanguageOf,
  ensureNarration,
  ensurePlayback,
  formatHoldClock,
  generateNarrationClips,
  minHoldSecondsForStep,
  normalizeCaptionPlaybackRate,
  playableNarrationClips,
  savedNarrationClips,
  slideKickerText,
  stopSpeech,
  tourHoldSeconds,
} from "./playback.js";
import { createThumbCache, shouldDownscaleSrc, thumbKey } from "./thumbs.js";
import { insertSceneAfter, moveScene, renumberScenes, sceneBlocks } from "./scenes.js";
import { isStepZoomEnabled } from "./zoomHighlight.js";
import { branchingEditorOptionsHtml, normalizeBranching, sceneChoicesHtml } from "./branching.js";
import { getLocale, t } from "./i18n.js";
import { getTranslation, projectI18n, setTranslation, textHash } from "./tour-schema/i18n.js";
import { completeHostedCopy, synthesizeHostedSpeech } from "./hosted.js";
import { cloneStepForPaste } from "./stepClipboard.js";
import { bindPlaybackModeControls, paintPlaybackMode } from "./playbackModeEditor.js";
import { getStepClipboard, putStepClipboard } from "./projects.js";
import {
  arrowSelection,
  captionVisibilityState,
  collectStepsForClipboard,
  deleteIndices,
  moveIndices,
  nextCaptionVisibility,
  normalizeIndices,
  nudgeBlockInsert,
  rangeIndices,
  toggleIndex,
} from "./stepSelection.js";

function ensureSceneLabels(demo) {
  if (!demo.sceneLabels || typeof demo.sceneLabels !== "object") {
    demo.sceneLabels = {};
  }
  return demo.sceneLabels;
}

function sceneLabel(demo, scene) {
  const n = Number(scene) || 1;
  const labels = ensureSceneLabels(demo);
  const fromDemo = labels[n] ?? labels[String(n)];
  if (fromDemo) return fromDemo;
  if (Object.keys(labels).length) return "";
  return n === 1 ? t("editor.defaultScene1") : "";
}

function setSceneLabel(demo, scene, name) {
  const labels = ensureSceneLabels(demo);
  const n = Number(scene) || 1;
  const text = String(name || "").trim() || t("filmstrip.scene", { n });
  delete labels[n];
  labels[String(n)] = text;
  return text;
}

const listThumbs = createThumbCache({ maxEdge: 320, quality: 0.7 });

function assignThumbs(cache, scope, root, pairs) {
  if (!cache || !root) return;
  cache.hold(scope, pairs);
  const seen = new Set();
  for (const pair of pairs) {
    if (!pair || seen.has(pair.key)) continue;
    seen.add(pair.key);
    const apply = (url) => {
      if (!url || !cache.holds(scope, pair.key)) return;
      const nodes = [];
      if (root.dataset?.thumb === pair.key) nodes.push(root);
      root.querySelectorAll?.(`img[data-thumb="${pair.key}"]`)?.forEach((img) => nodes.push(img));
      for (const img of nodes) {
        if (img.getAttribute("src") !== url) img.src = url;
      }
    };
    const ready = cache.peek(pair.key);
    if (ready) {
      apply(ready);
      continue;
    }
    cache.load(pair.key, pair.src).then((url) => {
      if (url) apply(url);
      else if (pair.fallback) apply(pair.src);
    });
  }
}

function stepListName(step) {
  return (
    step?.popover?.title ||
    step?.label ||
    (step?.type === "slide" ? t("editor.slideFallback") : t("editor.stepFallback"))
  );
}

function containSize(nw, nh, maxW, maxH) {
  const w0 = Math.max(1, nw || 16);
  const h0 = Math.max(1, nh || 9);
  const scale = Math.min(maxW / w0, maxH / h0);
  return { w: Math.round(w0 * scale), h: Math.round(h0 * scale) };
}

function mediaMaxBox(stage) {
  const styles = stage ? getComputedStyle(stage) : null;
  const padX = styles ? parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight) : 32;
  const maxW = Math.min(1200, Math.max(280, (stage?.clientWidth || 800) - (Number.isFinite(padX) ? padX : 32)));
  // why: no editor o palco divide a altura com título e barra de narração (--media-chrome no CSS).
  const chrome = styles ? parseFloat(styles.getPropertyValue("--media-chrome")) : NaN;
  const maxH = Math.max(200, window.innerHeight - (Number.isFinite(chrome) && chrome > 0 ? chrome : 160));
  return { maxW, maxH };
}

function referenceImageSrc(demo, step, resolve) {
  const steps = demo?.steps || [];
  const start = Math.max(0, steps.indexOf(step));
  const ordered = start ? [...steps.slice(0, start).reverse(), ...steps.slice(start + 1)] : steps.slice(1);
  for (const item of ordered) {
    if (item && item.type !== "slide" && item.image) return resolve(demo, item.image);
  }
  return "";
}

const imageSizeCache = new Map();

export function applySlideLayout(slideEl, step) {
  if (!slideEl) return;
  const align = step?.layout?.align;
  const valign = step?.layout?.valign;
  slideEl.dataset.align = align === "center" || align === "end" ? align : "start";
  slideEl.dataset.valign = valign === "top" || valign === "bottom" ? valign : "center";
}

export function sizeSlideLikeImage(slideEl, stage, demo, step, resolve) {
  if (!slideEl) return;
  const { maxW, maxH } = mediaMaxBox(stage);
  const paint = (nw, nh) => {
    const box = containSize(nw, nh, maxW, maxH);
    slideEl.style.width = box.w + "px";
    slideEl.style.height = box.h + "px";
  };
  const src = referenceImageSrc(demo, step, resolve);
  if (!src) {
    paint(16, 9);
    return;
  }
  const cached = imageSizeCache.get(src);
  if (cached) {
    paint(cached.w, cached.h);
    return;
  }
  paint(16, 9);
  const probe = new Image();
  probe.onload = () => {
    imageSizeCache.set(src, { w: probe.naturalWidth, h: probe.naturalHeight });
    paint(probe.naturalWidth, probe.naturalHeight);
    probe.onload = null;
    probe.removeAttribute("src");
  };
  probe.src = src;
}

function projectUsesCatalog(demo) {
  return (demo?.steps || []).some((step) => {
    const img = step?.image;
    return img && !img.startsWith("custom:") && !img.startsWith("data:") && !img.startsWith("blob:");
  });
}

export function createEditor(ctx) {
  const {
    getDemo,
    setDemo,
    getSelectedIndex,
    setSelectedIndex,
    toast,
    onPlayFrom,
    ensureHostedFeature,
    presentHostedFailure,
    showHostedBadge,
    prefersHostedGeneration,
    noteHostedUsage,
  } = ctx;

  // why: vídeo por link (YouTube/Vimeo) — campo no painel + prévia estática no canvas
  let videoEditor = null;
  let canvasVideo = null;
  function ensureVideoEditor() {
    videoEditor ||= createStepVideoEditor({
      getDemo,
      currentStep: () => currentStep(),
      toast,
      newImageId: () => createStepId().replace("step-", "img-"),
      defaultTitles: new Set(["", t("editor.newStep"), t("editor.newHighlight"), t("editor.newSlide")]),
      // why: o link de vídeo mora num popover da barra do passo (o painel lateral fica recolhido)
      openSection: () => openStbPop("video"),
      isSectionOpen: () => stbPopOpen("video"),
      closeSection: () => closeStbPops(),
      // why: "Vídeo" sem link ainda só muda a UI do passo (dados intactos)
      refresh: () => {
        syncForm();
        renderCanvas();
      },
      commit: () => {
        setDemo(getDemo());
        fillImageSelect();
        syncForm();
        renderCanvas();
        renderFilmstrip();
        onChange();
      },
    });
    return videoEditor;
  }
  /** Passo com mídia "vídeo" (inclui o modo pendente, antes de colar o link): sem narração, destaque nem clique. */
  function isVideoMedia(step) {
    return ensureVideoEditor().mediaKind(step) === "video";
  }
  function ensureCanvasVideo() {
    canvasVideo ||= createVideoStage({ frame: els.canvasFrame });
    return canvasVideo;
  }

  // why: enquadrar grava o recorte nos pixels; o print inteiro fica só neste navegador (cropStore.js)
  let cropTool = null;
  function ensureCropTool() {
    cropTool ||= createCropTool({
      getDemo,
      currentStep: () => currentStep(),
      projectId: () => String(getDemo()?.id || ""),
      t,
      toast,
      onCommit: () => {
        setDemo(getDemo());
        fillImageSelect();
        syncForm();
        renderCanvas();
        renderFilmstrip();
        onChange();
      },
    });
    return cropTool;
  }

  // why: desfoque gravado nos pixels; o original fica só neste navegador (blurStore.js)
  let blurTool = null;
  function ensureBlurTool() {
    blurTool ||= createBlurTool({
      frame: els.canvasFrame,
      image: els.canvasImage,
      getDemo,
      currentStep: () => currentStep(),
      projectId: () => String(getDemo()?.id || ""),
      t,
      toast,
      onActiveChange: (on) => {
        els.stbBlur?.classList.toggle("is-active", on);
        els.stbBlur?.setAttribute("aria-pressed", on ? "true" : "false");
      },
      onCommit: (info = {}) => {
        setDemo(getDemo());
        fillImageSelect();
        syncForm();
        renderCanvas();
        renderFilmstrip();
        onChange();
        ctx.onBlurCommitted?.(info);
      },
    });
    return blurTool;
  }

  function onChange() {
    renderEditorMetrics();
    ctx.onChange?.();
  }

  const els = {
    filmstrip: document.getElementById("filmstrip"),
    filmstripMetrics: document.getElementById("filmstrip-metrics"),
    canvasFrame: document.getElementById("canvas-frame"),
    canvasStage: document.getElementById("canvas-stage"),
    canvasEmpty: document.getElementById("canvas-empty"),
    canvasImage: document.getElementById("canvas-image"),
    canvasSlide: document.getElementById("canvas-slide"),
    canvasMissing: document.getElementById("canvas-missing"),
    slideKicker: document.getElementById("canvas-slide-kicker"),
    slideTitle: document.getElementById("canvas-slide-title"),
    slideBody: document.getElementById("canvas-slide-body"),
    hotspot: document.getElementById("hotspot"),
    clickPoint: document.getElementById("click-point"),
    clickFx: document.getElementById("editor-click-fx"),
    cursor: document.getElementById("editor-sim-cursor"),
    propType: document.getElementById("prop-type"),
    propImage: document.getElementById("prop-image"),
    propImageThumb: document.getElementById("prop-image-thumb"),
    propImageName: document.getElementById("prop-image-name"),
    propTitle: document.getElementById("prop-title"),
    propDescription: document.getElementById("prop-description"),
    propAlt: document.getElementById("prop-alt"),
    propAltDecorative: document.getElementById("prop-alt-decorative"),
    altChip: document.getElementById("alt-chip"),
    altPop: document.getElementById("alt-pop"),
    propCaption: document.getElementById("prop-caption"),
    propShowCaption: document.getElementById("prop-show-caption"),
    stbShowCaption: document.getElementById("stb-show-caption"),
    propHold: document.getElementById("prop-hold"),
    propHoldHint: document.getElementById("prop-hold-hint"),
    captionAudioFile: document.getElementById("caption-audio-file"),
    btnClearCaptionAudio: document.getElementById("btn-clear-caption-audio"),
    propSide: document.getElementById("prop-side"),
    propAlign: document.getElementById("prop-align"),
    labelSide: document.getElementById("label-side"),
    labelAlign: document.getElementById("label-align"),
    propSimulate: document.getElementById("prop-simulate-click"),
    propShowPopover: document.getElementById("prop-show-popover"),
    wrapSimulate: document.getElementById("wrap-simulate"),
    propZoom: document.getElementById("prop-zoom-highlight"),
    wrapZoom: document.getElementById("wrap-zoom"),
    propEnableBranching: document.getElementById("prop-enable-branching"),
    branchingFields: document.getElementById("branching-fields"),
    propBranchTitle: document.getElementById("prop-branch-title"),
    propBranchSubtitle: document.getElementById("prop-branch-subtitle"),
    branchingOptionsList: document.getElementById("branching-options-list"),
    btnAddBranchOpt: document.getElementById("btn-add-branch-opt"),
    propReturnBranch: document.getElementById("prop-return-branch"),
    wrapImage: document.getElementById("wrap-image"),
    canvasCaption: document.getElementById("canvas-caption"),
    editorPopover: document.getElementById("editor-popover"),
    popoverTitle: document.getElementById("canvas-popover-title"),
    popoverBody: document.getElementById("canvas-popover-body"),
    popoverProgress: document.getElementById("editor-popover-progress"),
    popoverNext: document.getElementById("editor-popover-next"),
    popoverGrip: document.getElementById("editor-popover-grip"),
    imagesFile: document.getElementById("images-file"),
    imageModal: document.getElementById("image-modal"),
    imageGrid: document.getElementById("image-grid"),
    imageSearch: document.getElementById("image-search"),
    propsPanel: document.getElementById("props-panel"),
    narrationEnabled: document.getElementById("narration-enabled"),
    narrationVoice: document.getElementById("narration-voice"),
    narrationVoiceId: document.getElementById("narration-voice-id"),
    narrationRate: document.getElementById("narration-rate"),
    narrationRateLabel: document.getElementById("narration-rate-label"),
    playbackDefaultHold: document.getElementById("playback-default-hold"),
    narrationBgName: document.getElementById("narration-bg-name"),
    narrationBgFile: document.getElementById("narration-bg-file"),
    btnNarrationBgClear: document.getElementById("btn-narration-bg-clear"),
    stepToolbar: document.getElementById("step-toolbar"),
    stbRow: document.getElementById("stb-row"),
    stbType: document.getElementById("stb-type"),
    stbImage: document.getElementById("stb-image"),
    stbGenerateCopy: document.getElementById("btn-step-generate-copy"),
    stbSide: document.getElementById("stb-side"),
    stbSideLabel: document.getElementById("stb-side-label"),
    stbAlign: document.getElementById("stb-align"),
    stbSimulate: document.getElementById("stb-simulate"),
    stbCrop: document.getElementById("stb-crop"),
    stbBlur: document.getElementById("stb-blur"),
    stbZoom: document.getElementById("stb-zoom"),
    stbBalloon: document.getElementById("stb-balloon"),
    stbBranching: document.getElementById("stb-branching"),
    stbVideo: document.getElementById("stb-video"),
    stbVideoPop: document.getElementById("stb-video-pop"),
    stbBranchPop: document.getElementById("stb-branch-pop"),
    stbHold: document.getElementById("stb-hold"),
    stbMore: document.getElementById("stb-more"),
    stbMenu: document.getElementById("stb-menu"),
    stbMenuGroups: document.getElementById("stb-menu-groups"),
    stbOpenPanel: document.getElementById("stb-open-panel"),
    narrationBar: document.getElementById("narration-bar"),
    toolbarPos: document.getElementById("toolbar-pos"),
    propsPos: document.getElementById("props-pos"),
    propsToggle: document.getElementById("btn-props-toggle"),
    propsRail: document.getElementById("props-rail"),
  };

  let suppressForm = false;
  let inlineStep = null;
  let popoverDrag = null;
  let popoverDirty = false;
  let dragMode = null;
  let dragStart = null;
  let filmDragFrom = null;
  let filmDragIndices = null;
  let filmDragKind = "step";
  /** Arraste por toque no celular: substitui as setas ← → que gastavam uma linha do cartão. */
  let touchDrag = null;
  let touchDragRaf = 0;
  let ignoreFilmClickTimer = 0;
  let pickMode = "replace"; // replace | createSteps
  let clickPointDragging = false;
  let previewDriver = null;
  /** @type {number[]} */
  let selectedIndices = [];
  let selectionAnchor = 0;
  /** @type {{ indices: number[], anchor: number, primary: number } | null} */
  let selectionBeforeContext = null;
  let contextSnapshotTimer = 0;
  let ignoreNextFilmClick = false;
  let filmMenuToken = 0;
  /** @type {HTMLElement | null} */
  let filmMenuEl = null;
  /** Passo em que o usuário pediu para escrever a narração mesmo com o texto oculto. */
  let forceCaptionStepId = null;


  /** Idioma em edição no canvas (PRD multi-idioma RF15); "" = origem. */
  let editLang = "";
  function activeEditLang() {
    const cfg = projectI18n(getDemo());
    if (!cfg || !editLang || editLang === cfg.defaultLang) return "";
    return cfg.langs.some((l) => l.lang === editLang) ? editLang : "";
  }
  function sourceText(step, field) {
    if (field === "title") return step.popover?.title || step.label || "";
    if (field === "description") return step.popover?.description || "";
    return step.caption || "";
  }
  function shownText(step, field) {
    const lang = activeEditLang();
    if (!lang) return sourceText(step, field);
    return getTranslation(getDemo(), "step", step.id, field, lang);
  }
  function shownPlaceholder(step, field, fallback) {
    return activeEditLang() ? sourceText(step, field) || fallback : fallback;
  }
  function setEditLang(lang) {
    editLang = lang || "";
    renderCanvas();
  }

  const clickFx = createClickFxController({
    frame: els.canvasFrame,
    hotspot: els.hotspot,
    cursor: els.cursor,
    clickFx: els.clickFx,
  });

  function currentStep() {
    const demo = getDemo();
    // why: o painel recolhível dispara "resize" no boot, antes de existir projeto aberto.
    if (!demo?.steps) return null;
    return demo.steps[getSelectedIndex()] || null;
  }

  function syncSelectionFromPrimary() {
    const demo = getDemo();
    const primary = getSelectedIndex();
    if (!demo.steps.length) {
      selectedIndices = [];
      selectionAnchor = 0;
      return;
    }
    // why: o render não pode recolocar a âncora no item ativo — Shift+seta encolhe a partir dela.
    const hadPrimary = selectedIndices.includes(primary);
    selectedIndices = normalizeIndices(
      hadPrimary ? selectedIndices : [primary],
      demo.steps.length
    );
    if (!selectedIndices.length) {
      selectedIndices = [Math.max(0, Math.min(primary, demo.steps.length - 1))];
    }
    const max = demo.steps.length - 1;
    const anchor = Number(selectionAnchor);
    if (!hadPrimary || !Number.isFinite(anchor) || anchor < 0 || anchor > max) {
      selectionAnchor = selectedIndices.includes(primary) ? primary : selectedIndices[selectedIndices.length - 1];
    }
  }

  function applySelection(indices, primary, opts = {}) {
    const demo = getDemo();
    const anchorBefore = selectionAnchor;
    selectedIndices = normalizeIndices(indices, demo.steps.length);
    if (!selectedIndices.length && demo.steps.length) {
      selectedIndices = [Math.max(0, Math.min(primary ?? 0, demo.steps.length - 1))];
    }
    const prim =
      primary != null && selectedIndices.includes(primary)
        ? primary
        : selectedIndices[selectedIndices.length - 1] ?? 0;
    setSelectedIndex(prim);
    if (opts.keepAnchor && demo.steps.length) {
      const max = demo.steps.length - 1;
      const anchor = Number(anchorBefore);
      selectionAnchor = Number.isFinite(anchor) ? Math.max(0, Math.min(max, anchor)) : prim;
    } else {
      selectionAnchor = prim;
    }
  }

  function selectedSteps() {
    syncSelectionFromPrimary();
    return selectedIndices;
  }

  function fillImageSelect() {
    const demo = getDemo();
    ensureCustomImages(demo);
    const custom = Object.entries(demo.customImages).map(
      ([id, meta]) => `<option value="custom:${id}">${escapeHtml(meta.name || id)}</option>`
    );
    const catalog = projectUsesCatalog(demo)
      ? IMAGE_CATALOG.map(
          (path) => `<option value="${escapeAttr(path)}">${escapeHtml(path)}</option>`
        )
      : [];
    els.propImage.innerHTML =
      `<option value="">${escapeHtml(t("props.noImage"))}</option>` + [...custom, ...catalog].join("");
  }

  function readChoice(group, fallback) {
    const active = [...(group?.querySelectorAll(".is-active") || [])].find((btn) => !btn.hidden);
    return active?.dataset.value || fallback;
  }

  function setChoice(group, value) {
    if (!group) return;
    group.querySelectorAll("[data-value]").forEach((btn) => {
      const on = btn.dataset.value === value;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function renderEditorMetrics() {
    const el = els.filmstripMetrics;
    if (!el) return;
    const demo = getDemo();
    const steps = Array.isArray(demo?.steps) ? demo.steps : [];
    const time = formatHoldClock(tourHoldSeconds(demo));
    const full =
      steps.length === 1
        ? t("editor.metricsOne", { time })
        : t("editor.metricsMany", { n: steps.length, time });
    const count =
      steps.length === 1 ? t("editor.stepsOne") : t("editor.stepsMany", { n: steps.length });
    // why: no desktop o "Passo x de y" já está na barra do canvas — o topo da filmstrip mostra só a duração.
    // No celular (sem essa barra) o total de passos continua ao lado, como antes.
    const compact = isCompactTouch();
    const label = compact ? full : t("editor.durationAria", { time });
    el.innerHTML =
      `<svg class="metrics-ico" aria-hidden="true"><use href="#i-clock"></use></svg>` +
      `<span class="metrics-label">${escapeHtml(t("editor.durationLabel"))}</span>` +
      `<strong class="metrics-time">${escapeHtml(time)}</strong>` +
      `<span class="metrics-count">${escapeHtml(count)}</span>`;
    el.setAttribute("aria-label", label);
    // why: o title nativo abria por cima do rótulo "Duração"; no desktop a dica é desenhada pelo CSS, abaixo da barra.
    if (compact) {
      el.title = full;
      delete el.dataset.tip;
    } else {
      el.removeAttribute("title");
      el.dataset.tip = t("editor.durationTitle");
    }
    paintStepPosition();
  }

  function paintStepPosition() {
    const demo = getDemo();
    const total = Array.isArray(demo?.steps) ? demo.steps.length : 0;
    const current = total ? Math.min(total, getSelectedIndex() + 1) : 0;
    if (els.toolbarPos) els.toolbarPos.textContent = total ? t("toolbar.pos", { current, total }) : "";
    if (els.propsPos) els.propsPos.textContent = total ? t("player.of", { current, total }) : "";
  }

  function syncImageButton() {
    const demo = getDemo();
    const step = currentStep();
    if (!step || step.type === "slide") {
      listThumbs.hold("prop", []);
      return;
    }
    const src = resolveImageSrc(demo, step.image);
    const label = shortImageLabel(step.image, demo);
    els.propImageName.textContent = label;
    if (!src) {
      listThumbs.hold("prop", []);
      els.propImageThumb.hidden = true;
      els.propImageThumb.removeAttribute("src");
      delete els.propImageThumb.dataset.thumb;
      return;
    }
    els.propImageThumb.hidden = false;
    if (shouldDownscaleSrc(src)) {
      const key = thumbKey(src);
      els.propImageThumb.dataset.thumb = key;
      if (!listThumbs.peek(key)) els.propImageThumb.removeAttribute("src");
      assignThumbs(listThumbs, "prop", els.propImageThumb, [{ key, src }]);
      return;
    }
    listThumbs.hold("prop", []);
    delete els.propImageThumb.dataset.thumb;
    els.propImageThumb.src = src;
  }

  function renderFilmstrip() {
    const demo = getDemo();
    const selected = getSelectedIndex();
    syncSelectionFromPrimary();
    const selectedSet = new Set(selectedIndices);
    renderEditorMetrics();
    if (!demo.steps.length) {
      els.filmstrip.innerHTML = `<p class="film-hint">${escapeHtml(t("filmstrip.empty"))}</p>`;
      listThumbs.hold("film", []);
      return;
    }
    let html = fixedCardHtml("start", demo.startStep);
    let lastScene = null;
    const filmPairs = [];
    const lastIndex = demo.steps.length - 1;
    // why: no celular em pé a filmstrip é uma faixa horizontal; deitado (e no desktop) é coluna
    const horizontalStrip = isCompactTouch() && !isCompactLandscape();
    const upLabel = escapeAttr(t(horizontalStrip ? "filmstrip.moveLeft" : "filmstrip.moveUp"));
    const downLabel = escapeAttr(t(horizontalStrip ? "filmstrip.moveRight" : "filmstrip.moveDown"));
    const upGlyph = horizontalStrip ? "←" : "↑";
    const downGlyph = horizontalStrip ? "→" : "↓";
    const removeLabel = escapeAttr(t("filmstrip.remove"));
    const menuLabel = escapeAttr(t("filmstrip.menu"));

    demo.steps.forEach((step, index) => {
      if (step.scene !== lastScene) {
        lastScene = step.scene;
        const label = sceneLabel(demo, step.scene);
        const sceneText = `${t("filmstrip.scene", { n: step.scene })}${label ? ` · ${label}` : ""}`;
        html += `<div class="film-scene" data-scene="${Number(step.scene) || 1}" draggable="true" title="${escapeAttr(sceneText)}">
          <span class="film-grip" aria-hidden="true">⋮⋮</span>
          <span class="film-scene-label" data-action="rename-scene-inline" data-scene="${Number(step.scene) || 1}" title="${escapeAttr(`${sceneText} — ${t("filmstrip.sceneRename")}`)}">${escapeHtml(t("filmstrip.scene", { n: step.scene }))}${label ? ` · ${escapeHtml(label)}` : ""}</span>
        </div>`;
      }
      const src = resolveImageSrc(demo, step.image);
      let thumb;
      if (step.type === "slide") {
        thumb = `<div class="film-thumb-slide film-thumb-is-slide"><svg aria-hidden="true"><use href="#i-slide"></use></svg><span>SLIDE</span></div>`;
      } else if (!src) {
        thumb = `<div class="film-thumb-slide">—</div>`;
      } else if (shouldDownscaleSrc(src)) {
        const key = thumbKey(src);
        filmPairs.push({ key, src });
        const ready = listThumbs.peek(key);
        thumb = `<img data-thumb="${key}"${ready ? ` src="${escapeAttr(ready)}"` : ""} alt="" loading="lazy" decoding="async" draggable="false" />`;
      } else {
        thumb = `<img src="${escapeAttr(src)}" alt="" loading="lazy" decoding="async" draggable="false" />`;
      }
      const classes = [
        "film-item",
        index === selected ? "is-active" : "",
        selectedSet.has(index) ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ");
      html += `
        <div class="${classes}"
             data-index="${index}"
             draggable="true"
             role="button"
             tabindex="0"
             title="${escapeAttr(stepListName(step))}"
             aria-label="${escapeAttr(stepListName(step))}"
             aria-selected="${selectedSet.has(index) ? "true" : "false"}">
          <span class="film-grip" aria-hidden="true">⋮⋮</span>
          ${thumb}
          <div class="film-meta">
            <strong>${escapeHtml(stepListName(step))}</strong>
          </div>
          <div class="film-actions">
            <button type="button" class="film-action-move" data-action="up" ${index === 0 ? "disabled" : ""} title="${upLabel}" aria-label="${upLabel}">${upGlyph}</button>
            <button type="button" class="film-action-move" data-action="down" ${index === lastIndex ? "disabled" : ""} title="${downLabel}" aria-label="${downLabel}">${downGlyph}</button>
            <button type="button" class="film-action-close" data-action="delete" title="${removeLabel}" aria-label="${removeLabel}">×</button>
            <button type="button" class="film-action-menu" data-action="menu" title="${menuLabel}" aria-label="${menuLabel}">⋯</button>
          </div>
        </div>`;
    });

    html += fixedCardHtml("end", demo.endStep);

    els.filmstrip.innerHTML = html;
    els.filmstrip.querySelectorAll("img").forEach((img) => {
      img.addEventListener("error", () => {
        if (!img.getAttribute("src")) return;
        img.replaceWith(Object.assign(document.createElement("div"), {
          className: "film-thumb-slide",
          textContent: "—",
        }));
      });
    });
    assignThumbs(listThumbs, "film", els.filmstrip, filmPairs);
  }

  /** Cartão fixo (início/fim): sem data-index, então arrastar, selecionar e excluir o ignoram. */
  function fixedCardHtml(kind, config) {
    const on = Boolean(config?.enabled);
    const name = t(`fixed.${kind}.card`);
    const state = on ? t("fixed.on") : t("fixed.off");
    const pro =
      kind === "start" && !ctx.viewerIsPro?.()
        ? `<span class="pro-badge"><svg class="pro-badge-crown" aria-hidden="true"><use href="#i-crown"></use></svg><span>${escapeHtml(t("billing.badge"))}</span></span>`
        : "";
    const label = `${name} · ${state} — ${t("fixed.pinnedHint")}`;
    return `
        <div class="film-fixed film-fixed-${kind}${on ? " is-on" : ""}" data-fixed="${kind}" role="button" tabindex="0"
             title="${escapeAttr(label)}" aria-label="${escapeAttr(label)}">
          <span class="film-fixed-icon" aria-hidden="true">${kind === "start" ? "▶" : "⚑"}</span>
          <span class="film-fixed-text">
            <strong>${escapeHtml(name)}${pro}</strong>
            <small>${escapeHtml(state)}</small>
          </span>
          <span class="film-fixed-pin" aria-hidden="true" title="${escapeAttr(t("fixed.pinnedHint"))}">📌</span>
        </div>`;
  }

  function syncSideAlignControls(step) {
    const isSlide = step?.type === "slide";
    const scope = isSlide ? "slide" : "screen";
    if (els.labelSide) els.labelSide.textContent = isSlide ? t("props.vertical") : t("props.side");
    if (els.propSide) {
      els.propSide.setAttribute("aria-label", isSlide ? t("props.vertical") : t("props.side"));
      els.propSide.querySelectorAll("[data-scope]").forEach((btn) => {
        btn.hidden = btn.dataset.scope !== scope;
      });
    }
    if (els.propAlign) {
      const titles = isSlide
        ? { start: t("props.left"), center: t("props.center"), end: t("props.right") }
        : { start: t("props.start"), center: t("props.center"), end: t("props.end") };
      els.propAlign.querySelectorAll("[data-value]").forEach((btn) => {
        const label = titles[btn.dataset.value];
        if (!label) return;
        btn.title = label;
        btn.setAttribute("aria-label", label);
      });
    }
    if (isSlide) {
      setChoice(els.propSide, step.layout?.valign || "center");
      setChoice(els.propAlign, step.layout?.align || "start");
    } else {
      setChoice(els.propSide, step.popover?.side || "bottom");
      setChoice(els.propAlign, step.popover?.align || "center");
    }
    if (els.wrapSimulate) els.wrapSimulate.hidden = !!isSlide;
    if (els.wrapZoom) els.wrapZoom.hidden = !!isSlide;
  }

  function syncForm() {
    const step = currentStep();
    const demo = getDemo();
    ensurePlayback(demo);
    ensureNarration(demo);
    if (!step) {
      if (els.propsPanel) els.propsPanel.classList.add("is-disabled");
      syncNarrationPanel();
      return;
    }
    if (els.propsPanel) els.propsPanel.classList.remove("is-disabled");
    suppressForm = true;
    fillImageSelect();
    setChoice(els.propType, step.type === "slide" ? "slide" : "screen");
    if (step.image) els.propImage.value = step.image;
    else els.propImage.value = "";
    els.propTitle.value = step.popover?.title || step.label || "";
    els.propDescription.value = step.popover?.description || "";
    if (els.propAlt) {
      els.propAlt.value = step.alt || "";
      els.propAlt.disabled = step.altDecorative === true;
    }
    if (els.propAltDecorative) els.propAltDecorative.checked = step.altDecorative === true;
    if (els.propCaption) els.propCaption.value = step.caption || "";
    if (els.propShowCaption) els.propShowCaption.checked = step.showCaption !== false;
    if (els.propHold) {
      const custom = Number(step.holdSeconds);
      els.propHold.value =
        Number.isFinite(custom) && custom > 0 ? String(custom) : "";
      els.propHold.placeholder = String(demo.playback.defaultHoldSeconds);
    }
    els.propSimulate.checked = step.simulateClick !== false;
    if (els.propShowPopover) els.propShowPopover.checked = step.popover?.hidden !== true;
    // why: o checkbox guarda só a escolha explícita; o player aplica smart default quando o campo está indefinido
    if (els.propZoom) els.propZoom.checked = step.zoomHighlight === true;
    syncBranchingForm(step);
    syncSideAlignControls(step);
    syncPropsSections(step);
    syncImageButton();
    ensureVideoEditor().sync(step);
    {
      // passo de vídeo: sem clique simulado nem zoom (o destaque é o próprio vídeo)
      const isVideo = isVideoMedia(step);
      document.getElementById("wrap-simulate")?.toggleAttribute("hidden", isVideo);
      document.getElementById("wrap-zoom")?.toggleAttribute("hidden", isVideo);
      document.getElementById("wrap-show-popover")?.toggleAttribute("hidden", isVideo || step.type === "slide");
    }
    syncNarrationPanel();
    syncCaptionAudio();
    suppressForm = false;
  }

  const captionPlayer = {
    audio: null,
    clips: [],
    durations: [],
    index: 0,
    rate: 1,
    playing: false,
    seeking: false,
    key: "",
    stepId: "",
    loadToken: 0,
  };

  function formatClock(seconds) {
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const whole = Math.floor(safe + 1e-6);
    const minutes = Math.floor(whole / 60);
    const remain = whole % 60;
    return `${minutes}:${String(remain).padStart(2, "0")}`;
  }

  function formatRate(rate) {
    const n = normalizeCaptionPlaybackRate(rate);
    return `${Number.isInteger(n) ? String(n) : String(n)}×`;
  }

  function clipsKey(clips) {
    return clips.map((url) => `${url.length}:${url.slice(-24)}`).join("|");
  }

  function captionTotal() {
    if (captionPlayer.durations.length) {
      return captionPlayer.durations.reduce((sum, n) => sum + n, 0);
    }
    const stored = Number(currentStep()?.narrationAudio?.durationSeconds);
    return Number.isFinite(stored) && stored > 0 ? stored : 0;
  }

  function captionPosition() {
    if (!captionPlayer.audio || !captionPlayer.durations.length) return 0;
    const base = captionPlayer.durations
      .slice(0, captionPlayer.index)
      .reduce((sum, n) => sum + n, 0);
    return base + (captionPlayer.audio.currentTime || 0);
  }

  function detachCaptionAudio() {
    const audio = captionPlayer.audio;
    if (!audio) return;
    audio.pause();
    audio.onloadedmetadata = null;
    audio.ontimeupdate = null;
    audio.onended = null;
    audio.removeAttribute("src");
    audio.load();
    captionPlayer.audio = null;
  }

  function stopCaptionPlayer() {
    captionPlayer.playing = false;
    captionPlayer.seeking = false;
    captionPlayer.index = 0;
    captionPlayer.clips = [];
    captionPlayer.durations = [];
    captionPlayer.key = "";
    captionPlayer.stepId = "";
    captionPlayer.loadToken += 1;
    detachCaptionAudio();
    renderCaptionPlayer();
  }

  function pauseCaption() {
    captionPlayer.playing = false;
    captionPlayer.audio?.pause();
    renderCaptionPlayer();
  }

  function measureClipDurations(clips) {
    return Promise.all(
      clips.map(
        (url) =>
          new Promise((resolve) => {
            if (typeof Audio === "undefined") {
              resolve(0);
              return;
            }
            const audio = new Audio();
            let settled = false;
            const finish = (value) => {
              if (settled) return;
              settled = true;
              audio.onloadedmetadata = null;
              audio.onerror = null;
              audio.removeAttribute("src");
              audio.load();
              resolve(Number.isFinite(value) && value > 0 && value !== Infinity ? value : 0);
            };
            audio.preload = "metadata";
            audio.onloadedmetadata = () => finish(audio.duration);
            audio.onerror = () => finish(0);
            setTimeout(() => finish(0), 8000);
            audio.src = url;
          })
      )
    );
  }

  function storedClipDurations(step, clips) {
    const stored = step?.narrationAudio?.clipDurations;
    if (!Array.isArray(stored) || stored.length !== clips.length) return null;
    if (!stored.every((n) => Number.isFinite(n) && n > 0)) return null;
    return stored.slice();
  }

  function persistCaptionTiming(step) {
    const audio = step?.narrationAudio;
    if (!audio || !captionPlayer.durations.length) return false;
    const total = captionPlayer.durations.reduce((sum, n) => sum + n, 0);
    const same =
      audio.durationSeconds === total &&
      Array.isArray(audio.clipDurations) &&
      audio.clipDurations.length === captionPlayer.durations.length &&
      audio.clipDurations.every((n, i) => n === captionPlayer.durations[i]);
    audio.clipDurations = captionPlayer.durations.slice();
    audio.durationSeconds = total;
    return !same;
  }

  function writeHoldFromInput(step, clampHold) {
    const demo = getDemo();
    ensurePlayback(demo);
    const floor = minHoldSecondsForStep(step, demo);
    const holdRaw = els.propHold?.value?.trim();
    if (holdRaw) {
      const hold = Number(holdRaw);
      if (Number.isFinite(hold) && hold > 0) {
        if (floor != null && hold < floor) {
          if (clampHold) {
            step.holdSeconds = floor;
            if (els.propHold) els.propHold.value = String(floor);
          }
          return;
        }
        step.holdSeconds = hold;
        return;
      }
    }
    if (clampHold && floor != null) {
      const fallback = Number(demo.playback.defaultHoldSeconds) || DEFAULT_HOLD_SECONDS;
      if (fallback < floor) {
        step.holdSeconds = floor;
        if (els.propHold) els.propHold.value = String(floor);
        return;
      }
    }
    if (!holdRaw || clampHold) delete step.holdSeconds;
  }

  function enforceHoldFloor(step) {
    const demo = getDemo();
    if (!demo || !step) return false;
    ensurePlayback(demo);
    const floor = minHoldSecondsForStep(step, demo);
    syncHoldChrome(step, floor);
    if (floor == null) return false;
    const current = Number(step.holdSeconds);
    const hasCustom = Number.isFinite(current) && current > 0;
    const effective = hasCustom ? current : Number(demo.playback.defaultHoldSeconds) || DEFAULT_HOLD_SECONDS;
    if (effective >= floor) return false;
    step.holdSeconds = floor;
    if (els.propHold && currentStep() === step && document.activeElement !== els.propHold) {
      const was = suppressForm;
      suppressForm = true;
      els.propHold.value = String(floor);
      suppressForm = was;
    }
    return true;
  }

  function syncHoldChrome(step, floor = minHoldSecondsForStep(step, getDemo())) {
    const demo = getDemo();
    if (!demo) return;
    ensurePlayback(demo);
    if (els.propHold) {
      els.propHold.min = String(floor || 1);
      els.propHold.max = String(Math.max(120, floor || 1));
      if (!els.propHold.value) {
        els.propHold.placeholder = String(demo.playback.defaultHoldSeconds);
      }
    }
    if (!els.propHoldHint) return;
    if (floor) {
      els.propHoldHint.hidden = false;
      els.propHoldHint.textContent = t("props.holdMin", { n: floor });
      return;
    }
    els.propHoldHint.hidden = true;
    els.propHoldHint.textContent = "";
  }

  function renderCaptionPlayer() {
    const player = document.getElementById("caption-player");
    const seek = document.getElementById("caption-seek");
    const timeEl = document.getElementById("caption-time");
    const durationEl = document.getElementById("caption-duration");
    const playBtn = document.getElementById("btn-caption-play");
    const rateBtn = document.getElementById("btn-caption-rate");
    if (!player) return;
    const total = captionTotal();
    const pos = captionPlayer.seeking && seek
      ? (Number(seek.value || 0) / 1000) * total
      : captionPosition();
    const ratio = total > 0 ? Math.min(1, Math.max(0, pos / total)) : 0;
    if (seek) {
      seek.disabled = !total;
      seek.style.setProperty("--pct", `${ratio * 100}%`);
      if (!captionPlayer.seeking) seek.value = String(Math.round(ratio * 1000));
    }
    if (timeEl) timeEl.textContent = formatClock(pos);
    if (durationEl) durationEl.textContent = formatClock(total);
    if (playBtn) {
      const playing = captionPlayer.playing;
      playBtn.disabled = !captionPlayer.clips.length || !total;
      playBtn.setAttribute("aria-label", playing ? t("canvas.pause") : t("canvas.play"));
      playBtn.setAttribute("aria-pressed", playing ? "true" : "false");
      playBtn.classList.toggle("is-playing", playing);
    }
    if (rateBtn) {
      const label = formatRate(captionPlayer.rate);
      rateBtn.textContent = label;
      rateBtn.setAttribute("aria-label", t("props.playbackRate", { rate: label }));
    }
  }

  function mountCaptionClip(index) {
    detachCaptionAudio();
    const audio = new Audio();
    audio.preload = "auto";
    audio.src = captionPlayer.clips[index];
    audio.playbackRate = captionPlayer.rate;
    captionPlayer.index = index;
    captionPlayer.audio = audio;
    audio.ontimeupdate = () => renderCaptionPlayer();
    audio.onended = () => {
      onCaptionClipEnded();
    };
    audio.onloadedmetadata = () => {
      const duration = audio.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      if (captionPlayer.durations[index] === duration) return;
      captionPlayer.durations[index] = duration;
      const step = currentStep();
      if (!step) return;
      const timingChanged = persistCaptionTiming(step);
      const holdChanged = enforceHoldFloor(step);
      if (timingChanged || holdChanged) onChange();
      renderCaptionPlayer();
    };
    return audio;
  }

  async function onCaptionClipEnded() {
    if (!captionPlayer.playing) return;
    const next = captionPlayer.index + 1;
    if (next >= captionPlayer.clips.length) {
      captionPlayer.playing = false;
      captionPlayer.index = 0;
      if (captionPlayer.clips.length) {
        const audio = mountCaptionClip(0);
        const reset = () => {
          try {
            audio.currentTime = 0;
          } catch {
            /* metadata ainda não chegou */
          }
          renderCaptionPlayer();
        };
        if (audio.readyState >= 1) reset();
        else audio.addEventListener("loadedmetadata", reset, { once: true });
      }
      renderCaptionPlayer();
      return;
    }
    const audio = mountCaptionClip(next);
    try {
      await audio.play();
    } catch {
      captionPlayer.playing = false;
    }
    renderCaptionPlayer();
  }

  async function seekCaption(ratio) {
    const total = captionTotal();
    if (!total || !captionPlayer.durations.length) return;
    const target = Math.min(total, Math.max(0, ratio * total));
    let acc = 0;
    let index = captionPlayer.durations.length - 1;
    for (let i = 0; i < captionPlayer.durations.length; i += 1) {
      if (acc + captionPlayer.durations[i] >= target - 0.01) {
        index = i;
        break;
      }
      acc += captionPlayer.durations[i];
    }
    const local = Math.max(0, target - acc);
    const playing = captionPlayer.playing;
    if (!captionPlayer.audio || captionPlayer.index !== index) mountCaptionClip(index);
    const audio = captionPlayer.audio;
    const apply = () => {
      try {
        audio.currentTime = Math.min(local, Math.max(0, (audio.duration || local) - 0.05));
      } catch {
        /* ignora seek antes dos metadados */
      }
      audio.playbackRate = captionPlayer.rate;
      if (playing) {
        audio.play().catch(() => {
          captionPlayer.playing = false;
          renderCaptionPlayer();
        });
      }
      renderCaptionPlayer();
    };
    if (audio.readyState >= 1) apply();
    else audio.addEventListener("loadedmetadata", apply, { once: true });
  }

  async function toggleCaptionPlayback() {
    if (!captionPlayer.clips.length || !captionTotal()) return;
    if (captionPlayer.playing) {
      captionPlayer.playing = false;
      captionPlayer.audio?.pause();
      renderCaptionPlayer();
      return;
    }
    stopSpeech();
    if (!captionPlayer.audio) mountCaptionClip(captionPlayer.index || 0);
    const audio = captionPlayer.audio;
    audio.playbackRate = captionPlayer.rate;
    captionPlayer.playing = true;
    try {
      await audio.play();
    } catch {
      captionPlayer.playing = false;
    }
    renderCaptionPlayer();
  }

  function cycleCaptionRate() {
    const step = currentStep();
    if (!step?.narrationAudio) return;
    const current = normalizeCaptionPlaybackRate(captionPlayer.rate);
    const index = CAPTION_PLAYBACK_RATES.indexOf(current);
    const next = CAPTION_PLAYBACK_RATES[(index + 1) % CAPTION_PLAYBACK_RATES.length];
    captionPlayer.rate = next;
    step.narrationAudio.playbackRate = next;
    if (captionPlayer.audio) captionPlayer.audio.playbackRate = next;
    enforceHoldFloor(step);
    renderCaptionPlayer();
    onChange();
  }

  async function primeCaptionDurations(step, clips) {
    const token = ++captionPlayer.loadToken;
    const stored = storedClipDurations(step, clips);
    if (stored) {
      captionPlayer.durations = stored;
      const changed = persistCaptionTiming(step);
      const holdChanged = enforceHoldFloor(step);
      if (changed || holdChanged) onChange();
      renderCaptionPlayer();
      return;
    }
    const durations = await measureClipDurations(clips);
    if (token !== captionPlayer.loadToken || currentStep() !== step) return;
    captionPlayer.durations = durations;
    const changed = persistCaptionTiming(step);
    const holdChanged = enforceHoldFloor(step);
    if (changed || holdChanged) onChange();
    renderCaptionPlayer();
  }

  function syncCaptionAudio() {
    const step = currentStep();
    const demo = getDemo();
    const statusEl = document.getElementById("caption-audio-status");
    const player = document.getElementById("caption-player");
    const actionsEl = document.getElementById("caption-audio-actions");
    const generateBtn = document.getElementById("btn-generate-caption");
    const uploadBtn = document.getElementById("btn-upload-caption");
    const clearBtn = els.btnClearCaptionAudio;
    // why: passo com vídeo não tem narração (o som e a legenda vêm do vídeo) — some tudo de narração
    const narrates = !!step && !isVideoMedia(step);
    const hasText = narrates && String(step?.caption || "").trim().length > 0;
    const clips = step && demo && narrates ? savedNarrationClips(step, demo) : [];
    const narrWrite = document.getElementById("btn-narr-write");
    if (narrWrite) narrWrite.hidden = !narrates;

    // why: o interruptor do painel fica sempre à vista (#46/#47 o esconderam na barra, só com ícone); o atalho da barra só com texto
    if (els.stbShowCaption) els.stbShowCaption.hidden = !hasText;
    if (generateBtn) generateBtn.hidden = !hasText;
    if (uploadBtn) uploadBtn.hidden = !hasText;
    if (clearBtn) clearBtn.hidden = !clips.length;
    if (actionsEl) actionsEl.hidden = !hasText && !clips.length;
    syncNarrationBar(clips.length > 0);

    if (!clips.length) {
      stopCaptionPlayer();
      if (player) player.hidden = true;
      syncHoldChrome(step);
      if (!statusEl) return;
      if (!hasText) {
        statusEl.hidden = true;
        return;
      }
      const hasStaleTts =
        step?.narrationAudio?.source !== "upload" &&
        Array.isArray(step?.narrationAudio?.clips) &&
        step.narrationAudio.clips.length;
      if (hasStaleTts) {
        statusEl.hidden = false;
        statusEl.textContent = t("props.audioStale");
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = t("props.noAudio");
      return;
    }
    if (player) player.hidden = false;
    if (statusEl) {
      const name = step.narrationAudio?.name;
      if (step.narrationAudio?.source === "upload" && name) {
        statusEl.hidden = false;
        statusEl.textContent = name;
      } else {
        statusEl.hidden = true;
      }
    }
    const key = clipsKey(clips);
    if (captionPlayer.key !== key || captionPlayer.stepId !== step.id) {
      detachCaptionAudio();
      captionPlayer.playing = false;
      captionPlayer.seeking = false;
      captionPlayer.index = 0;
      captionPlayer.clips = clips.slice();
      captionPlayer.durations = [];
      captionPlayer.key = key;
      captionPlayer.stepId = step.id || "";
      captionPlayer.rate = normalizeCaptionPlaybackRate(step.narrationAudio?.playbackRate);
      if (step.narrationAudio) step.narrationAudio.playbackRate = captionPlayer.rate;
      renderCaptionPlayer();
      primeCaptionDurations(step, clips);
      return;
    }
    captionPlayer.rate = normalizeCaptionPlaybackRate(step.narrationAudio?.playbackRate);
    enforceHoldFloor(step);
    renderCaptionPlayer();
  }

  /** why: a barra de baixo é só para ouvir — aparece apenas quando o passo tem áudio. */
  function syncNarrationBar(hasAudio) {
    const bar = els.narrationBar;
    if (!bar) return;
    const step = currentStep();
    const show = !!step && !!hasAudio && editingCanvas() && !isCompactTouch();
    document.getElementById("view-editor")?.classList.toggle("has-narration-bar", show);
    if (bar.hidden === !show) return;
    bar.hidden = !show;
    // O canvas muda de altura: reposiciona destaque e balão.
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }

  function syncNarrationPanel() {
    const demo = getDemo();
    if (!demo) return;
    ensurePlayback(demo);
    ensureNarration(demo);
    if (els.narrationEnabled) els.narrationEnabled.checked = demo.narration.enabled !== false;
    if (els.narrationRate) {
      els.narrationRate.value = String(demo.narration.rate ?? 1);
      if (els.narrationRateLabel) {
        els.narrationRateLabel.textContent = `${Number(els.narrationRate.value).toFixed(1)}×`;
      }
    }
    if (els.playbackDefaultHold) {
      els.playbackDefaultHold.value = String(demo.playback.defaultHoldSeconds || DEFAULT_HOLD_SECONDS);
    }
    paintPlaybackMode(document, demo, t);
    fillVoiceSelect(demo.narration.voiceURI);
    fillVoiceIdSelect(demo);
    const bg = demo.narration.background;
    if (els.narrationBgName) {
      els.narrationBgName.textContent = bg?.name || t("narration.noFile");
    }
    if (els.btnNarrationBgClear) els.btnNarrationBgClear.hidden = !bg?.dataUrl;
  }

  function fillVoiceSelect(selectedURI) {
    if (!els.narrationVoice) return;
    const current = els.narrationVoice.value;
    const prefer = selectedURI || current || defaultVoiceURI();
    els.narrationVoice.innerHTML = "";
    NARRATION_VOICES.forEach((voice) => {
      const opt = document.createElement("option");
      opt.value = voice.id;
      opt.textContent = t(voice.labelKey || "cartesia.voice.pt-BR");
      els.narrationVoice.appendChild(opt);
    });
    if ([...els.narrationVoice.options].some((o) => o.value === prefer)) {
      els.narrationVoice.value = prefer;
    } else {
      els.narrationVoice.value = defaultVoiceURI();
    }
  }

  /** why: o seletor de voz só mostra vozes nativas do idioma da narração. */
  function fillVoiceIdSelect(demo) {
    const select = els.narrationVoiceId;
    if (!select) return;
    const lang = narrationLanguage(els.narrationVoice?.value || demo.narration.voiceURI);
    const chosen = voiceForLanguage(lang, demo.narration.voices?.[lang]);
    select.innerHTML = "";
    select.dataset.language = lang;
    voicesForLanguage(lang).forEach((voice, i) => {
      const opt = document.createElement("option");
      opt.value = voice.id;
      opt.textContent = i === 0 ? `${voice.name} · ${t("narration.voiceDefault")}` : voice.name;
      select.appendChild(opt);
    });
    if (![...select.options].some((o) => o.value === chosen)) {
      const opt = document.createElement("option");
      opt.value = chosen;
      opt.textContent = chosen.slice(0, 8);
      select.appendChild(opt);
    }
    select.value = chosen;
  }

  function editingCanvas() {
    return !document.getElementById("view-editor")?.classList.contains("is-presenting");
  }

  let richToolbar = null;

  function inlineFields() {
    return [els.slideTitle, els.slideBody, els.canvasCaption, els.popoverTitle, els.popoverBody];
  }

  function releaseInlineFocusIfStepChanged(step) {
    if (step === inlineStep) return;
    const active = document.activeElement;
    if (active?.dataset?.inline) active.blur();
    inlineStep = step || null;
  }

  function syncInlinePlaceholder(el, value, editing) {
    const ph = el?.dataset?.ph ? document.getElementById(el.dataset.ph) : null;
    if (!ph) return;
    ph.hidden = !(editing && !String(value ?? "").trim());
  }

  function paintInline(el, text, { editing, placeholder, label }) {
    if (!el) return;
    const value = String(text ?? "");
    if (placeholder) {
      const ph = el.dataset.ph ? document.getElementById(el.dataset.ph) : null;
      if (ph) ph.textContent = placeholder;
    }
    if (label) el.setAttribute("aria-label", label);
    const flag = editing ? "true" : "false";
    if (el.contentEditable !== flag) el.contentEditable = flag;
    el.spellcheck = !!editing;
    const focused = document.activeElement === el;
    if (!focused) paintInlineValue(el, value);
    const shown = focused ? readInlineText(el.innerText) : value;
    el.classList.toggle("is-empty", !shown.trim());
    syncInlinePlaceholder(el, shown, editing);
  }

  /**
   * Texto do campo do palco fora da edição. Descrição (balão e slide) mostra a formatação leve
   * montada em nós; com foco o campo volta aos marcadores (ver bindInlineEditing).
   */
  const inlineRaw = new WeakMap();
  function paintInlineValue(el, value) {
    if (el.dataset.inline === "description" && hasRichFormatting(value)) {
      if (inlineRaw.get(el) === value && el.dataset.rich === "1") return;
      renderRichText(el, value);
      el.dataset.rich = "1";
    } else if (el.textContent !== value || el.dataset.rich === "1") {
      el.textContent = value;
      delete el.dataset.rich;
    }
    inlineRaw.set(el, value);
  }

  /** Foco no campo formatado: troca a prévia pelos marcadores e põe o cursor no fim. */
  function showInlineMarkers(el) {
    if (el.dataset.rich !== "1") return;
    el.textContent = inlineRaw.get(el) ?? readInlineText(el.innerText);
    delete el.dataset.rich;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  function isRichField(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === "prop-description" || el.id === "fixed-start-body" || el.id === "fixed-end-body") return true;
    return el.dataset?.inline === "description" && el.isContentEditable;
  }

  function placeCaptionPlaceholder() {
    const ph = document.getElementById("ph-caption");
    const cap = els.canvasCaption;
    if (!ph || !cap || ph.hidden || cap.hidden) return;
    const padX = 14;
    const padY = 10;
    ph.style.left = cap.offsetLeft + padX + "px";
    ph.style.top = cap.offsetTop + padY + "px";
    ph.style.width = Math.max(0, cap.clientWidth - padX * 2) + "px";
  }

  function setCanvasCaption(text, { visible = true, editing = false } = {}) {
    if (!els.canvasCaption) return;
    const value = String(text || "");
    const hasText = !!value.trim();
    // why: no editor a narração continua editável mesmo se estiver oculta na apresentação.
    const forced = editing && forceCaptionStepId && forceCaptionStepId === currentStep()?.id;
    const show = editing ? visible || hasText || !!forced : visible && hasText;
    const canEdit = editing && show;
    paintInline(els.canvasCaption, value, {
      editing: canEdit,
      placeholder: t("canvas.captionPlaceholder"),
      label: t("canvas.editCaption"),
    });
    els.canvasCaption.hidden = !show;
    els.canvasCaption.classList.toggle("is-caption-off", canEdit && !visible);
    if (canEdit && !visible) els.canvasCaption.title = t("canvas.captionHidden");
    else els.canvasCaption.removeAttribute("title");
    placeCaptionPlaceholder();
  }

  function hideEditorPopover() {
    if (els.editorPopover) els.editorPopover.hidden = true;
  }

  function hotspotAnchor() {
    if (stepVideo(currentStep())) {
      // why: no passo de vídeo o balão aponta para o quadro inteiro (igual ao player)
      return { left: 0, top: 0, width: els.canvasFrame?.clientWidth || 360, height: els.canvasFrame?.clientHeight || 200 };
    }
    const hs = els.hotspot;
    if (hs && !hs.hidden && hs.offsetWidth > 0 && hs.offsetHeight > 0) {
      return {
        left: parseFloat(hs.style.left) || 0,
        top: parseFloat(hs.style.top) || 0,
        width: hs.offsetWidth,
        height: hs.offsetHeight,
      };
    }
    const w = els.canvasFrame?.clientWidth || 360;
    const h = els.canvasFrame?.clientHeight || 200;
    const width = Math.max(48, w * 0.28);
    const height = Math.max(32, h * 0.16);
    return { left: (w - width) / 2, top: (h - height) / 2, width, height };
  }

  function placeEditorPopover() {
    const pop = els.editorPopover;
    if (!pop) return;
    const step = currentStep();
    const editing = editingCanvas();
    // why: passo com vídeo ou balão desligado ("Mostrar balão") não mostra o balão — igual ao player
    if (!editing || !step || step.type === "slide" || isVideoMedia(step) || step.popover?.hidden === true) {
      pop.hidden = true;
      return;
    }
    const side = step.popover?.side || "bottom";
    const align = step.popover?.align || "center";
    pop.hidden = false;
    pop.dataset.side = side;
    pop.dataset.align = align;
    const dragHint = t("canvas.popoverDrag");
    pop.setAttribute("aria-label", dragHint);
    if (els.popoverGrip) els.popoverGrip.title = dragHint;
    pop.querySelector(".editor-popover-foot")?.setAttribute("title", dragHint);
    paintInline(els.popoverTitle, shownText(step, "title"), {
      editing: true,
      placeholder: shownPlaceholder(step, "title", t("canvas.titlePlaceholder")),
      label: t("canvas.editTitle"),
    });
    paintInline(els.popoverBody, shownText(step, "description"), {
      editing: true,
      placeholder: shownPlaceholder(step, "description", t("canvas.descriptionPlaceholder")),
      label: t("canvas.editDescription"),
    });
    const total = Math.max(1, getDemo().steps.length || 1);
    const current = Math.min(total, getSelectedIndex() + 1);
    if (els.popoverProgress) els.popoverProgress.textContent = t("player.of", { current, total });
    if (els.popoverNext) {
      const last = getSelectedIndex() >= getDemo().steps.length - 1;
      els.popoverNext.textContent = last ? t("player.done") : t("player.next");
    }
    const box = placePopoverBox(
      hotspotAnchor(),
      { width: pop.offsetWidth, height: pop.offsetHeight },
      side,
      align
    );
    let left = box.left;
    let top = box.top;
    if (isCompactTouch()) {
      const maxLeft = Math.max(4, (els.canvasFrame.clientWidth || 0) - pop.offsetWidth - 4);
      const maxTop = Math.max(4, (els.canvasFrame.clientHeight || 0) - pop.offsetHeight - 4);
      left = Math.min(Math.max(4, left), maxLeft);
      top = Math.min(Math.max(4, top), maxTop);
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function pointerInFrame(e) {
    const frame = els.canvasFrame.getBoundingClientRect();
    const scaleX = frame.width ? els.canvasFrame.clientWidth / frame.width : 1;
    const scaleY = frame.height ? els.canvasFrame.clientHeight / frame.height : 1;
    return {
      x: (e.clientX - frame.left) * scaleX,
      y: (e.clientY - frame.top) * scaleY,
    };
  }

  function applyPointerPlacement(e, { commit = false } = {}) {
    const step = currentStep();
    if (!step || step.type === "slide") return;
    const next = snapPopoverPlacement(hotspotAnchor(), pointerInFrame(e));
    const prevSide = step.popover?.side || "bottom";
    const prevAlign = step.popover?.align || "center";
    if (next.side !== prevSide || next.align !== prevAlign) {
      if (!step.popover) {
        step.popover = { title: step.label || "", description: "", side: next.side, align: next.align };
      }
      step.popover.side = next.side;
      step.popover.align = next.align;
      suppressForm = true;
      setChoice(els.propSide, next.side);
      setChoice(els.propAlign, next.align);
      suppressForm = false;
      popoverDirty = true;
      placeEditorPopover();
    }
    if (commit && popoverDirty) {
      popoverDirty = false;
      onChange();
    }
  }

  function mirrorInline(source, value) {
    const kind = source.dataset.inline;
    if (kind !== "title" && kind !== "description") return;
    // why: o título acima da imagem, o do balão e o do slide são o mesmo campo.
    for (const twin of inlineFields()) {
      if (!twin || twin === source || twin.dataset.inline !== kind) continue;
      if (document.activeElement === twin) continue;
      paintInlineValue(twin, value);
      twin.classList.toggle("is-empty", !value.trim());
      syncInlinePlaceholder(twin, value, twin.contentEditable === "true");
    }
  }

  function commitInline(el) {
    if (suppressForm || !el) return;
    const step = currentStep();
    if (!step || step !== inlineStep) return;
    const kind = el.dataset.inline;
    const value = readInlineText(el.innerText);
    const editing = el.contentEditable === "true";
    el.classList.toggle("is-empty", !value.trim());
    syncInlinePlaceholder(el, value, editing);
    if (kind === "caption") placeCaptionPlaceholder();
    const lang = activeEditLang();
    if (lang && (kind === "title" || kind === "description" || kind === "caption")) {
      // why: no idioma-alvo o canvas grava a tradução (revisada), sem tocar na origem
      if (getTranslation(getDemo(), "step", step.id, kind, lang) === value) return;
      setTranslation(getDemo(), { kind: "step", id: step.id, field: kind, lang, text: value, status: "reviewed" });
      mirrorInline(el, value);
      if (kind !== "caption" && step.type !== "slide") placeEditorPopover();
      onChange();
      return;
    }
    if (kind === "title") {
      const titleNow = step.popover?.title ?? "";
      if (titleNow === value && (step.label || "") === value && els.propTitle?.value === value) return;
      if (!step.popover) step.popover = { title: "", description: "", side: "bottom", align: "center" };
      step.label = value;
      step.popover.title = value;
      suppressForm = true;
      if (els.propTitle) els.propTitle.value = value;
      suppressForm = false;
      mirrorInline(el, value);
      renderFilmstrip();
    } else if (kind === "description") {
      const descNow = step.popover?.description ?? "";
      if (descNow === value && els.propDescription?.value === value) return;
      if (!step.popover) step.popover = { title: step.label || "", description: "", side: "bottom", align: "center" };
      step.popover.description = value;
      suppressForm = true;
      if (els.propDescription) els.propDescription.value = value;
      suppressForm = false;
      mirrorInline(el, value);
    } else if (kind === "caption") {
      if ((step.caption || "") === value && (els.propCaption?.value || "") === value) return;
      step.caption = value;
      suppressForm = true;
      if (els.propCaption) els.propCaption.value = value;
      suppressForm = false;
      syncCaptionAudio();
    } else {
      return;
    }
    if ((kind === "title" || kind === "description") && step.type !== "slide") placeEditorPopover();
    onChange();
  }

  function getCaretAtEnd(el) {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !el.contains(sel.anchorNode)) return true;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.setStart(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
    return !r.toString().replace(/\n$/, "");
  }

  function insertPlainText(el, text) {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !el.contains(sel.anchorNode)) {
      el.append(document.createTextNode(text));
      return;
    }
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function bindInlineEditing() {
    for (const el of inlineFields()) {
      if (!el) continue;
      el.addEventListener("input", () => commitInline(el));
      el.addEventListener("focus", () => {
        if (el.contentEditable === "true") showInlineMarkers(el);
        el.dataset.orig = readInlineText(el.innerText);
      });
      el.addEventListener("blur", () => {
        commitInline(el);
        delete el.dataset.orig;
        // why: fora da edição a descrição volta a mostrar negrito/itálico/lista
        if (el.dataset.inline === "description") {
          const step = currentStep();
          if (step) paintInlineValue(el, shownText(step, "description"));
        }
      });
      el.addEventListener("keydown", (e) => {
        if (el.contentEditable !== "true") return;
        if (e.key === "Escape") {
          // why: Esc desfaz a edição em curso; Enter (ou sair do campo) salva.
          e.preventDefault();
          e.stopPropagation();
          const orig = el.dataset.orig;
          if (orig != null && readInlineText(el.innerText) !== orig) {
            el.textContent = orig;
            commitInline(el);
          }
          el.blur();
          return;
        }
        if (e.key === "Enter" && el.dataset.inline === "title") {
          e.preventDefault();
          el.blur();
        }
      });
      el.addEventListener("paste", (e) => {
        if (el.contentEditable !== "true") return;
        e.preventDefault();
        const text = e.clipboardData?.getData("text/plain") || "";
        const clean = el.dataset.inline === "title" ? text.replace(/[\r\n]+/g, " ") : text;
        insertPlainText(el, clean);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      el.addEventListener("beforeinput", (e) => {
        if (el.contentEditable !== "true") return;
        if (e.inputType?.startsWith("format")) e.preventDefault();
        if (e.inputType === "insertParagraph" && el.dataset.inline === "title") e.preventDefault();
        if ((e.inputType === "insertParagraph" || e.inputType === "insertLineBreak") && el.dataset.inline === "description") {
          // why: só nós de texto no campo (a barra de formatação conta posições no texto);
          // o "\n" extra no fim faz a linha nova aparecer e o readInlineText o descarta
          e.preventDefault();
          const atEnd = getCaretAtEnd(el);
          insertPlainText(el, atEnd && !el.textContent.endsWith("\n") ? "\n\n" : "\n");
          if (atEnd) {
            const sel = document.getSelection();
            if (sel?.rangeCount) {
              const r = sel.getRangeAt(0);
              const node = r.startContainer;
              if (node.nodeType === 3 && r.startOffset > 0 && node.nodeValue.endsWith("\n\n") && r.startOffset === node.nodeValue.length) {
                r.setStart(node, node.nodeValue.length - 1);
                r.collapse(true);
                sel.removeAllRanges();
                sel.addRange(r);
              }
            }
          }
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
    }
    bindInlineKeyboardInset();
    richToolbar = createRichTextToolbar({ isField: isRichField, t, compact: () => isCompactTouch() });
  }

  function bindInlineKeyboardInset() {
    const stage = document.getElementById("canvas-stage");
    const wrap = stage?.closest(".canvas-wrap");
    const vv = window.visualViewport;
    if (!stage || !wrap || !vv) return;

    const reset = () => {
      wrap.style.paddingBottom = "";
      stage.style.transform = "";
      delete stage.dataset.kbShift;
    };

    const place = () => {
      const el = document.activeElement;
      const editing =
        isCompactTouch() &&
        el?.dataset?.inline &&
        stage.contains(el) &&
        !document.body.classList.contains("is-presenting");
      if (!editing) {
        reset();
        return;
      }
      wrap.style.paddingBottom = "";
      stage.style.transform = "";
      const visibleBottom = vv.offsetTop + vv.height;
      const cover = Math.max(0, wrap.getBoundingClientRect().bottom - visibleBottom);
      if (cover > 0) wrap.style.paddingBottom = `${Math.round(cover)}px`;
      const shift = keyboardInsetShift(el.getBoundingClientRect(), vv);
      stage.dataset.kbShift = String(Math.round(shift));
      stage.style.transform = shift ? `translateY(${-Math.round(shift)}px)` : "";
    };

    vv.addEventListener("resize", place);
    vv.addEventListener("scroll", place);
    document.addEventListener("focusin", (e) => {
      if (e.target?.dataset?.inline) requestAnimationFrame(place);
    });
    document.addEventListener("focusout", () => {
      requestAnimationFrame(() => {
        if (!document.activeElement?.dataset?.inline) reset();
      });
    });
  }

  function bindPopoverDrag() {
    const pop = els.editorPopover;
    if (!pop) return;
    pop.addEventListener("pointerdown", (e) => {
      if (!editingCanvas() || pop.hidden || isCompactTouch()) return;
      if (e.target.closest("[data-inline]")) return;
      if (e.button != null && e.button !== 0) return;
      popoverDrag = { pointerId: e.pointerId };
      popoverDirty = false;
      pop.classList.add("is-dragging");
      try {
        pop.setPointerCapture(e.pointerId);
      } catch {
        /* o arraste segue pelos eventos no próprio balão */
      }
      e.preventDefault();
      e.stopPropagation();
      applyPointerPlacement(e);
    });
    pop.addEventListener("pointermove", (e) => {
      if (!popoverDrag) return;
      applyPointerPlacement(e);
    });
    const endDrag = (e) => {
      if (!popoverDrag) return;
      popoverDrag = null;
      pop.classList.remove("is-dragging");
      applyPointerPlacement(e, { commit: true });
    };
    pop.addEventListener("pointerup", endDrag);
    pop.addEventListener("pointercancel", () => {
      if (!popoverDrag) return;
      popoverDrag = null;
      pop.classList.remove("is-dragging");
      if (popoverDirty) {
        popoverDirty = false;
        onChange();
      }
    });
  }

  function renderCanvas() {
    const demo = getDemo();
    const step = currentStep();
    releaseInlineFocusIfStepChanged(step);
    const editing = editingCanvas();
    blurTool?.sync(editing && step && !isVideoMedia(step) ? step : null);
    if (forceCaptionStepId && forceCaptionStepId !== step?.id) forceCaptionStepId = null;
    paintStepPosition();
    renderStepToolbar(step, editing);
    {
      const demoNow = getDemo();
      syncNarrationBar(!!step && !!demoNow && savedNarrationClips(step, demoNow).length > 0);
    }

    if (editing) ensureCanvasVideo().hide();
    if (!demo.steps.length || !step) {
      if (els.canvasEmpty) els.canvasEmpty.hidden = false;
      els.canvasFrame.hidden = true;
      els.hotspot.hidden = true;
      els.clickPoint.hidden = true;
      els.canvasSlide.hidden = true;
      els.canvasImage.hidden = true;
      if (els.canvasMissing) els.canvasMissing.hidden = true;
      hideEditorPopover();
      setCanvasCaption("", { editing: false });
      return;
    }

    if (els.canvasEmpty) els.canvasEmpty.hidden = true;
    els.canvasFrame.hidden = false;
    if (isVideoMedia(step)) setCanvasCaption("", { editing: false });
    else setCanvasCaption(shownText(step, "caption"), { visible: step.showCaption !== false, editing });

    if (step.type === "slide") {
      syncAltChip(null);
      els.canvasImage.hidden = true;
      els.canvasImage.removeAttribute("src");
      if (els.canvasMissing) els.canvasMissing.hidden = true;
      els.canvasSlide.hidden = false;
      paintSceneKicker(els.slideKicker, step, editing && !isCompactTouch());
      paintInline(els.slideTitle, shownText(step, "title"), {
        editing,
        placeholder: shownPlaceholder(step, "title", t("canvas.titlePlaceholder")),
        label: t("canvas.editTitle"),
      });
      paintInline(els.slideBody, shownText(step, "description"), {
        editing,
        placeholder: shownPlaceholder(step, "description", t("canvas.descriptionPlaceholder")),
        label: t("canvas.editDescription"),
      });
      applySlideLayout(els.canvasSlide, step);
      sizeSlideLikeImage(els.canvasSlide, els.canvasStage, demo, step, resolveImageSrc);
      els.hotspot.hidden = true;
      els.clickPoint.hidden = true;
      hideEditorPopover();
      return;
    }

    paintInline(els.slideTitle, shownText(step, "title"), {
      editing: false,
      placeholder: t("canvas.titlePlaceholder"),
      label: t("canvas.editTitle"),
    });
    paintInline(els.slideBody, shownText(step, "description"), {
      editing: false,
      placeholder: t("canvas.descriptionPlaceholder"),
      label: t("canvas.editDescription"),
    });

    els.canvasSlide.hidden = true;
    const video = stepVideo(step);
    els.hotspot.hidden = Boolean(video);
    const showClick = step.simulateClick !== false && !video;
    els.clickPoint.hidden = !showClick;
    hideEditorPopover();

    const src = resolveImageSrc(demo, step.image);
    els.canvasImage.alt = stepImageAlt(step);
    syncAltChip(step);
    bindImage(els.canvasImage, src, (ok) => {
      if (currentStep() !== step) return;
      if (els.canvasMissing) els.canvasMissing.hidden = ok || Boolean(video);
      if (video) {
        els.hotspot.hidden = true;
        els.clickPoint.hidden = true;
        if (editingCanvas()) ensureCanvasVideo().show(step, { index: getSelectedIndex(), interactive: false });
      } else if (ok) {
        placeHotspot(step.hotspot);
        if (showClick) placeClickPoint(ensureClickPoint(step));
        else els.clickPoint.hidden = true;
      } else {
        els.hotspot.hidden = true;
        els.clickPoint.hidden = true;
      }
      placeEditorPopover();
    });
  }

  function paintSceneKicker(host, step, editing) {
    if (!host || !step) return;
    if (host.querySelector("input.inline-edit")) return;
    const demo = getDemo();
    const n = Number(step.scene) || 1;
    const label = sceneLabel(demo, n);
    // why: igual ao player (slideKickerText): sem o prefixo "Cena N"; o rótulo só aparece quando o slide não tem título
    const title = String(shownText(step, "title") || "").trim();
    const text = slideKickerText({ scene: n, popover: { title }, label: step.label }, demo, (k) => t("filmstrip.scene", { n: k }));
    host.hidden = !text;
    if (!editing || !text) {
      host.textContent = text;
      host.removeAttribute("role");
      host.removeAttribute("tabindex");
      host.removeAttribute("title");
      host.classList.remove("is-renamable");
      return;
    }
    const name = document.createElement("span");
    name.className = "kicker-scene-name";
    name.dataset.scene = String(n);
    name.textContent = label || t("filmstrip.scene", { n });
    host.replaceChildren(name);
    host.classList.add("is-renamable");
    host.dataset.scene = String(n);
    host.setAttribute("role", "button");
    host.setAttribute("tabindex", "0");
    host.title = t("canvas.renameScene");
  }

  function startKickerRename(host) {
    if (!host || !editingCanvas()) return;
    const step = currentStep();
    if (!step) return;
    const n = Number(step.scene) || 1;
    const name = host.querySelector(".kicker-scene-name");
    if (!name) return;
    renameSceneInline(name, n);
  }

  function renderStepToolbar(step, editing) {
    const bar = els.stepToolbar;
    if (!bar) return;
    const show = !!step && editing && !isCompactTouch();
    bar.hidden = !show;
    if (!show) {
      closeStepMenu();
      closeStbPops();
      return;
    }
    const isSlide = step.type === "slide";
    const scope = isSlide ? "slide" : "screen";
    bar.dataset.scope = scope;
    els.stbType?.querySelectorAll("[data-value]").forEach((btn) => {
      const on = btn.dataset.value === scope;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    bar.querySelectorAll(".stb-screen-only").forEach((el) => {
      el.hidden = isSlide;
    });
    const sideLabel = t(isSlide ? "stb.groupSlide" : "stb.groupBalloon");
    if (els.stbSideLabel) els.stbSideLabel.textContent = sideLabel;
    els.stbSideLabel?.closest(".stb-group")?.setAttribute("aria-label", sideLabel);
    const side = isSlide ? step.layout?.valign || "center" : step.popover?.side || "bottom";
    const align = isSlide ? step.layout?.align || "start" : step.popover?.align || "center";
    els.stbSide?.querySelectorAll("[data-value]").forEach((btn) => {
      btn.hidden = btn.dataset.scope !== scope;
      const on = !btn.hidden && btn.dataset.value === side;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const alignTitles = isSlide
      ? { start: t("props.left"), center: t("props.center"), end: t("props.right") }
      : { start: t("props.start"), center: t("props.center"), end: t("props.end") };
    els.stbAlign?.querySelectorAll("[data-value]").forEach((btn) => {
      const on = btn.dataset.value === align;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const label = alignTitles[btn.dataset.value];
      if (label) {
        btn.title = label;
        btn.setAttribute("aria-label", label);
      }
    });
    const isVideo = isVideoMedia(step);
    syncStbPopControls(step, isSlide, isVideo);
    // passo com vídeo: sem balão (posição) nem IA de textos na barra
    const posGroup = bar.querySelector('[data-stb-group="position"]');
    if (posGroup) posGroup.hidden = isVideo;
    if (els.stbGenerateCopy) els.stbGenerateCopy.hidden = isVideo;
    if (els.stbSimulate) els.stbSimulate.hidden = isSlide || isVideo;
    if (els.stbZoom) els.stbZoom.hidden = isSlide || isVideo;
    if (els.stbCrop) {
      els.stbCrop.hidden = isSlide || isVideo;
      const cropped = Boolean(step.crop);
      els.stbCrop.classList.toggle("is-active", cropped);
      els.stbCrop.setAttribute("aria-pressed", cropped ? "true" : "false");
    }
    if (els.stbBlur) els.stbBlur.hidden = isSlide || isVideo;
    const sim = step.simulateClick !== false;
    els.stbSimulate?.classList.toggle("is-active", sim);
    els.stbSimulate?.setAttribute("aria-pressed", sim ? "true" : "false");
    const zoom = isStepZoomEnabled(step);
    els.stbZoom?.classList.toggle("is-active", zoom);
    els.stbZoom?.setAttribute("aria-pressed", zoom ? "true" : "false");
    syncStepHold();
    const showCap = step.showCaption !== false;
    els.stbShowCaption?.classList.toggle("is-active", showCap);
    els.stbShowCaption?.setAttribute("aria-pressed", showCap ? "true" : "false");
    fitStepToolbar();
  }

  function syncStepHold() {
    if (!els.stbHold || !els.propHold || document.activeElement === els.stbHold) return;
    els.stbHold.value = els.propHold.value;
    els.stbHold.placeholder = els.propHold.placeholder;
    els.stbHold.min = els.propHold.min || "1";
    const hint = els.propHoldHint && !els.propHoldHint.hidden ? els.propHoldHint.textContent : "";
    const holdWrap = els.stbHold.closest(".stb-hold");
    if (holdWrap) holdWrap.title = hint ? `${t("props.hold")} — ${hint}` : t("props.hold");
  }

  /** Grupos da barra do passo, na ordem da barra. */
  function stepToolbarGroups() {
    return [...(els.stepToolbar?.querySelectorAll("[data-stb-group]") || [])];
  }

  /**
   * why: em telas estreitas os grupos menos usados vão para o menu "…" (os próprios nós são movidos,
   * então ids, estado e listeners continuam valendo) em vez de quebrar a barra em duas linhas.
   */
  function fitStepToolbar() {
    const bar = els.stepToolbar;
    const row = els.stbRow;
    if (!bar || !row || bar.hidden) return;
    const groups = stepToolbarGroups();
    const seps = [...row.querySelectorAll(".stb-sep")];
    // Volta tudo para a barra (grupo, separador, grupo…) antes de medir.
    groups.forEach((g, i) => {
      g.classList.remove("is-overflowed");
      row.appendChild(g);
      if (seps[i]) {
        seps[i].hidden = false;
        row.appendChild(seps[i]);
      }
    });
    const widths = groups.map((g) => g.getBoundingClientRect().width);
    const sepWidth = seps[0]?.getBoundingClientRect().width || 0;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const moreWidth = els.stbMore?.parentElement?.getBoundingClientRect().width || 36;
    const style = getComputedStyle(bar);
    const available =
      bar.clientWidth -
      (parseFloat(style.paddingLeft) || 0) -
      (parseFloat(style.paddingRight) || 0) -
      moreWidth -
      gap;
    const priorities = groups.map((g) => Number(g.dataset.stbKeep) || 0);
    const overflow = planToolbarOverflow(widths, priorities, available, sepWidth + gap * 2);
    groups.forEach((g, i) => {
      if (!overflow.has(i)) return;
      g.classList.add("is-overflowed");
      els.stbMenuGroups?.appendChild(g);
    });
    seps.forEach((sep, i) => {
      const keptBefore = i < groups.length && !overflow.has(i);
      const keptAfter = groups.some((_, k) => k > i && !overflow.has(k));
      sep.hidden = !(keptBefore && keptAfter);
    });
    const hasOverflow = overflow.size > 0;
    bar.classList.toggle("has-overflow", hasOverflow);
    if (els.stbMore) {
      const label = t(hasOverflow ? "stb.more" : "stb.openPanel");
      els.stbMore.title = label;
      els.stbMore.setAttribute("aria-label", label);
      els.stbMore.setAttribute("aria-haspopup", hasOverflow ? "true" : "false");
    }
    if (!hasOverflow) closeStepMenu();
  }

  function openStepMenu() {
    if (!els.stbMenu) return;
    els.stbMenu.hidden = false;
    els.stbMore?.setAttribute("aria-expanded", "true");
    els.stbMore?.classList.add("is-active");
  }

  function closeStepMenu() {
    if (!els.stbMenu || els.stbMenu.hidden) return;
    els.stbMenu.hidden = true;
    els.stbMore?.setAttribute("aria-expanded", "false");
    els.stbMore?.classList.remove("is-active");
  }

  function syncPropsSections(step) {
    const isSlide = step?.type === "slide";
    // why: o seletor de imagem só faz sentido em tela com imagem; vídeo e slide não usam
    const imageOff = !!isSlide || (!!step && isVideoMedia(step));
    const imageSec = els.propsPanel?.querySelector('.props-section[data-sec="image"]');
    if (imageSec) imageSec.hidden = imageOff;
    const railImage = els.propsRail?.querySelector('[data-rail="image"]');
    if (railImage) railImage.hidden = imageOff;
    // why: passo com vídeo não tem narração — a seção (e o atalho do trilho) somem
    const noNarration = !!step && isVideoMedia(step);
    const narrSec = els.propsPanel?.querySelector('.props-section[data-sec="narration"]');
    if (narrSec) narrSec.hidden = noNarration;
    const railNarr = els.propsRail?.querySelector('[data-rail="narration"]');
    if (railNarr) railNarr.hidden = noNarration;
    // why: o player não mostra balão no passo com vídeo — some a descrição, a IA de textos e a
    // posição do balão; o título fica como "Nome do passo" (lista de passos / leitor de tela)
    const video = noNarration;
    const desc = document.getElementById("wrap-description");
    if (desc) desc.hidden = video;
    const gen = document.getElementById("btn-generate-copy");
    if (gen) gen.hidden = video;
    const titleLabel = document.getElementById("prop-title-label");
    if (titleLabel) {
      const key = video ? "media.stepName" : "props.title";
      titleLabel.dataset.i18n = key;
      titleLabel.textContent = t(key);
    }
    const posSec = els.propsPanel?.querySelector('.props-section[data-sec="position"]');
    if (posSec) posSec.hidden = video;
    const railPos = els.propsRail?.querySelector('[data-rail="position"]');
    if (railPos) railPos.hidden = video;
    const railBranch = els.propsRail?.querySelector('[data-rail="branching"]');
    if (railBranch) railBranch.hidden = !branchingAvailable(step);
  }

  /** Caminhos: sempre no slide; na tela só quando o tour já tem um slide com caminhos. */
  function branchingAvailable(step) {
    return planBranchingAvailable(step, getDemo()?.steps || [], Boolean(step) && isVideoMedia(step));
  }

  // ---- popovers da barra do passo (vídeo e Caminhos) ----
  let stbPopKind = "";
  let stbPopAnchor = null;
  let stbPopStepId = "";

  function stbPopEl(kind) {
    return kind === "video" ? els.stbVideoPop : kind === "branch" ? els.stbBranchPop : null;
  }

  function stbPopOpen(kind) {
    const pop = stbPopEl(kind);
    return stbPopKind === kind && Boolean(pop) && !pop.hidden;
  }

  function stbTriggerFor(kind) {
    return kind === "video" ? els.stbVideo : els.stbBranching;
  }

  function paintStbPopTriggers() {
    for (const kind of ["video", "branch"]) {
      const on = stbPopOpen(kind);
      const btn = stbTriggerFor(kind);
      btn?.setAttribute("aria-expanded", on ? "true" : "false");
      btn?.classList.toggle("is-open", on);
    }
  }

  function placeStbPop() {
    const pop = stbPopEl(stbPopKind);
    if (!pop || pop.hidden) return;
    let anchor = stbPopAnchor;
    // why: botão dentro do menu "…" (ou escondido) não tem posição — ancora no próprio "…"
    if (!anchor?.isConnected || anchor.closest(".stb-menu") || !anchor.getBoundingClientRect().width) anchor = els.stbMore;
    const a = anchor?.getBoundingClientRect();
    if (!a) return;
    const bar = els.stepToolbar?.getBoundingClientRect();
    const pos = stbPopPosition(
      {
        left: a.left,
        right: a.right,
        top: a.top,
        // why: o popover fica inteiro abaixo da barra do passo, não só do botão âncora
        bottom: Math.max(a.bottom, bar?.bottom ?? a.bottom),
      },
      { width: pop.offsetWidth || 320, height: pop.offsetHeight || 200 },
      { width: window.innerWidth, height: window.innerHeight }
    );
    pop.style.left = `${pos.left}px`;
    pop.style.top = `${pos.top}px`;
    pop.style.maxHeight = `${pos.maxHeight}px`;
  }

  function closeStbPops({ restoreFocus = false } = {}) {
    const trigger = stbTriggerFor(stbPopKind);
    for (const pop of [els.stbVideoPop, els.stbBranchPop]) if (pop) pop.hidden = true;
    stbPopKind = "";
    stbPopAnchor = null;
    paintStbPopTriggers();
    if (restoreFocus && trigger && !trigger.hidden && trigger.isConnected) trigger.focus();
  }

  function openStbPop(kind, anchor) {
    const pop = stbPopEl(kind);
    if (!pop) return;
    closeStepMenu();
    for (const other of [els.stbVideoPop, els.stbBranchPop]) if (other && other !== pop) other.hidden = true;
    stbPopKind = kind;
    stbPopAnchor = anchor || stbTriggerFor(kind);
    stbPopStepId = currentStep()?.id || "";
    pop.hidden = false;
    paintStbPopTriggers();
    placeStbPop();
    requestAnimationFrame(placeStbPop);
  }

  function toggleStbPop(kind, anchor) {
    if (stbPopOpen(kind)) closeStbPops();
    else openStbPop(kind, anchor);
  }

  /** Estado dos botões novos da barra e fechamento do popover quando ele deixa de valer. */
  function syncStbPopControls(step, isSlide, isVideo) {
    if (els.stbBalloon) {
      els.stbBalloon.hidden = isSlide || isVideo;
      const on = step.popover?.hidden !== true;
      els.stbBalloon.classList.toggle("is-active", on);
      els.stbBalloon.setAttribute("aria-pressed", on ? "true" : "false");
    }
    const canBranch = branchingAvailable(step);
    if (els.stbBranching) {
      els.stbBranching.hidden = !canBranch;
      const has = isSlide && Array.isArray(step.branching?.options) && step.branching.options.length >= 2;
      els.stbBranching.classList.toggle("is-active", has || step.returnToBranch === true);
    }
    if (stbPopKind) {
      const gone =
        (stbPopKind === "video" && (isSlide || !els.stbVideo || els.stbVideo.hidden)) ||
        (stbPopKind === "branch" && !canBranch) ||
        (stbPopStepId && stbPopStepId !== step.id);
      if (gone) closeStbPops();
      else requestAnimationFrame(placeStbPop);
    }
  }

  function sceneChoices(selected) {
    const demo = getDemo();
    const blocks = sceneBlocks(demo?.steps || []);
    const nums = blocks.length ? blocks.map((b) => b.scene) : [1];
    return sceneChoicesHtml(
      nums.map((n) => ({ n, label: sceneLabel(demo, n) || t("filmstrip.scene", { n }) })),
      selected
    );
  }

  function defaultBranchingForStep(step) {
    const demo = getDemo();
    const blocks = sceneBlocks(demo?.steps || []);
    const scenes = blocks.map((b) => b.scene);
    const s1 = scenes[0] || 1;
    const s2 = scenes[1] || s1;
    return normalizeBranching({
      title: step?.popover?.title || step?.label || t("branching.defaultTitle"),
      subtitle: "",
      options: [
        { title: t("branching.option", { n: 1 }), targetScene: s1 },
        { title: t("branching.option", { n: 2 }), targetScene: s2 },
      ],
    });
  }

  function paintBranchingOptions(branching) {
    const list = els.branchingOptionsList;
    if (!list) return;
    const norm = normalizeBranching(branching);
    const opts = [...norm.options];
    while (opts.length < 2) {
      opts.push({ title: t("branching.option", { n: opts.length + 1 }), description: "", targetScene: null });
    }
    list.innerHTML = branchingEditorOptionsHtml(opts, {
      optionHeading: (n) => t("branching.option", { n }),
      optionTitle: t("branching.optionTitle"),
      optionDesc: t("branching.optionDesc"),
      addDescription: t("branching.addDescription"),
      goToScene: t("branching.goToScene"),
      removeOption: t("branching.removeOption"),
      sceneChoices,
    });
    if (els.btnAddBranchOpt) els.btnAddBranchOpt.hidden = opts.length >= 3;
  }

  function syncBranchingForm(step) {
    if (!els.propEnableBranching) return;
    const isSlide = step?.type === "slide";
    const enabled = isSlide && Boolean(step?.branching && Array.isArray(step.branching.options) && step.branching.options.length >= 2);
    const prev = suppressForm;
    suppressForm = true;
    els.propEnableBranching.checked = enabled;
    document.getElementById("wrap-enable-branching")?.toggleAttribute("hidden", !isSlide);
    if (els.branchingFields) els.branchingFields.hidden = !enabled;
    if (enabled) {
      const norm = normalizeBranching(step.branching);
      if (els.propBranchTitle) els.propBranchTitle.value = norm.title;
      if (els.propBranchSubtitle) els.propBranchSubtitle.value = norm.subtitle;
      paintBranchingOptions(norm);
    } else if (els.branchingOptionsList) {
      els.branchingOptionsList.innerHTML = "";
    }
    const showReturn = Boolean(step) && !enabled && !isVideoMedia(step);
    document.getElementById("branching-return-field")?.toggleAttribute("hidden", !showReturn);
    if (els.propReturnBranch) els.propReturnBranch.checked = step?.returnToBranch === true;
    suppressForm = prev;
  }

  function readBranchingFromForm(fallback) {
    const base = normalizeBranching(fallback || {});
    const title = els.propBranchTitle?.value?.trim() || base.title;
    const subtitle = els.propBranchSubtitle?.value?.trim() || "";
    const rows = [...(els.branchingOptionsList?.querySelectorAll("[data-branch-opt]") || [])];
    const options = rows.slice(0, 3).map((row, idx) => {
      const titleEl = row.querySelector('[data-branch-field="title"]');
      const descEl = row.querySelector('[data-branch-field="description"]');
      const sceneEl = row.querySelector('[data-branch-field="targetScene"]');
      const sceneNum = Number(sceneEl?.value);
      return {
        title: String(titleEl?.value || t("branching.option", { n: idx + 1 })).trim(),
        description: String(descEl?.value || "").trim(),
        targetScene: Number.isFinite(sceneNum) && sceneNum > 0 ? sceneNum : null,
      };
    });
    while (options.length < 2) {
      options.push({ title: t("branching.option", { n: options.length + 1 }), description: "", targetScene: null });
    }
    return normalizeBranching({ title, subtitle, options });
  }

  function applyBranchingFromForm() {
    if (suppressForm) return;
    const step = currentStep();
    if (!step) return;
    if (step.type === "slide" && els.propEnableBranching?.checked) {
      step.branching = readBranchingFromForm(step.branching || defaultBranchingForStep(step));
      delete step.returnToBranch;
      if (els.propBranchTitle?.value && !(step.popover?.title || step.label)) {
        step.label = els.propBranchTitle.value;
        step.popover = { ...(step.popover || {}), title: els.propBranchTitle.value };
      }
    } else {
      delete step.branching;
      if (els.propReturnBranch?.checked) step.returnToBranch = true;
      else delete step.returnToBranch;
    }
    // why: não repinta o DOM das opções a cada tecla — senão o input perde o foco
    renderCanvas();
    onChange();
  }

  function panelShortcutLabel() {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
    return `${mac ? "⌘" : "Ctrl"}+\\`;
  }

  function setPropsPanelOpen(open, { persist = true } = {}) {
    const view = document.getElementById("view-editor");
    if (!view) return;
    view.classList.toggle("is-props-collapsed", !open);
    const btn = els.propsToggle;
    if (btn) {
      const label = t(open ? "panel.collapse" : "panel.expand");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.setAttribute("aria-label", label);
      btn.title = `${label} (${panelShortcutLabel()})`;
    }
    if (persist) writePropsPanelOpen(globalThis.localStorage, open);
    // why: o canvas muda de largura — destaque, balão e barra flutuante precisam se reposicionar.
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }

  function propsPanelOpen() {
    return !document.getElementById("view-editor")?.classList.contains("is-props-collapsed");
  }

  function openPropsSection(sec, { focus = true } = {}) {
    setPropsPanelOpen(true);
    const section = els.propsPanel?.querySelector(`.props-section[data-sec="${sec}"]`);
    if (!section || section.hidden) return;
    section.open = true;
    requestAnimationFrame(() => {
      section.scrollIntoView({ block: "nearest", behavior: "smooth" });
      if (!focus) return;
      const target = section.querySelector(
        "input:not([type=hidden]):not([hidden]), textarea, select:not([hidden]), button:not([hidden])"
      );
      (target || section.querySelector("summary"))?.focus({ preventScroll: true });
    });
  }

  function bindLayoutChrome() {
    setPropsPanelOpen(readPropsPanelOpen(globalThis.localStorage), { persist: false });
    els.propsToggle?.addEventListener("click", () => setPropsPanelOpen(!propsPanelOpen()));
    els.propsRail?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rail]");
      if (!btn) return;
      // why: Caminhos mora num popover da barra do passo; o ícone do trilho abre esse popover
      if (btn.dataset.rail === "branching") {
        toggleStbPop("branch", btn);
        return;
      }
      openPropsSection(btn.dataset.rail);
    });
    window.addEventListener("keydown", (e) => {
      if (!isPropsPanelShortcut(e)) return;
      const view = document.getElementById("view-editor");
      if (!view || view.hidden || view.classList.contains("is-presenting")) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      setPropsPanelOpen(!propsPanelOpen());
    });

    els.stbType?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-value]");
      if (!btn) return;
      const target = els.propType?.querySelector(`[data-value="${btn.dataset.value}"]`);
      if (!target || target.classList.contains("is-active")) return;
      target.click();
    });
    els.stbImage?.addEventListener("click", () => openImageModal("replace"));
    els.stbCrop?.addEventListener("click", () => {
      const step = currentStep();
      if (!step || step.type === "slide" || isVideoMedia(step)) return;
      // why: desfoque em andamento termina (e grava) antes de abrir o enquadramento
      void Promise.resolve(blurTool?.isActive() ? blurTool.flush().then(() => blurTool.stop()) : null)
        .then(() => ensureCropTool().open(step))
        .catch((err) => {
          console.warn("crop", err);
          toast(t("crop.failed"));
        });
    });
    els.stbBlur?.addEventListener("click", () => {
      const step = currentStep();
      if (!step || step.type === "slide" || isVideoMedia(step)) return;
      void ensureBlurTool()
        .toggle(step)
        .catch((err) => {
          console.warn("blur", err);
          toast(t("blur.failed"));
        });
    });
    els.stbGenerateCopy?.addEventListener("click", () => {
      document.getElementById("btn-generate-copy")?.click();
    });
    for (const kicker of [els.slideKicker]) {
      kicker?.addEventListener("click", (e) => {
        if (!kicker.classList.contains("is-renamable") || e.target.closest("input")) return;
        e.stopPropagation();
        startKickerRename(kicker);
      });
      kicker?.addEventListener("keydown", (e) => {
        if (e.target.closest("input")) return;
        if (e.key !== "Enter" && e.key !== " " && e.key !== "F2") return;
        if (!kicker.classList.contains("is-renamable")) return;
        e.preventDefault();
        startKickerRename(kicker);
      });
    }

    document.getElementById("btn-narr-write")?.addEventListener("click", () => {
      const step = currentStep();
      if (!step) return;
      forceCaptionStepId = step.id;
      renderCanvas();
      const cap = els.canvasCaption;
      if (!cap || cap.hidden) return;
      cap.focus();
      const sel = document.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(cap);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    });

    // Barra do passo — repassa para os controles do painel, que já gravam e entram no desfazer.
    els.stbSide?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-value]");
      if (!btn) return;
      els.propSide
        ?.querySelector(`[data-scope="${btn.dataset.scope}"][data-value="${btn.dataset.value}"]`)
        ?.click();
    });
    els.stbAlign?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-value]");
      if (!btn) return;
      els.propAlign?.querySelector(`[data-value="${btn.dataset.value}"]`)?.click();
    });
    const toggleCheckbox = (input) => {
      if (!input) return;
      input.checked = !input.checked;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    els.stbSimulate?.addEventListener("click", () => toggleCheckbox(els.propSimulate));
    els.stbZoom?.addEventListener("click", () => {
      const step = currentStep();
      if (!step || !els.propZoom) return;
      // why: a barra reflete o zoom efetivo (inclui smart default); o clique grava a escolha explícita
      els.propZoom.checked = !isStepZoomEnabled(step);
      applyFormToStep();
    });
    els.stbBalloon?.addEventListener("click", () => toggleCheckbox(els.propShowPopover));
    els.stbBranching?.addEventListener("click", () => toggleStbPop("branch", els.stbBranching));
    for (const pop of [els.stbVideoPop, els.stbBranchPop]) {
      pop?.addEventListener("click", (e) => {
        if (e.target.closest("[data-stb-pop-close]")) closeStbPops({ restoreFocus: true });
      });
    }
    document.addEventListener("pointerdown", (e) => {
      if (!stbPopKind) return;
      if (e.target.closest(".stb-pop, #stb-video, #stb-branching, #stb-more, #stb-menu, [data-rail='branching']")) return;
      closeStbPops();
    });
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !stbPopKind) return;
      e.preventDefault();
      closeStbPops({ restoreFocus: true });
    });
    window.addEventListener("resize", () => placeStbPop());
    els.stbShowCaption?.addEventListener("click", () => toggleCheckbox(els.propShowCaption));
    els.stbHold?.addEventListener("input", () => {
      if (!els.propHold) return;
      els.propHold.value = els.stbHold.value;
      els.propHold.dispatchEvent(new Event("input", { bubbles: true }));
    });
    els.stbHold?.addEventListener("change", () => {
      if (!els.propHold) return;
      els.propHold.value = els.stbHold.value;
      els.propHold.dispatchEvent(new Event("change", { bubbles: true }));
      els.stbHold.value = els.propHold.value;
    });
    els.stbHold?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") els.stbHold.blur();
    });
    const openPanelForStep = () => {
      closeStepMenu();
      openPropsSection("position");
    };
    els.stbMore?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!els.stepToolbar?.classList.contains("has-overflow")) {
        openPanelForStep();
        return;
      }
      if (els.stbMenu?.hidden) openStepMenu();
      else closeStepMenu();
    });
    els.stbOpenPanel?.addEventListener("click", openPanelForStep);
    els.stbMenu?.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("pointerdown", (e) => {
      if (!els.stbMenu || els.stbMenu.hidden) return;
      if (e.target.closest(".stb-more-wrap")) return;
      closeStepMenu();
    });
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !els.stbMenu || els.stbMenu.hidden) return;
      closeStepMenu();
      els.stbMore?.focus();
    });
    if (typeof ResizeObserver === "function" && els.stepToolbar) {
      let raf = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => fitStepToolbar());
      }).observe(els.stepToolbar);
    }
  }

  function placeHotspot(hotspot) {
    const hs = hotspot || { x: 40, y: 40, w: 12, h: 8 };
    const img = els.canvasImage;
    const rect = getImageContentRect(img);
    els.hotspot.style.left = rect.left + (hs.x / 100) * rect.width + "px";
    els.hotspot.style.top = rect.top + (hs.y / 100) * rect.height + "px";
    els.hotspot.style.width = (hs.w / 100) * rect.width + "px";
    els.hotspot.style.height = (hs.h / 100) * rect.height + "px";
  }

  function placeClickPoint(point) {
    const cp = point || { x: 50, y: 50 };
    const rect = getImageContentRect(els.canvasImage);
    els.clickPoint.style.left = rect.left + (cp.x / 100) * rect.width + "px";
    els.clickPoint.style.top = rect.top + (cp.y / 100) * rect.height + "px";
  }

  function readHotspotFromDom() {
    const img = els.canvasImage;
    const rect = getImageContentRect(img);
    const hs = els.hotspot.getBoundingClientRect();
    const frame = els.canvasFrame.getBoundingClientRect();
    const left = hs.left - frame.left - rect.left;
    const top = hs.top - frame.top - rect.top;
    return {
      x: clamp((left / rect.width) * 100, 0, 100),
      y: clamp((top / rect.height) * 100, 0, 100),
      w: clamp((hs.width / rect.width) * 100, 1, 100),
      h: clamp((hs.height / rect.height) * 100, 1, 100),
    };
  }

  function commitHotspot() {
    const step = currentStep();
    if (!step || step.type === "slide") return;
    const prev = step.hotspot;
    const prevClick = ensureClickPoint(step);
    step.hotspot = readHotspotFromDom();
    // why: mover leva o clique junto; redimensionar mantém o clique e o prende dentro
    step.clickPoint = followHotspot(prevClick, prev, step.hotspot);
    if (step.simulateClick !== false) placeClickPoint(step.clickPoint);
    onChange();
  }

  function readClickPointFromDom() {
    const rect = getImageContentRect(els.canvasImage);
    const frame = els.canvasFrame.getBoundingClientRect();
    const pt = els.clickPoint.getBoundingClientRect();
    const cx = pt.left + pt.width / 2 - frame.left - rect.left;
    const cy = pt.top + pt.height / 2 - frame.top - rect.top;
    return {
      x: clamp((cx / rect.width) * 100, 0, 100),
      y: clamp((cy / rect.height) * 100, 0, 100),
    };
  }

  function commitClickPoint() {
    const step = currentStep();
    if (!step || step.type === "slide") return;
    step.clickPoint = clampClickToHotspot(readClickPointFromDom(), step.hotspot);
    placeClickPoint(step.clickPoint);
    onChange();
  }

  function setClickPointAtClient(clientX, clientY) {
    const step = currentStep();
    if (!step || step.type === "slide") return;
    const frame = els.canvasFrame.getBoundingClientRect();
    const rect = getImageContentRect(els.canvasImage);
    const x = ((clientX - frame.left - rect.left) / rect.width) * 100;
    const y = ((clientY - frame.top - rect.top) / rect.height) * 100;
    // why: clique fora do destaque não mexe o clique (nem o "puxa" para a borda)
    const next = clickPointForCanvasClick({ x: clamp(x, 0, 100), y: clamp(y, 0, 100) }, step.hotspot);
    if (!next) return;
    step.clickPoint = next;
    placeClickPoint(step.clickPoint);
    onChange();
  }

  function applyFormToStep(options) {
    if (suppressForm) return;
    const step = currentStep();
    if (!step) return;
    const wasSlide = step.type === "slide";
    step.type = readChoice(els.propType, step.type) === "slide" ? "slide" : "screen";
    const title = els.propTitle.value;
    step.label = title;
    if (els.propImage.value) step.image = els.propImage.value;
    const wasSimulating = step.simulateClick !== false;
    step.simulateClick = els.propSimulate.checked;
    // why: ao ligar "simular clique", o clique nasce no centro do destaque
    if (!wasSimulating && step.simulateClick && hasHotspot(step.hotspot)) {
      step.clickPoint = clickPointFromHotspot(step.hotspot);
    }
    if (els.propZoom) {
      // why: desmarcar grava false (desliga o smart default); marcar grava true; o player cobre o caso indefinido
      step.zoomHighlight = els.propZoom.checked;
    }
    if (step.type === "slide" && els.propEnableBranching?.checked) {
      step.branching = readBranchingFromForm(step.branching || defaultBranchingForStep(step));
      delete step.returnToBranch;
    } else {
      delete step.branching;
      if (els.propReturnBranch?.checked) step.returnToBranch = true;
      else delete step.returnToBranch;
    }
    step.caption = els.propCaption?.value || "";
    if (els.propAlt) {
      const alt = els.propAlt.value.slice(0, 300);
      if (alt.trim()) step.alt = alt;
      else delete step.alt;
    }
    if (els.propAltDecorative) {
      if (els.propAltDecorative.checked) step.altDecorative = true;
      else delete step.altDecorative;
      if (els.propAlt) els.propAlt.disabled = els.propAltDecorative.checked;
    }
    step.showCaption = els.propShowCaption ? els.propShowCaption.checked : true;
    writeHoldFromInput(step, options?.clampHold !== false);
    const isSlide = step.type === "slide";
    const typeChanged = wasSlide !== isSlide;
    const showBalloon = els.propShowPopover ? els.propShowPopover.checked : step.popover?.hidden !== true;
    step.popover = popoverWithBalloon(
      {
        title,
        description: els.propDescription.value,
        side: isSlide || typeChanged ? step.popover?.side || "bottom" : readChoice(els.propSide, "bottom"),
        align: isSlide || typeChanged ? step.popover?.align || "center" : readChoice(els.propAlign, "center"),
      },
      isSlide ? true : showBalloon,
    );
    if (isSlide && !typeChanged) {
      step.layout = {
        align: readChoice(els.propAlign, "start"),
        valign: readChoice(els.propSide, "center"),
      };
    }
    syncPropsSections(step);
    ensureVideoEditor().sync(step);
    syncSideAlignControls(step);
    syncImageButton();
    renderFilmstrip();
    renderCanvas();
    syncCaptionAudio();
    onChange();
  }

  function applyNarrationPanel() {
    if (suppressForm) return;
    const demo = getDemo();
    ensurePlayback(demo);
    ensureNarration(demo);
    demo.narration.enabled = els.narrationEnabled?.checked !== false;
    demo.narration.voiceURI = els.narrationVoice?.value || "";
    const lang = narrationLanguage(demo.narration.voiceURI);
    if (els.narrationVoiceId) {
      if (els.narrationVoiceId.dataset.language === lang && els.narrationVoiceId.value) {
        demo.narration.voices = { ...(demo.narration.voices || {}), [lang]: els.narrationVoiceId.value };
      } else {
        fillVoiceIdSelect(demo);
      }
    }
    const rate = Number(els.narrationRate?.value);
    demo.narration.rate = Number.isFinite(rate) ? Math.min(1.4, Math.max(0.7, rate)) : 1;
    if (els.narrationRateLabel) {
      els.narrationRateLabel.textContent = `${demo.narration.rate.toFixed(1)}×`;
    }
    const hold = Number(els.playbackDefaultHold?.value);
    demo.playback.defaultHoldSeconds =
      Number.isFinite(hold) && hold > 0 ? hold : DEFAULT_HOLD_SECONDS;
    if (els.propHold && !els.propHold.value) {
      els.propHold.placeholder = String(demo.playback.defaultHoldSeconds);
    }
    syncCaptionAudio();
    onChange();
  }

  function renameSceneInline(host, sceneNumber) {
    if (!host || host.dataset.editing === "1") return;
    const demo = getDemo();
    const n = Number(sceneNumber) || 1;
    const current = sceneLabel(demo, n) || "";
    host.dataset.editing = "1";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "inline-edit";
    input.id = "collab-scene-label";
    input.dataset.collabField = "sceneLabels";
    input.value = current;
    input.maxLength = 60;
    input.setAttribute("aria-label", t("editor.sceneNameAria"));
    host.replaceChildren(input);
    input.focus();
    input.select();

    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      host.dataset.editing = "0";
      const next = input.value.trim();
      if (save && next) {
        setSceneLabel(demo, n, next);
        onChange();
      }
      // why: paintSceneKicker não repinta enquanto houver input.inline-edit; sem tirar o campo aqui
      // ele ficava no slide após blur/Enter/Esc até recarregar a página
      host.textContent = save && next ? next : current;
      renderFilmstrip();
      syncForm();
      renderCanvas();
    };

    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
  }

  function openSceneModal(mode, sceneNumber) {
    const demo = getDemo();
    const modal = document.getElementById("modal-scene");
    const title = document.getElementById("modal-scene-title");
    const nameInput = document.getElementById("scene-name");
    const modeInput = document.getElementById("scene-mode");
    const numberInput = document.getElementById("scene-number");
    const submit = document.getElementById("btn-submit-scene");
    if (!modal || !nameInput) return;

    if (mode === "rename") {
      const n = Number(sceneNumber) || Number(currentStep()?.scene) || 1;
      title.textContent = t("modal.renameScene", { n });
      modeInput.value = "rename";
      numberInput.value = String(n);
      nameInput.value = sceneLabel(demo, n) || t("filmstrip.scene", { n });
      submit.textContent = t("modal.save");
    } else {
      title.textContent = t("modal.newScene");
      modeInput.value = "create";
      numberInput.value = "";
      nameInput.value = "";
      submit.textContent = t("modal.create");
    }
    modal.showModal();
    nameInput.focus();
    nameInput.select();
  }

  function commitSceneModal() {
    const demo = getDemo();
    const mode = document.getElementById("scene-mode")?.value || "create";
    const name = document.getElementById("scene-name")?.value || "";
    let n = Number(document.getElementById("scene-number")?.value) || 0;

    if (mode === "create") {
      const after = Number(currentStep()?.scene) || null;
      const step = {
        id: createStepId(),
        scene: 1,
        label: t("editor.newStep"),
        type: "screen",
        image: "",
        hotspot: { x: 40, y: 40, w: 14, h: 8 },
        clickPoint: { x: 47, y: 44 },
        popover: {
          title: t("editor.newStep"),
          description: t("editor.editHint"),
          side: "bottom",
          align: "center",
        },
        caption: "",
        simulateClick: true,
        onNext: "advance",
      };
      const idx = insertSceneAfter(demo, after, step, name);
      setDemo(demo);
      document.getElementById("modal-scene")?.close();
      if (idx >= 0) selectStep(idx);
      else renderFilmstrip();
      onChange();
      toast(t("toast.sceneCreated", { n: step.scene }));
      return;
    }

    if (!n) n = Number(currentStep()?.scene) || 1;
    setSceneLabel(demo, n, name);
    setDemo(demo);
    document.getElementById("modal-scene")?.close();
    syncForm();
    renderFilmstrip();
    renderCanvas();
    onChange();
    toast(t("toast.sceneRenamed", { n }));
  }

  function selectStep(index, opts = {}) {
    const demo = getDemo();
    const i = Number(index);
    if (!Number.isFinite(i) || i < 0 || i >= demo.steps.length) return;

    if (opts.range) {
      applySelection(rangeIndices(selectionAnchor, i, demo.steps.length), i, { keepAnchor: true });
    } else if (opts.toggle) {
      const next = toggleIndex(selectedSteps(), i, demo.steps.length);
      applySelection(next, i);
    } else {
      applySelection([i], i);
    }
    renderFilmstrip();
    syncForm();
    renderCanvas();
    ctx.onSelectStep?.(i);
  }

  function reorderSteps(fromIndex, toIndex, scene) {
    reorderStepGroup([fromIndex], toIndex, scene);
  }

  function reorderStepGroup(indices, insertBefore, scene) {
    const demo = getDemo();
    const sorted = normalizeIndices(indices, demo.steps.length);
    if (!sorted.length) return;
    const beforeIds = demo.steps.map((s) => s.id);
    const beforeScenes = demo.steps.map((s) => Number(s.scene) || 1);
    const { steps, selected } = moveIndices(demo.steps, sorted, insertBefore, scene);
    const unchanged =
      beforeIds.length === steps.length &&
      beforeIds.every((id, i) => id === steps[i]?.id) &&
      beforeScenes.every((s, i) => s === (Number(steps[i]?.scene) || 1));
    if (unchanged) return;
    demo.steps = steps;
    renumberScenes(demo);
    setDemo(demo);
    applySelection(selected, selected[0]);
    renderFilmstrip();
    syncForm();
    renderCanvas();
    onChange();
    toast(t("toast.orderUpdated"));
  }

  function addStep(asSlide = false) {
    const demo = getDemo();
    const prev = currentStep();
    const step = {
      id: createStepId(),
      scene: prev?.scene || 1,
      label: asSlide ? t("editor.newSlide") : t("editor.newStep"),
      type: asSlide ? "slide" : "screen",
      image: asSlide ? "" : prev?.image || "",
      hotspot: { x: 40, y: 40, w: 14, h: 8 },
      clickPoint: { x: 47, y: 44 },
      popover: {
        title: asSlide ? t("editor.newSlide") : t("editor.newStep"),
        description: t("editor.editHint"),
        side: "bottom",
        align: "center",
      },
      ...(asSlide ? { layout: { align: "start", valign: "center" } } : {}),
      caption: "",
      simulateClick: !asSlide,
      onNext: "advance",
    };
    const idx = demo.steps.length ? getSelectedIndex() + 1 : 0;
    demo.steps.splice(idx, 0, step);
    renumberScenes(demo);
    setDemo(demo);
    selectStep(idx);
    onChange();
    toast(t("toast.stepAdded"));
  }

  function duplicateStep() {
    const demo = getDemo();
    const indices = selectedSteps();
    if (!indices.length || !demo.steps.length) {
      toast(t("toast.nothingToDup"));
      return;
    }
    const copies = [];
    for (const i of indices) {
      const step = demo.steps[i];
      if (!step) continue;
      const copy = structuredClone(step);
      copy.id = createStepId();
      const base =
        copy.popover?.title ||
        copy.label ||
        (copy.type === "slide" ? t("editor.slideFallback") : t("editor.stepFallback"));
      const next = t("editor.copySuffix", { name: base });
      copy.label = next;
      if (!copy.popover) copy.popover = {};
      copy.popover.title = next;
      copies.push(copy);
    }
    if (!copies.length) {
      toast(t("toast.nothingToDup"));
      return;
    }
    const insertAt = indices[indices.length - 1] + 1;
    demo.steps.splice(insertAt, 0, ...copies);
    renumberScenes(demo);
    setDemo(demo);
    const newSelected = copies.map((_, k) => insertAt + k);
    applySelection(newSelected, newSelected[0]);
    renderFilmstrip();
    syncForm();
    renderCanvas();
    onChange();
    toast(copies.length > 1 ? t("toast.stepsDuplicated", { n: copies.length }) : t("toast.stepDuplicated"));
  }

  async function copyStepToClipboard() {
    const demo = getDemo();
    const indices = selectedSteps();
    if (!indices.length) {
      toast(t("toast.nothingToCopy"));
      return;
    }
    ensureCustomImages(demo);
    const { steps, images } = collectStepsForClipboard(demo.steps, indices, demo.customImages);
    if (!steps.length) {
      toast(t("toast.nothingToCopy"));
      return;
    }
    await putStepClipboard({ steps, step: steps[0], images });
    toast(steps.length > 1 ? t("toast.stepsCopied", { n: steps.length }) : t("toast.stepCopied"));
  }

  async function pasteStepFromClipboard() {
    const demo = getDemo();
    const record = await getStepClipboard();
    const rawSteps = record?.steps?.length ? record.steps : record?.step ? [record.step] : [];
    if (!rawSteps.length) {
      toast(t("toast.clipboardEmpty"));
      return;
    }
    ensureCustomImages(demo);
    const anchor = currentStep();
    const scene = Number(anchor?.scene) || 1;
    const pasted = [];
    for (const raw of rawSteps) {
      const { step, images } = cloneStepForPaste(raw, record.images || {});
      step.scene = scene;
      Object.assign(demo.customImages, images);
      pasted.push(step);
    }
    const idx = demo.steps.length ? getSelectedIndex() + 1 : 0;
    demo.steps.splice(idx, 0, ...pasted);
    renumberScenes(demo);
    setDemo(demo);
    const newSelected = pasted.map((_, k) => idx + k);
    applySelection(newSelected, newSelected[0]);
    renderFilmstrip();
    syncForm();
    renderCanvas();
    onChange();
    toast(pasted.length > 1 ? t("toast.stepsPasted", { n: pasted.length }) : t("toast.stepPasted"));
  }

  /** Colaboração: avisa antes de apagar um passo que outra pessoa está editando. Sem a flag, chama direto. */
  function guardedDelete() {
    const check = ctx.confirmStepDelete;
    if (!check) {
      deleteStep();
      return;
    }
    const demo = getDemo();
    const ids = selectedSteps().map((i) => demo.steps[i]?.id).filter(Boolean);
    Promise.all(ids.map((id) => check(id))).then((oks) => {
      if (oks.every(Boolean)) deleteStep();
    });
  }

  function deleteStep(opts = {}) {
    const demo = getDemo();
    if (!demo.steps.length) {
      if (!opts.silent) toast(t("toast.nothingToRemove"));
      return;
    }
    const indices = selectedSteps();
    const count = indices.length;
    const { steps, primary } = deleteIndices(demo.steps, indices);
    demo.steps = steps;
    renumberScenes(demo);
    setDemo(demo);
    if (!demo.steps.length) {
      selectedIndices = [];
      setSelectedIndex(0);
      refresh();
    } else {
      applySelection([primary], primary);
      renderFilmstrip();
      syncForm();
      renderCanvas();
    }
    onChange();
    if (!opts.silent) {
      toast(count > 1 ? t("toast.stepsRemoved", { n: count }) : t("toast.stepRemoved"));
    }
  }

  async function cutStepToClipboard() {
    const demo = getDemo();
    const indices = selectedSteps();
    if (!indices.length || !demo.steps.length) {
      toast(t("toast.nothingToCopy"));
      return;
    }
    ensureCustomImages(demo);
    const payload = collectStepsForClipboard(demo.steps, indices, demo.customImages);
    if (!payload.steps.length) {
      toast(t("toast.nothingToCopy"));
      return;
    }
    await putStepClipboard({ steps: payload.steps, step: payload.steps[0], images: payload.images });
    const count = payload.steps.length;
    deleteStep({ silent: true });
    toast(count > 1 ? t("toast.stepsCut", { n: count }) : t("toast.stepCut"));
  }

  function moveSelectionByArrow(delta, extend, { fromFilmstrip = false } = {}) {
    const demo = getDemo();
    if (!demo.steps.length) return;
    syncSelectionFromPrimary();
    const next = arrowSelection({
      anchor: selectionAnchor,
      active: getSelectedIndex(),
      length: demo.steps.length,
      delta,
      extend,
    });
    const same =
      next.active === getSelectedIndex() &&
      next.anchor === selectionAnchor &&
      next.indices.length === selectedIndices.length &&
      next.indices.every((n, i) => n === selectedIndices[i]);
    if (same) return;
    applySelection(next.indices, next.active, { keepAnchor: extend });
    renderFilmstrip();
    syncForm();
    renderCanvas();
    const el = els.filmstrip.querySelector(`.film-item[data-index="${next.active}"]`);
    el?.scrollIntoView({ block: "nearest" });
    if (fromFilmstrip) el?.focus();
  }

  function nudgeSelection(direction) {
    const demo = getDemo();
    const indices = selectedSteps();
    const insertBefore = nudgeBlockInsert(indices, direction, demo.steps.length);
    if (insertBefore == null) return;
    reorderStepGroup(indices, insertBefore);
  }

  function toggleShowCaptionOnSelection() {
    const demo = getDemo();
    const indices = selectedSteps();
    if (!indices.length) return;
    const on = nextCaptionVisibility(captionVisibilityState(demo.steps, indices));
    for (const i of indices) {
      if (demo.steps[i]) demo.steps[i].showCaption = on;
    }
    syncForm();
    renderCanvas();
    onChange();
  }

  async function ingestImageFiles(files, { createSteps }) {
    const list = [...files].filter((f) => f.type.startsWith("image/"));
    if (!list.length) {
      toast(t("toast.noValidImage"));
      return;
    }

    const demo = getDemo();
    ensureCustomImages(demo);
    const prev = currentStep();
    const refs = [];

    for (const file of list) {
      const dataUrl = await fileToDataUrl(file);
      const id = createStepId().replace("step-", "img-");
      demo.customImages[id] = {
        name: file.name,
        dataUrl,
        addedAt: Date.now(),
      };
      refs.push(`custom:${id}`);
    }
    // why: entra na hora com o original; a versão leve (WebP ≤2560 px) troca de lugar em segundo plano
    ctx.onMediaAdded?.(refs.map((ref) => demo.customImages[ref.slice(7)]?.dataUrl).filter(Boolean));

    if (createSteps) {
      let idx = demo.steps.length ? getSelectedIndex() + 1 : 0;
      const firstIdx = idx;
      refs.forEach((ref, i) => {
        const name = demo.customImages[ref.slice(7)].name.replace(/\.[^.]+$/, "");
        const step = {
          id: createStepId(),
          scene: prev?.scene || 1,
          label: name || `Imagem ${i + 1}`,
          type: "screen",
          image: ref,
          hotspot: { x: 40, y: 40, w: 14, h: 8 },
          clickPoint: { x: 47, y: 44 },
          popover: {
            title: name || t("editor.newHighlight"),
            description: t("editor.editExplain"),
            side: "bottom",
            align: "center",
          },
          caption: "",
          simulateClick: true,
          onNext: "advance",
        };
        demo.steps.splice(idx, 0, step);
        idx += 1;
      });
      setDemo(demo);
      selectStep(firstIdx);
      toast(t("toast.imagesAdded", { n: refs.length }));
    } else {
      const step = currentStep();
      if (step && step.type !== "slide") {
        step.image = refs[0];
        step.label = step.label || demo.customImages[refs[0].slice(7)].name;
      }
      setDemo(demo);
      fillImageSelect();
      syncForm();
      renderCanvas();
      renderFilmstrip();
      onChange();
      toast(t("toast.imageApplied"));
    }

    if (els.imageModal.open) renderImageGrid();
  }

  function openImageModal(mode = "replace") {
    pickMode = mode;
    const title = els.imageModal?.querySelector("h3");
    if (title) title.textContent = mode === "add" ? t("modal.images") : t("modal.pickImage");
    els.imageSearch.value = "";
    renderImageGrid();
    els.imageModal.showModal();
    els.imageSearch.focus();
  }

  function insertScreenStep(ref) {
    const demo = getDemo();
    const rawLabel = shortImageLabel(ref, demo).replace(/\.[^.]+$/, "");
    const prev = demo.steps[getSelectedIndex()];
    const step = {
      id: createStepId(),
      scene: prev?.scene || 1,
      label: rawLabel || t("editor.defaultImage"),
      type: "screen",
      image: ref,
      hotspot: { x: 40, y: 40, w: 14, h: 8 },
      clickPoint: { x: 47, y: 44 },
      popover: {
        title: rawLabel || t("editor.newHighlight"),
        description: t("editor.editExplain"),
        side: "bottom",
        align: "center",
      },
      caption: "",
      simulateClick: true,
      onNext: "advance",
    };
    const idx = demo.steps.length ? getSelectedIndex() + 1 : 0;
    demo.steps.splice(idx, 0, step);
    setDemo(demo);
    selectStep(idx);
    if (els.imageModal.open) renderImageGrid();
    toast(t("toast.imageAsStep"));
  }

  function renderImageGrid() {
    const demo = getDemo();
    ensureCustomImages(demo);
    const q = (els.imageSearch.value || "").trim().toLowerCase();
    const items = [];

    Object.entries(demo.customImages).forEach(([id, meta]) => {
      items.push({
        ref: `custom:${id}`,
        label: meta.name || id,
        src: meta.dataUrl,
        group: t("editor.imageGroup"),
      });
    });

    if (projectUsesCatalog(demo)) {
      IMAGE_CATALOG.forEach((path) => {
        items.push({
          ref: path,
          label: path,
          src: resolveImageSrc(demo, path),
          group: path.split("/")[0] || t("editor.catalogGroup"),
        });
      });
    }

    const filtered = items.filter(
      (it) => !q || it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q)
    );

    let html = "";
    let lastGroup = null;
    const gridPairs = [];
    filtered.forEach((it) => {
      if (it.group !== lastGroup) {
        lastGroup = it.group;
        html += `<div class="image-grid-group">${escapeHtml(it.group)}</div>`;
      }
      const active = currentStep()?.image === it.ref ? "is-selected" : "";
      const remove =
        it.ref.startsWith("custom:")
          ? `<button type="button" class="image-tile-remove" data-remove-image="${escapeAttr(it.ref)}" aria-label="${escapeAttr(t("editor.removeImage"))}" title="${escapeAttr(t("filmstrip.remove"))}">×</button>`
          : "";
      let imgAttrs = `alt="" loading="lazy" decoding="async"`;
      if (shouldDownscaleSrc(it.src)) {
        const key = thumbKey(it.src);
        gridPairs.push({ key, src: it.src });
        const ready = listThumbs.peek(key);
        imgAttrs = `data-thumb="${key}"${ready ? ` src="${escapeAttr(ready)}"` : ""} ${imgAttrs}`;
      } else if (it.src) {
        imgAttrs = `src="${escapeAttr(it.src)}" ${imgAttrs}`;
      }
      html += `
        <div class="image-tile-wrap">
          <button type="button" class="image-tile ${active}" data-ref="${escapeAttr(it.ref)}" title="${escapeAttr(it.label)}">
            <img ${imgAttrs} />
            <span>${escapeHtml(shortImageLabel(it.ref, demo))}</span>
          </button>
          ${remove}
        </div>`;
    });

    els.imageGrid.innerHTML =
      html || `<p class="image-grid-empty">Nenhuma imagem ainda. Arraste, cole ou envie do computador.</p>`;
    assignThumbs(listThumbs, "grid", els.imageGrid, gridPairs);
  }

  function removeCustomImage(ref) {
    if (!ref?.startsWith("custom:")) return;
    const id = ref.slice(7);
    const demo = getDemo();
    ensureCustomImages(demo);
    if (!demo.customImages[id]) return;
    delete demo.customImages[id];
    demo.steps.forEach((step) => {
      if (step.image === ref) step.image = "";
    });
    setDemo(demo);
    syncForm();
    renderCanvas();
    renderFilmstrip();
    renderImageGrid();
    onChange();
    toast(t("toast.imageRemoved"));
  }

  function withImageName(file) {
    if (file.name) return file;
    const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] || "png";
    return new File([file], `colada-${Date.now()}.${ext}`, { type: file.type });
  }

  function imageFilesFromTransfer(data) {
    const out = [];
    const push = (file) => {
      if (file && file.type.startsWith("image/")) out.push(withImageName(file));
    };
    if (data?.files?.length) {
      for (const file of data.files) push(file);
    }
    if (!out.length && data?.items) {
      for (const item of data.items) {
        if (item.kind === "file") push(item.getAsFile());
      }
    }
    return out;
  }

  async function ingestDroppedImages(data) {
    const files = imageFilesFromTransfer(data);
    if (!files.length) return false;
    await ingestImageFiles(files, {
      createSteps: pickMode === "add" || pickMode === "createSteps",
    });
    return true;
  }

  function applyImageRef(ref) {
    if (pickMode === "add") {
      insertScreenStep(ref);
      return;
    }
    const step = currentStep();
    if (!step || step.type === "slide") return;
    step.image = ref;
    const demo = getDemo();
    const label = shortImageLabel(ref, demo);
    const name = label.replace(/\.[^.]+$/, "");
    const defaults = new Set(["", t("editor.newStep"), t("editor.newHighlight"), t("editor.newSlide")]);
    if (!step.popover) step.popover = {};
    if (defaults.has(step.label || "") || defaults.has(step.popover.title || "")) {
      step.label = name;
      if (defaults.has(step.popover.title || "")) step.popover.title = name;
    }
    if (els.propTitle) els.propTitle.value = step.popover.title || step.label || "";
    fillImageSelect();
    els.propImage.value = ref;
    syncImageButton();
    renderCanvas();
    renderFilmstrip();
    onChange();
    els.imageModal.close();
    toast(t("toast.imageSelected"));
  }

  function closeFilmContextMenu() {
    filmMenuToken += 1;
    filmMenuEl?.remove();
    filmMenuEl = null;
    document.removeEventListener("pointerdown", onFilmMenuPointerDown, true);
    document.removeEventListener("keydown", onFilmMenuKeydown, true);
    window.removeEventListener("resize", closeFilmContextMenu);
    els.filmstrip?.removeEventListener("scroll", closeFilmContextMenu);
  }

  function onFilmMenuPointerDown(e) {
    if (!filmMenuEl || filmMenuEl.contains(e.target)) return;
    closeFilmContextMenu();
  }

  function onFilmMenuKeydown(e) {
    if (!filmMenuEl) return;
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      const index = Number(filmMenuEl.dataset.index);
      closeFilmContextMenu();
      els.filmstrip.querySelector(`.film-item[data-index="${index}"]`)?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = [...filmMenuEl.querySelectorAll("[role='menuitem'], [role='menuitemcheckbox']")].filter(
      (el) => !el.disabled
    );
    if (!items.length) return;
    e.preventDefault();
    e.stopPropagation();
    const current = items.indexOf(document.activeElement);
    let next = 0;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (e.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
    else next = current <= 0 ? items.length - 1 : current - 1;
    items[next].focus();
  }

  function placeFilmMenu(menu, x, y) {
    const pad = 8;
    let left = x;
    let top = y;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - rect.width - pad);
    if (rect.bottom > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - rect.height - pad);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function filmMenuButton(action, label, opts = {}) {
    const attrs = [
      `type="button"`,
      `role="${opts.role || "menuitem"}"`,
      `data-action="${action}"`,
      opts.disabled ? "disabled" : "",
      opts.danger ? `class="is-danger"` : "",
      opts.checked != null ? `aria-checked="${opts.checked}"` : "",
      opts.title ? `title="${escapeAttr(opts.title)}"` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const kbd = opts.kbd ? `<kbd class="film-context-kbd">${escapeHtml(opts.kbd)}</kbd>` : "";
    const badge = opts.badge
      ? `<span class="pro-badge"><svg class="pro-badge-crown" aria-hidden="true"><use href="#i-crown"></use></svg><span>${escapeHtml(t("billing.badge"))}</span></span>`
      : "";
    return `<button ${attrs}><span>${escapeHtml(label)}</span>${badge}${kbd}</button>`;
  }

  /** "Usar como capa do link" (só com o link permanente ligado; 👑 sem Pro). */
  function coverMenuItems(demo, index, indices) {
    const state = ctx.coverMenuState?.();
    if (!state?.enabled || indices.length > 1) return [];
    const step = demo.steps[index];
    if (!step) return [];
    const isCover = Boolean(step.id && demo.coverStepId === step.id);
    return [
      `<div class="film-context-sep" role="separator"></div>`,
      filmMenuButton("cover", t("filmstrip.useAsCover"), {
        role: "menuitemcheckbox",
        checked: isCover ? "true" : "false",
        title: t("filmstrip.useAsCoverTitle"),
        badge: !state.pro,
      }),
    ];
  }

  function playFromSelected(opts = {}) {
    closeFilmContextMenu();
    if (!onPlayFrom) return;
    const indices = Array.isArray(opts.indices)
      ? normalizeIndices(opts.indices, getDemo().steps.length)
      : [];
    const from = indices.length ? indices[0] : getSelectedIndex();
    onPlayFrom(from, {
      autoplay: !!opts.autoplay,
      ...(indices.length ? { indices } : {}),
    });
  }

  function watchFromSelected() {
    playFromSelected({ autoplay: true });
  }

  function runFilmMenuAction(action) {
    if (action === "preview") {
      playFromSelected({ indices: selectedSteps() });
      return;
    }
    if (action === "preview-auto") {
      playFromSelected({ autoplay: true, indices: selectedSteps() });
      return;
    }
    if (action === "generate-copy") {
      generateStepCopy(selectedSteps()).catch((err) => toast(err?.message || t("toast.llmCopyFail")));
      return;
    }
    if (action === "generate-audio") {
      generateCaptionAudio(selectedSteps()).catch((err) => toast(err?.message || t("toast.audioGenFail")));
      return;
    }
    if (action === "duplicate") {
      duplicateStep();
      return;
    }
    if (action === "copy") {
      copyStepToClipboard().catch((err) => toast(err?.message || t("toast.nothingToCopy")));
      return;
    }
    if (action === "cut") {
      cutStepToClipboard().catch((err) => toast(err?.message || t("toast.nothingToCopy")));
      return;
    }
    if (action === "paste") {
      pasteStepFromClipboard().catch((err) => toast(err?.message || t("toast.clipboardEmpty")));
      return;
    }
    if (action === "delete") {
      // why: o × do cartão saiu do celular (virou o menu ⋯); a confirmação vem junto.
      if (isCompactTouch() && !window.confirm(t("filmstrip.confirmRemove"))) return;
      guardedDelete();
      return;
    }
    if (action === "up") {
      nudgeSelection(-1);
      return;
    }
    if (action === "down") {
      nudgeSelection(1);
      return;
    }
    if (action === "show-caption") toggleShowCaptionOnSelection();
    if (action === "cover") ctx.onSetCover?.(getSelectedIndex());
    if (action === "comment") ctx.onAddComment?.();
  }

  async function openFilmContextMenu(x, y, index) {
    closeFilmContextMenu();
    const token = filmMenuToken;
    let canPaste = false;
    try {
      const record = await getStepClipboard();
      canPaste = !!record?.steps?.length;
    } catch {
      canPaste = false;
    }
    if (token !== filmMenuToken) return;
    const demo = getDemo();
    syncSelectionFromPrimary();
    const indices = selectedIndices;
    // why: em pé a filmstrip rola na horizontal — "para cima/baixo" ali vira "para a esquerda/direita".
    const horizontalStrip = isCompactTouch() && !isCompactLandscape();
    const captionState = captionVisibilityState(demo.steps, indices);
    const checked = captionState === "on" ? "true" : captionState === "mixed" ? "mixed" : "false";
    const menu = document.createElement("div");
    menu.id = "film-context-menu";
    menu.className = "film-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", t("filmstrip.menu"));
    menu.tabIndex = -1;
    menu.dataset.index = String(index);
    menu.innerHTML = [
      filmMenuButton("preview", t("toolbar.preview"), {
        title: t("toolbar.previewTitle"),
        kbd: t("shortcuts.previewChord"),
      }),
      filmMenuButton("preview-auto", t("toolbar.autoPreview"), {
        title: t("toolbar.autoPreviewTitle"),
        kbd: t("shortcuts.autoPreviewChord"),
      }),
      `<div class="film-context-sep" role="separator"></div>`,
      ...(ctx.canAddComment?.() ? [filmMenuButton("comment", t("comments.film.add")), `<div class="film-context-sep" role="separator"></div>`] : []),
      filmMenuButton("generate-copy", t("props.generateCopyShort"), {
        title: t("props.generateCopy"),
        badge: hostedBadge(Boolean(llmBridge() || llmConfigured)),
      }),
      filmMenuButton("generate-audio", t("props.generateAudio"), {
        badge: hostedBadge(Boolean(cartesiaBridge() || cartesiaConfigured)),
      }),
      `<div class="film-context-sep" role="separator"></div>`,
      filmMenuButton("duplicate", t("toolbar.duplicate"), { title: t("toolbar.duplicateTitle") }),
      filmMenuButton("copy", t("toolbar.copy"), { title: t("toolbar.copyTitle") }),
      filmMenuButton("cut", t("filmstrip.cut"), { title: t("filmstrip.cutTitle") }),
      filmMenuButton("paste", t("toolbar.paste"), {
        title: t("toolbar.pasteTitle"),
        disabled: !canPaste,
      }),
      filmMenuButton("delete", t("filmstrip.remove"), { danger: true }),
      `<div class="film-context-sep" role="separator"></div>`,
      filmMenuButton("up", t(horizontalStrip ? "filmstrip.moveLeft" : "filmstrip.moveUp"), {
        disabled: nudgeBlockInsert(indices, -1, demo.steps.length) == null,
      }),
      filmMenuButton("down", t(horizontalStrip ? "filmstrip.moveRight" : "filmstrip.moveDown"), {
        disabled: nudgeBlockInsert(indices, 1, demo.steps.length) == null,
      }),
      `<div class="film-context-sep" role="separator"></div>`,
      filmMenuButton("show-caption", t("props.showCaption"), {
        role: "menuitemcheckbox",
        checked,
      }),
      ...coverMenuItems(demo, index, indices),
    ].join("");
    document.body.appendChild(menu);
    filmMenuEl = menu;
    // why: no celular o menu vira folha colada na barra de baixo — cabe os 44px de toque e o
    // polegar alcança; no desktop continua sendo o menu de contexto no ponto do clique.
    if (isCompactTouch()) menu.classList.add("is-sheet");
    else placeFilmMenu(menu, x, y);
    menu.querySelector("button:not(:disabled)")?.focus();
    document.addEventListener("pointerdown", onFilmMenuPointerDown, true);
    document.addEventListener("keydown", onFilmMenuKeydown, true);
    window.addEventListener("resize", closeFilmContextMenu);
    els.filmstrip.addEventListener("scroll", closeFilmContextMenu);
    menu.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn || btn.disabled) return;
      const action = btn.dataset.action;
      closeFilmContextMenu();
      runFilmMenuAction(action);
    });
    menu.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  function armContextSnapshot() {
    syncSelectionFromPrimary();
    selectionBeforeContext = {
      indices: [...selectedIndices],
      anchor: selectionAnchor,
      primary: getSelectedIndex(),
    };
    window.clearTimeout(contextSnapshotTimer);
    contextSnapshotTimer = window.setTimeout(() => {
      selectionBeforeContext = null;
    }, 120);
  }

  function clearFilmDropMarks() {
    els.filmstrip.querySelectorAll(".film-item, .film-scene").forEach((el) => {
      el.classList.remove("drop-before", "drop-after", "is-drop-target");
    });
  }

  function bindFilmstripDnD() {
    els.filmstrip.addEventListener("dragstart", (e) => {
      if (e.target.closest("button, .inline-edit")) {
        e.preventDefault();
        return;
      }
      const sceneRow = e.target.closest(".film-scene");
      const item = e.target.closest(".film-item");
      if (sceneRow && !item) {
        filmDragKind = "scene";
        filmDragFrom = Number(sceneRow.dataset.scene) || 1;
        filmDragIndices = null;
        sceneRow.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", `scene:${filmDragFrom}`);
        return;
      }
      if (!item) return;
      filmDragKind = "step";
      filmDragFrom = Number(item.dataset.index);
      syncSelectionFromPrimary();
      if (selectedIndices.includes(filmDragFrom) && selectedIndices.length > 1) {
        filmDragIndices = [...selectedIndices];
      } else {
        filmDragIndices = [filmDragFrom];
        // why: não re-render no dragstart — o DOM do item arrastado sumiria e cancelaria o DnD
        selectedIndices = [filmDragFrom];
        setSelectedIndex(filmDragFrom);
        selectionAnchor = filmDragFrom;
        els.filmstrip.querySelectorAll(".film-item").forEach((el) => {
          const i = Number(el.dataset.index);
          el.classList.toggle("is-selected", i === filmDragFrom);
          el.classList.toggle("is-active", i === filmDragFrom);
          el.setAttribute("aria-selected", i === filmDragFrom ? "true" : "false");
        });
      }
      for (const i of filmDragIndices) {
        els.filmstrip.querySelector(`.film-item[data-index="${i}"]`)?.classList.add("is-dragging");
      }
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", filmDragIndices.join(","));
    });

    els.filmstrip.addEventListener("dragend", () => {
      els.filmstrip.querySelectorAll(".film-item, .film-scene").forEach((el) => {
        el.classList.remove("is-dragging");
      });
      clearFilmDropMarks();
      filmDragFrom = null;
      filmDragIndices = null;
      filmDragKind = "step";
    });

    function eventElement(target) {
      return target?.nodeType === 1 ? target : target?.parentElement || null;
    }

    function sceneAtPointer(target) {
      const node = eventElement(target);
      if (!node?.closest) return null;
      const sceneEl = node.closest(".film-scene");
      if (sceneEl) return Number(sceneEl.dataset.scene) || 1;
      const item = node.closest(".film-item");
      if (!item) return null;
      const demo = getDemo();
      return Number(demo.steps[Number(item.dataset.index)]?.scene) || 1;
    }

    function placeForScene(scene, clientY) {
      const header = els.filmstrip.querySelector(`.film-scene[data-scene="${scene}"]`);
      const items = [...els.filmstrip.querySelectorAll(".film-item")].filter((el) => {
        const demo = getDemo();
        return Number(demo.steps[Number(el.dataset.index)]?.scene) === scene;
      });
      const top = header?.getBoundingClientRect().top ?? items[0]?.getBoundingClientRect().top ?? clientY;
      const bottom = (items.at(-1) || header)?.getBoundingClientRect().bottom ?? clientY;
      return clientY > (top + bottom) / 2 ? "after" : "before";
    }

    els.filmstrip.addEventListener("dragover", (e) => {
      if (filmDragFrom === null) return;
      const node = eventElement(e.target);
      const item = node?.closest(".film-item");
      const sceneEl = node?.closest(".film-scene");
      if (!item && !sceneEl) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      clearFilmDropMarks();
      if (filmDragKind === "scene") {
        const scene = sceneAtPointer(e.target);
        if (scene == null) return;
        const header = els.filmstrip.querySelector(`.film-scene[data-scene="${scene}"]`);
        header?.classList.add(placeForScene(scene, e.clientY) === "after" ? "drop-after" : "drop-before");
        return;
      }
      if (sceneEl && !item) {
        sceneEl.classList.add("is-drop-target");
        return;
      }
      const rect = item.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      item.classList.add(before ? "drop-before" : "drop-after");
    });

    els.filmstrip.addEventListener("drop", (e) => {
      if (filmDragFrom === null) return;
      const node = eventElement(e.target);
      const item = node?.closest(".film-item");
      const sceneEl = node?.closest(".film-scene");
      if (!item && !sceneEl) return;
      e.preventDefault();
      const demo = getDemo();
      const fromIndex = filmDragFrom;
      const group = filmDragIndices?.length ? filmDragIndices : [fromIndex];

      if (filmDragKind === "scene") {
        const scene = sceneAtPointer(e.target);
        if (scene == null) return;
        const selected = currentStep();
        const moved = moveScene(demo, fromIndex, scene, placeForScene(scene, e.clientY));
        if (!moved) return;
        const idx = selected ? demo.steps.indexOf(selected) : 0;
        setDemo(demo);
        selectStep(Math.max(0, idx));
        onChange();
        toast(t("toast.sceneMoved"));
        return;
      }

      if (sceneEl && !item) {
        const scene = Number(sceneEl.dataset.scene) || 1;
        let cursor = sceneEl.nextElementSibling;
        while (cursor && !cursor.classList.contains("film-item")) {
          if (cursor.classList.contains("film-scene")) break;
          cursor = cursor.nextElementSibling;
        }
        const insertBefore = cursor?.classList.contains("film-item")
          ? Number(cursor.dataset.index)
          : demo.steps.length;
        reorderStepGroup(group, insertBefore, scene);
        return;
      }

      const targetIndex = Number(item.dataset.index);
      const rect = item.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      const insertBefore = before ? targetIndex : targetIndex + 1;
      const scene = Number(demo.steps[targetIndex]?.scene) || 1;
      reorderStepGroup(group, insertBefore, scene);
    });

    els.filmstrip.addEventListener(
      "pointerdown",
      (e) => {
        const item = e.target.closest?.(".film-item");
        if (!item) return;
        const contextGesture =
          e.button === 2 || (e.button === 0 && e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey);
        if (!contextGesture) return;
        armContextSnapshot();
      },
      true
    );

    els.filmstrip.addEventListener("contextmenu", (e) => {
      const item = e.target.closest(".film-item");
      if (!item) return;
      e.preventDefault();
      // why: o toque longo do celular começa o arraste antes; o menu do sistema não entra no meio.
      if (touchDrag?.held) return;
      e.stopPropagation();
      ignoreNextFilmClick = true;
      window.setTimeout(() => {
        ignoreNextFilmClick = false;
      }, 0);
      const index = Number(item.dataset.index);
      const before = selectionBeforeContext;
      selectionBeforeContext = null;
      window.clearTimeout(contextSnapshotTimer);
      if (before?.indices?.includes(index)) {
        const changed =
          before.anchor !== selectionAnchor ||
          before.primary !== getSelectedIndex() ||
          before.indices.length !== selectedIndices.length ||
          before.indices.some((n, i) => n !== selectedIndices[i]);
        if (changed) {
          selectionAnchor = before.anchor;
          const primary = before.indices.includes(before.primary) ? before.primary : index;
          applySelection(before.indices, primary, { keepAnchor: true });
          renderFilmstrip();
          syncForm();
          renderCanvas();
        }
      } else if (!selectedIndices.includes(index)) {
        selectStep(index);
      }
      openFilmContextMenu(e.clientX, e.clientY, index);
    });

    els.filmstrip.addEventListener("click", (e) => {
      if (ignoreNextFilmClick) {
        ignoreNextFilmClick = false;
        return;
      }
      const sceneLabelEl = e.target.closest('[data-action="rename-scene-inline"]');
      if (sceneLabelEl) {
        e.preventDefault();
        e.stopPropagation();
        renameSceneInline(sceneLabelEl, Number(sceneLabelEl.dataset.scene) || 1);
        return;
      }

      const fixed = e.target.closest(".film-fixed");
      if (fixed) {
        e.preventDefault();
        ctx.onOpenFixedStep?.(fixed.dataset.fixed);
        return;
      }
      const actionBtn = e.target.closest("[data-action]");
      const item = e.target.closest("[data-index]");
      if (!item) return;
      const index = Number(item.dataset.index);
      if (actionBtn) {
        e.preventDefault();
        e.stopPropagation();
        const action = actionBtn.dataset.action;
        if (action === "up") reorderStepGroup([index], index - 1);
        else if (action === "down") reorderStepGroup([index], index + 2);
        else if (action === "menu") {
          // why: no celular o ⋯ do cartão é a porta para mover, duplicar e excluir — as setas
          // e o × saíram do cartão para a filmstrip não gastar uma linha por passo.
          const anchor = actionBtn.getBoundingClientRect();
          if (!selectedIndices.includes(index)) selectStep(index);
          void openFilmContextMenu(anchor.left, anchor.bottom + 6, index);
        } else if (action === "delete") {
          if (!selectedIndices.includes(index) || selectedIndices.length <= 1) {
            applySelection([index], index);
          }
          if (isCompactTouch() && !window.confirm(t("filmstrip.confirmRemove"))) return;
          guardedDelete();
        }
        return;
      }
      selectStep(index, {
        toggle: e.metaKey || e.ctrlKey,
        range: e.shiftKey && !(e.metaKey || e.ctrlKey),
      });
    });

    els.filmstrip.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const fixed = e.target.closest(".film-fixed");
      if (fixed) {
        e.preventDefault();
        ctx.onOpenFixedStep?.(fixed.dataset.fixed);
        return;
      }
      const item = e.target.closest("[data-index]");
      if (!item) return;
      e.preventDefault();
      selectStep(Number(item.dataset.index), {
        toggle: e.metaKey || e.ctrlKey,
        range: e.shiftKey && !(e.metaKey || e.ctrlKey),
      });
    });

    // ── Reordenar arrastando no toque ─────────────────────────────────────────
    // why: no celular não existe dragstart/drop; segurar o cartão e arrastar faz o mesmo que
    // as setas ← → faziam, sem gastar uma linha do cartão. Toque curto continua selecionando e
    // o deslize continua rolando a faixa: o arraste só arma depois de TOUCH_DRAG_HOLD_MS parado.

    function filmstripIsHorizontal() {
      return isCompactTouch() && !isCompactLandscape();
    }

    function touchDragCards() {
      const demo = getDemo();
      return [...els.filmstrip.querySelectorAll(".film-item")].map((el) => {
        const rect = el.getBoundingClientRect();
        const index = Number(el.dataset.index);
        return {
          index,
          scene: Number(demo.steps[index]?.scene) || 1,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        };
      });
    }

    function paintTouchDragTarget() {
      if (!touchDrag) return;
      clearFilmDropMarks();
      touchDrag.target = dropTargetAt({
        x: touchDrag.x,
        y: touchDrag.y,
        horizontal: filmstripIsHorizontal(),
        cards: touchDragCards(),
      });
      const target = touchDrag.target;
      if (!target || target.index === touchDrag.from) return;
      els.filmstrip
        .querySelector(`.film-item[data-index="${target.index}"]`)
        ?.classList.add(target.before ? "drop-before" : "drop-after");
    }

    function markTouchDrag(from) {
      els.filmstrip
        .querySelectorAll(".film-item.is-touch-dragging")
        .forEach((el) => el.classList.remove("is-touch-dragging"));
      els.filmstrip.querySelector(`.film-item[data-index="${from}"]`)?.classList.add("is-touch-dragging");
    }

    function touchDragLoop() {
      const drag = touchDrag;
      if (!drag?.held) {
        touchDragRaf = 0;
        return;
      }
      const box = els.filmstrip.getBoundingClientRect();
      const horizontal = filmstripIsHorizontal();
      const step = edgeScrollSpeed({
        pos: horizontal ? drag.x : drag.y,
        min: horizontal ? box.left : box.top,
        max: horizontal ? box.right : box.bottom,
      });
      if (step) {
        if (horizontal) els.filmstrip.scrollLeft += step;
        else els.filmstrip.scrollTop += step;
        paintTouchDragTarget();
      }
      touchDragRaf = requestAnimationFrame(touchDragLoop);
    }

    function beginTouchDrag() {
      const drag = touchDrag;
      if (!drag) return;
      drag.held = true;
      try {
        els.filmstrip.setPointerCapture(drag.pointerId);
      } catch {
        /* o arraste segue enquanto o dedo estiver sobre a faixa */
      }
      document.body.classList.add("is-film-dragging");
      markTouchDrag(drag.from);
      paintTouchDragTarget();
      touchDragRaf = requestAnimationFrame(touchDragLoop);
    }

    function stopTouchDrag(commit) {
      const drag = touchDrag;
      if (!drag) return;
      touchDrag = null;
      window.clearTimeout(drag.timer);
      if (touchDragRaf) {
        cancelAnimationFrame(touchDragRaf);
        touchDragRaf = 0;
      }
      if (!drag.held) return; // toque curto: o clique segue o caminho normal
      document.body.classList.remove("is-film-dragging");
      clearFilmDropMarks();
      els.filmstrip
        .querySelectorAll(".film-item.is-touch-dragging")
        .forEach((el) => el.classList.remove("is-touch-dragging"));
      if (!commit) return;
      const insertBefore = insertBeforeFor(drag.target);
      if (insertBefore == null) return;
      // soltou no mesmo lugar (ou só segurou sem arrastar): deixa o clique selecionar como sempre
      if (insertBefore === drag.from || insertBefore === drag.from + 1) return;
      // why: o clique que vem depois do pointerup não deve re-selecionar o cartão nem abrir nada
      ignoreNextFilmClick = true;
      window.clearTimeout(ignoreFilmClickTimer);
      ignoreFilmClickTimer = window.setTimeout(() => {
        ignoreNextFilmClick = false;
      }, 400);
      reorderStepGroup([drag.from], insertBefore, drag.target.scene);
    }

    els.filmstrip.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" || !isCompactTouch() || touchDrag) return;
      const item = e.target.closest?.(".film-item");
      if (!item || e.target.closest("button, .inline-edit")) return;
      touchDrag = {
        from: Number(item.dataset.index),
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        held: false,
        target: null,
        timer: window.setTimeout(beginTouchDrag, TOUCH_DRAG_HOLD_MS),
      };
    });

    els.filmstrip.addEventListener("pointermove", (e) => {
      const drag = touchDrag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (!drag.held) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > TOUCH_DRAG_SLOP) {
          window.clearTimeout(drag.timer);
          touchDrag = null; // o dedo andou logo: é rolagem da faixa, não arraste
        }
        return;
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
      paintTouchDragTarget();
    });

    for (const type of ["pointerup", "pointercancel"]) {
      els.filmstrip.addEventListener(type, (e) => {
        if (!touchDrag || e.pointerId !== touchDrag.pointerId) return;
        stopTouchDrag(type === "pointerup");
      });
    }

    // why: sem captura ainda, sair da faixa cancela o toque longo (senão o arraste armaria com o dedo fora)
    els.filmstrip.addEventListener("pointerleave", () => {
      if (touchDrag && !touchDrag.held) {
        window.clearTimeout(touchDrag.timer);
        touchDrag = null;
      }
    });

    els.filmstrip.addEventListener(
      "touchmove",
      (e) => {
        if (touchDrag?.held) e.preventDefault();
      },
      { passive: false }
    );
  }

  function bindHotspotDrag() {
    function presenting() {
      return document.getElementById("view-editor")?.classList.contains("is-presenting");
    }

    els.hotspot.addEventListener("pointerdown", (e) => {
      if (presenting() || els.hotspot.classList.contains("is-previewing") || isCompactTouch()) return;
      if (e.target.dataset.handle) {
        dragMode = e.target.dataset.handle;
      } else {
        dragMode = "move";
      }
      try {
        els.hotspot.setPointerCapture(e.pointerId);
      } catch {
        /* o arraste segue se o ponteiro continuar sobre o destaque */
      }
      const rect = els.hotspot.getBoundingClientRect();
      dragStart = {
        x: e.clientX,
        y: e.clientY,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        frame: els.canvasFrame.getBoundingClientRect(),
        hotspot: currentStep()?.hotspot,
        click: currentStep() ? ensureClickPoint(currentStep()) : null,
      };
      e.preventDefault();
      e.stopPropagation();
    });

    els.hotspot.addEventListener("pointermove", (e) => {
      if (!dragMode || !dragStart) return;
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      const frame = dragStart.frame;
      let left = dragStart.left - frame.left;
      let top = dragStart.top - frame.top;
      let width = dragStart.width;
      let height = dragStart.height;

      if (dragMode === "move") {
        left += dx;
        top += dy;
      } else {
        if (dragMode.includes("e")) width = Math.max(24, dragStart.width + dx);
        if (dragMode.includes("s")) height = Math.max(24, dragStart.height + dy);
        if (dragMode.includes("w")) {
          width = Math.max(24, dragStart.width - dx);
          left = dragStart.left - frame.left + dx;
        }
        if (dragMode.includes("n")) {
          height = Math.max(24, dragStart.height - dy);
          top = dragStart.top - frame.top + dy;
        }
      }

      els.hotspot.style.left = left + "px";
      els.hotspot.style.top = top + "px";
      els.hotspot.style.width = width + "px";
      els.hotspot.style.height = height + "px";
      // why: o marcador acompanha o destaque ao vivo, não só no pointerup
      if (dragStart.click && !els.clickPoint.hidden) {
        placeClickPoint(followHotspot(dragStart.click, dragStart.hotspot, readHotspotFromDom()));
      }
      if (!popoverDrag) placeEditorPopover();
    });

    els.hotspot.addEventListener("pointerup", (e) => {
      if (!dragMode) return;
      const mode = dragMode;
      const start = dragStart;
      dragMode = null;
      dragStart = null;
      const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) : Infinity;
      // why: clique simples dentro do destaque (sem arrastar) posiciona o clique simulado ali
      if (mode === "move" && moved < 4) {
        const step = currentStep();
        if (step && step.type !== "slide") {
          placeHotspot(step.hotspot); // desfaz o tremor de até 3px do pointermove
          if (step.simulateClick !== false) {
            placeClickPoint(ensureClickPoint(step));
            setClickPointAtClient(e.clientX, e.clientY);
          }
          placeEditorPopover();
        }
        return;
      }
      commitHotspot();
    });

    // why: clique no destaque durante a prévia é tratado pelo player (createPlayer), igual ao /p

    els.canvasSlide.addEventListener("click", (e) => {
      if (!previewDriver || presenting()) return;
      e.preventDefault();
      e.stopPropagation();
      clickDriverNext();
    });

    els.clickPoint.addEventListener("pointerdown", (e) => {
      if (presenting() || isCompactTouch()) return;
      clickPointDragging = true;
      els.clickPoint.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    });

    els.clickPoint.addEventListener("pointermove", (e) => {
      if (!clickPointDragging) return;
      const frame = els.canvasFrame.getBoundingClientRect();
      const rect = getImageContentRect(els.canvasImage);
      const x = clamp(e.clientX - frame.left, rect.left, rect.left + rect.width);
      const y = clamp(e.clientY - frame.top, rect.top, rect.top + rect.height);
      const step = currentStep();
      if (step && hasHotspot(step.hotspot) && rect.width > 0 && rect.height > 0) {
        // why: com destaque, o clique só anda dentro dele (atenção e clique não divergem)
        placeClickPoint(
          clampClickToHotspot(
            { x: ((x - rect.left) / rect.width) * 100, y: ((y - rect.top) / rect.height) * 100 },
            step.hotspot
          )
        );
        return;
      }
      els.clickPoint.style.left = x + "px";
      els.clickPoint.style.top = y + "px";
    });

    els.clickPoint.addEventListener("pointerup", () => {
      if (!clickPointDragging) return;
      clickPointDragging = false;
      commitClickPoint();
    });

    els.canvasImage.addEventListener("click", (e) => {
      if (presenting() || isCompactTouch()) return;
      const step = currentStep();
      if (!step || step.type === "slide") return;

      // Shift+clique: centraliza o retângulo de destaque
      if (e.shiftKey) {
        const frame = els.canvasFrame.getBoundingClientRect();
        const rect = getImageContentRect(els.canvasImage);
        const hs = step.hotspot || { w: 12, h: 8 };
        const clickX = e.clientX - frame.left - rect.left;
        const clickY = e.clientY - frame.top - rect.top;
        const wPx = (hs.w / 100) * rect.width;
        const hPx = (hs.h / 100) * rect.height;
        els.hotspot.style.left = rect.left + clickX - wPx / 2 + "px";
        els.hotspot.style.top = rect.top + clickY - hPx / 2 + "px";
        els.hotspot.style.width = wPx + "px";
        els.hotspot.style.height = hPx + "px";
        commitHotspot();
        placeEditorPopover();
        return;
      }

      // Clique normal: define o ponto do clique simulado
      setClickPointAtClient(e.clientX, e.clientY);
    });
  }

  function bindChoice(group) {
    if (!group) return;
    group.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-value]");
      if (!btn || !group.contains(btn)) return;
      setChoice(group, btn.dataset.value);
      applyFormToStep();
    });
  }

  function cartesiaBridge() {
    const bridge = window.guiaDesktopApp;
    if (!bridge?.cartesiaStatus || !bridge.cartesiaSaveKey) return null;
    return bridge;
  }

  function llmBridge() {
    const bridge = window.guiaDesktopApp;
    if (!bridge?.llmStatus || !bridge.llmSave) return null;
    return bridge;
  }

  let llmConfigured = false;
  let cartesiaConfigured = false;

  function hostedBadge(hasByok) {
    return Boolean(showHostedBadge?.({ hasByok }));
  }

  function paintHostedBadges() {
    const copy = document.getElementById("pro-badge-copy");
    const audio = document.getElementById("pro-badge-audio");
    const copyPro = hostedBadge(Boolean(llmBridge() || llmConfigured));
    if (copy) copy.hidden = !copyPro;
    const copyTitle = document.getElementById("pro-badge-copy-title");
    if (copyTitle) copyTitle.hidden = !copyPro;
    if (audio) audio.hidden = !hostedBadge(Boolean(cartesiaBridge() || cartesiaConfigured));
  }

  async function hasOwnTts() {
    if (cartesiaBridge()) return true;
    if (cartesiaConfigured) return true;
    try {
      const status = await cartesiaKeyStatus();
      cartesiaConfigured = Boolean(status?.configured);
    } catch {
      cartesiaConfigured = false;
    }
    return cartesiaConfigured;
  }

  function syncLlmProviderUi() {
    const providerEl = document.getElementById("llm-provider");
    const wrapBase = document.getElementById("wrap-llm-base");
    const baseEl = document.getElementById("llm-base-url");
    const link = document.getElementById("link-llm-signup");
    const provider = resolveProvider(providerEl?.value || LLM_PROVIDERS.openrouter.id, baseEl?.value);
    if (wrapBase) wrapBase.hidden = provider.id !== "custom";
    if (link) {
      if (provider.keysUrl) {
        link.hidden = false;
        link.href = provider.keysUrl;
      } else {
        link.hidden = true;
      }
    }
  }

  function syncGenerateCopyButton() {
    const btn = document.getElementById("btn-generate-copy");
    if (!btn) return;
    btn.hidden = false;
  }

  function openLlmSettings() {
    const ev = new CustomEvent("gf-open-browser-keys", { cancelable: true });
    if (document.dispatchEvent(ev) === false) return;
    const more = document.getElementById("prefs-panel") || document.getElementById("more-panel");
    const panel = document.getElementById("narration-panel");
    if (!panel) return;
    // why: abre a engrenagem e fecha outros details para o painel de Ajustes ficar visível.
    if (more) more.open = true;
    document
      .querySelectorAll("details.theme-panel, details.export-panel")
      .forEach((el) => {
        if (el !== panel && el !== more) el.open = false;
      });
    panel.open = true;
    const llmFold = document.getElementById("settings-llm");
    if (llmFold) llmFold.open = true;
    panel.dispatchEvent(new Event("toggle"));
    document.getElementById("llm-key")?.focus();
  }

  async function refreshLlmStatus() {
    const statusEl = document.getElementById("llm-status");
    const clearBtn = document.getElementById("btn-llm-clear");
    const providerEl = document.getElementById("llm-provider");
    const baseEl = document.getElementById("llm-base-url");
    const modelEl = document.getElementById("llm-model");
    const bridge = llmBridge();
    try {
      const status = bridge ? await bridge.llmStatus() : await llmSettingsStatus();
      llmConfigured = !!status?.configured;
      if (providerEl && status?.provider) providerEl.value = status.provider;
      if (baseEl && status?.baseUrl) baseEl.value = status.baseUrl;
      if (modelEl && status?.model) modelEl.value = status.model;
      syncLlmProviderUi();
      if (statusEl) {
        if (status?.configured) {
          statusEl.textContent = status.masked
            ? t("llm.configured", { model: status.model || LLM_DEFAULT_MODEL, masked: status.masked })
            : t("llm.configuredNoMask");
        } else {
          statusEl.textContent = t("llm.statusHint");
        }
      }
      if (clearBtn) clearBtn.hidden = !status?.configured;
    } catch {
      llmConfigured = false;
      if (statusEl) statusEl.textContent = t("llm.badResponse");
      if (clearBtn) clearBtn.hidden = true;
    }
    syncGenerateCopyButton();
    paintHostedBadges();
  }

  async function saveLlmSettingsFromForm() {
    const providerEl = document.getElementById("llm-provider");
    const baseEl = document.getElementById("llm-base-url");
    const modelEl = document.getElementById("llm-model");
    const keyEl = document.getElementById("llm-key");
    const provider = resolveProvider(providerEl?.value, baseEl?.value);
    const model = String(modelEl?.value || "").trim() || LLM_DEFAULT_MODEL;
    const apiKey = String(keyEl?.value || "").trim();
    if (!isPlausibleLlmKey(apiKey)) {
      toast(t("toast.llmNeedKey"));
      return;
    }
    if (!model) {
      toast(t("toast.llmNeedModel"));
      return;
    }
    if (provider.id === "custom" && !normalizeBaseUrl(baseEl?.value)) {
      toast(t("llm.badBaseUrl"));
      return;
    }
    const settings = {
      provider: provider.id,
      baseUrl: provider.baseUrl || normalizeBaseUrl(baseEl?.value),
      model,
      apiKey,
    };
    const bridge = llmBridge();
    let result;
    try {
      result = bridge
        ? await bridge.llmSave(settings)
        : await putLlmSettings(settings).then(() => ({ ok: true }));
    } catch {
      result = { ok: false, error: t("toast.llmSaveFail") };
    } finally {
      if (keyEl) keyEl.value = "";
    }
    if (!result?.ok) {
      toast(result?.error || t("toast.llmSaveFail"));
      await refreshLlmStatus();
      return;
    }
    toast(t("toast.llmSaved"));
    await refreshLlmStatus();
  }

  async function clearLlmSettingsFromForm() {
    const bridge = llmBridge();
    let result;
    try {
      result = bridge ? await bridge.llmClear() : await deleteLlmSettings().then(() => ({ ok: true }));
    } catch {
      result = { ok: false, error: t("toast.llmClearFail") };
    }
    toast(result?.ok ? t("toast.llmCleared") : result?.error || t("toast.llmClearFail"));
    const defaults = defaultLlmSettings();
    const providerEl = document.getElementById("llm-provider");
    const baseEl = document.getElementById("llm-base-url");
    const modelEl = document.getElementById("llm-model");
    if (providerEl) providerEl.value = defaults.provider;
    if (baseEl) baseEl.value = defaults.baseUrl;
    if (modelEl) modelEl.value = defaults.model;
    await refreshLlmStatus();
  }

  async function listLlmModelsFromForm() {
    const bridge = llmBridge();
    const list = document.getElementById("llm-model-list");
    const btn = document.getElementById("btn-llm-list-models");
    if (btn) btn.disabled = true;
    try {
      let result;
      if (bridge?.llmListModels) {
        result = await bridge.llmListModels();
      } else {
        const settings = await readLlmSettings();
        result = await listModels({
          apiKey: settings.apiKey,
          baseUrl: settings.baseUrl,
        });
      }
      if (!result?.ok) {
        toast(result?.error || t("toast.llmCopyFail"));
        return;
      }
      if (list) {
        list.innerHTML = (result.models || [])
          .map((id) => `<option value="${String(id).replace(/"/g, "&quot;")}"></option>`)
          .join("");
      }
      toast(t("llm.modelsLoaded", { n: (result.models || []).length }));
    } catch (err) {
      toast(err?.message || t("toast.llmCopyFail"));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function setAiGenerating(kind, busy) {
    const panel = document.getElementById("props-panel");
    if (!panel) return;
    panel.classList.toggle("is-generating-copy", kind === "copy" && busy);
    panel.classList.toggle("is-generating-audio", kind === "audio" && busy);
    els.stepToolbar?.classList.toggle("is-generating-audio", kind === "audio" && busy);
    els.stepToolbar?.classList.toggle("is-generating-copy", kind === "copy" && busy);
  }

  function setGenerateBusy(kind, busy) {
    const btn = document.getElementById(kind === "copy" ? "btn-generate-copy" : "btn-generate-caption");
    const label = document.getElementById(kind === "copy" ? "btn-generate-copy-label" : "btn-generate-caption-label");
    if (btn) {
      btn.disabled = busy;
      if (busy) btn.setAttribute("aria-busy", "true");
      else btn.removeAttribute("aria-busy");
    }
    if (label) {
      label.textContent = busy
        ? t("toast.generating")
        : t(kind === "copy" ? "props.generateCopyShort" : "props.generateAudio");
    }
    if (kind === "copy" && els.stbGenerateCopy) {
      els.stbGenerateCopy.disabled = busy;
      if (busy) els.stbGenerateCopy.setAttribute("aria-busy", "true");
      else els.stbGenerateCopy.removeAttribute("aria-busy");
    }
    setAiGenerating(kind, busy);
  }

  function writeGeneratedCopy(step, parsed) {
    step.label = parsed.title;
    if (!step.popover) step.popover = { title: "", description: "", side: "bottom", align: "center" };
    step.popover.title = parsed.title;
    step.popover.description = parsed.description;
    step.caption = parsed.narration;
    // why: a IA também descreve a captura; só preenche o alt se o autor ainda não escreveu nem marcou decorativa
    if (parsed.alt && !String(step.alt || "").trim() && step.altDecorative !== true && step.type !== "slide") {
      step.alt = parsed.alt.slice(0, 300);
    }
  }

  async function generateCopyForStep(demo, step, idx) {
    const isSlide = step.type === "slide";
    const src = resolveImageSrc(demo, step.image);
    // why: slides de capa/capítulo não precisam de screenshot; screens ainda exigem imagem.
    if (!src && !isSlide) return { ok: false, reason: "image" };
    const focus = isSlide
      ? null
      : {
          hotspot: step.hotspot,
          clickPoint: ensureClickPoint(step),
          simulateClick: step.simulateClick !== false,
        };
    let imageDataUrl = "";
    if (src) {
      imageDataUrl = await shrinkImageDataUrl(src, {
        hotspot: focus?.hotspot,
        clickPoint: focus?.simulateClick ? focus.clickPoint : null,
      });
    }
    if (!imageDataUrl && !isSlide) return { ok: false, reason: "image" };
    const isCurrent = idx === getSelectedIndex();
    const messages = buildChatMessages({
      imageDataUrl: imageDataUrl || undefined,
      context: buildStepContext(demo.steps, idx),
      draft: {
        title: (isCurrent ? els.propTitle?.value : "") || step.popover?.title || step.label || "",
        description: (isCurrent ? els.propDescription?.value : "") || step.popover?.description || "",
        caption: (isCurrent ? els.propCaption?.value : "") || step.caption || "",
      },
      locale: getLocale(),
      focus,
      stepType: isSlide ? "slide" : "screen",
    });
    const hostedFirst = prefersHostedGeneration?.() === true;
    const bridge = hostedFirst ? null : llmBridge();
    let result;
    if (bridge?.llmComplete) {
      result = await bridge.llmComplete({ messages });
    } else if (!hostedFirst && llmConfigured) {
      const settings = await readLlmSettings();
      result = await chatCompletions({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        messages,
      });
    } else {
      const hosted = await completeHostedCopy(messages);
      if (!hosted.ok) {
        const handled = presentHostedFailure?.(hosted, "hostedAi");
        return {
          ok: false,
          reason: handled ? "gate" : "request",
          error: hosted.message || "",
        };
      }
      writeGeneratedCopy(step, hosted.copy);
      noteHostedUsage?.(hosted.data?.usage);
      return { ok: true };
    }
    if (!result?.ok) return { ok: false, reason: "request", error: result?.error || "" };
    const parsed = parseCopyJson(result.content);
    if (!parsed) return { ok: false, reason: "parse" };
    writeGeneratedCopy(step, parsed);
    return { ok: true };
  }

  async function generateStepCopy(indices) {
    const demo = getDemo();
    const list = normalizeIndices(
      Array.isArray(indices) ? indices : [getSelectedIndex()],
      demo.steps.length
    );
    if (!list.length) return;
    const hostedFirst = prefersHostedGeneration?.() === true;
    const ownLlm = !hostedFirst && Boolean(llmBridge() || llmConfigured);
    if (!ownLlm) {
      const gate = await ensureHostedFeature?.("hostedAi", () => generateStepCopy(indices));
      if (gate === "blocked") return;
      if (gate !== "proceed") {
        toast(t("toast.llmNeedKey"));
        openLlmSettings();
        return;
      }
    }
    setGenerateBusy("copy", true);
    let ok = 0;
    let skipped = 0;
    let failed = 0;
    let gated = false;
    let lastError = "";
    try {
      for (const idx of list) {
        const step = demo.steps[idx];
        if (!step) {
          skipped += 1;
          continue;
        }
        const outcome = await generateCopyForStep(demo, step, idx);
        if (outcome.ok) ok += 1;
        else if (outcome.reason === "image") skipped += 1;
        else if (outcome.reason === "gate") {
          gated = true;
          break;
        } else {
          failed += 1;
          lastError = outcome.reason === "parse" ? t("llm.badCopy") : outcome.error || t("toast.llmCopyFail");
        }
      }
    } catch (err) {
      failed += 1;
      lastError = err?.message || t("toast.llmCopyFail");
    } finally {
      setGenerateBusy("copy", false);
    }
    if (ok) {
      syncForm();
      renderFilmstrip();
      renderCanvas();
      onChange();
    }
    if (gated && !ok) return;
    if (ok && !failed && !skipped) {
      toast(ok > 1 ? t("toast.llmCopiedMany", { n: ok }) : t("toast.llmCopied"));
    } else if (ok) {
      toast(t("toast.llmCopyPartial", { ok, fail: failed + skipped }));
    } else if (skipped && !failed) {
      toast(t("llm.needImage"));
    } else {
      toast(lastError || t("toast.llmCopyFail"));
    }
  }

  async function refreshCartesiaStatus() {
    const statusEl = document.getElementById("cartesia-status");
    const clearBtn = document.getElementById("btn-cartesia-clear");
    if (!statusEl) return;
    const bridge = cartesiaBridge();
    try {
      const status = bridge ? await bridge.cartesiaStatus() : await cartesiaKeyStatus();
      cartesiaConfigured = Boolean(status?.configured);
      if (status?.configured) {
        statusEl.textContent = status.masked
          ? t("cartesia.configured", { masked: status.masked })
          : t("cartesia.configuredPlain");
        if (clearBtn) clearBtn.hidden = false;
        paintHostedBadges();
        return;
      }
      statusEl.textContent = t("cartesia.noKey");
      if (clearBtn) clearBtn.hidden = true;
    } catch {
      statusEl.textContent = t("cartesia.readFail");
      if (clearBtn) clearBtn.hidden = true;
    }
    paintHostedBadges();
  }

  async function saveCartesiaKey() {
    const input = document.getElementById("cartesia-key");
    const key = input?.value?.trim() || "";
    if (!isPlausibleApiKey(key)) {
      toast(t("toast.cartesiaKeyPrefix"));
      return;
    }
    const bridge = cartesiaBridge();
    let result;
    try {
      result = bridge ? await bridge.cartesiaSaveKey(key) : await putCartesiaKey(key).then(() => ({ ok: true }));
    } catch {
      result = { ok: false, error: t("toast.cartesiaSaveFail") };
    } finally {
      if (input) input.value = "";
    }
    if (!result?.ok) {
      toast(result?.error || t("toast.cartesiaSaveFail"));
      await refreshCartesiaStatus();
      return;
    }
    toast(bridge ? t("toast.cartesiaSavedKeychain") : t("toast.cartesiaSavedBrowser"));
    await refreshCartesiaStatus();
  }

  function captionTextForStep(step, idx) {
    let text = String(step?.caption || "").trim();
    if (idx === getSelectedIndex()) {
      const fromForm = String(els.propCaption?.value || "").trim();
      if (fromForm) text = fromForm;
    }
    return text;
  }

  /**
   * Áudio por idioma (PRD multi-idioma RF16/RF17): gera `plan` (langAudioPlan) e grava em
   * step.i18n[lang].narrationAudio com textHash. O piso do passo segue o idioma ativo no player (RF18).
   */
  async function generateLangAudio(plan) {
    const demo = getDemo();
    const items = Array.isArray(plan) ? plan : [];
    if (!demo || !items.length) return { ok: 0, failed: 0 };
    ensureNarration(demo);
    const hostedFirst = prefersHostedGeneration?.() === true;
    const ownTts = !hostedFirst && (await hasOwnTts());
    if (!ownTts) {
      const gate = await ensureHostedFeature?.("tts", () => generateLangAudio(plan));
      if (gate !== "proceed") {
        if (gate !== "blocked") toast(t("cartesia.noKey"));
        return { ok: 0, failed: 0, gated: true };
      }
    }
    setGenerateBusy("audio", true);
    let ok = 0;
    let failed = 0;
    let gated = false;
    let lastError = "";
    try {
      for (const it of items) {
        const step = demo.steps.find((x) => x.id === it.stepId);
        if (!step) continue;
        const language = String(it.locale || it.lang).toLowerCase().split("-")[0];
        try {
          let clips;
          let voiceId = it.voiceId || "";
          if (ownTts) {
            clips = await generateNarrationClips(it.text, { voiceURI: it.locale, voiceId, rate: demo.narration.rate, language });
          } else {
            const hosted = await synthesizeHostedSpeech(it.text, { voice: voiceId, language });
            if (!hosted.ok) {
              if (presentHostedFailure?.(hosted, "tts")) {
                gated = true;
                break;
              }
              throw new Error(hosted.message || t("toast.audioGenFail"));
            }
            clips = [hosted.clip];
            voiceId = voiceId || String(hosted.data?.voice || "");
            noteHostedUsage?.(hosted.data?.usage);
          }
          const durations = await measureClipDurations(clips);
          step.i18n = step.i18n || {};
          step.i18n[it.lang] = step.i18n[it.lang] || {};
          step.i18n[it.lang].narrationAudio = {
            source: "tts",
            language,
            voiceId,
            rate: demo.narration.rate ?? 1,
            playbackRate: normalizeCaptionPlaybackRate(step.narrationAudio?.playbackRate),
            durationSeconds: durations.reduce((sum, n) => sum + n, 0),
            clipDurations: durations,
            clips,
            textHash: textHash(it.text),
          };
          ok += 1;
        } catch (err) {
          failed += 1;
          lastError = err?.message || t("toast.audioGenFail");
        }
      }
    } finally {
      setGenerateBusy("audio", false);
    }
    if (ok) onChange();
    if (failed && !ok && lastError) toast(lastError);
    return { ok, failed, gated };
  }

  async function generateCaptionAudio(indices) {
    const demo = getDemo();
    ensureNarration(demo);
    const list = normalizeIndices(
      Array.isArray(indices) ? indices : [getSelectedIndex()],
      demo.steps.length
    );
    if (!list.length) return;
    const workable = list.filter((idx) => captionTextForStep(demo.steps[idx], idx));
    if (!workable.length) {
      toast(t("toast.needCaptionText"));
      return;
    }
    const hostedFirst = prefersHostedGeneration?.() === true;
    const ownTts = !hostedFirst && (await hasOwnTts());
    if (!ownTts) {
      const gate = await ensureHostedFeature?.("tts", () => generateCaptionAudio(indices));
      if (gate === "blocked") return;
      if (gate !== "proceed") {
        toast(t("cartesia.noKey"));
        return;
      }
    }
    setGenerateBusy("audio", true);
    let ok = 0;
    let failed = 0;
    let gated = false;
    let lastError = "";
    const skipped = list.length - workable.length;
    try {
      for (const idx of workable) {
        const step = demo.steps[idx];
        const text = captionTextForStep(step, idx);
        try {
          let clips;
          if (ownTts) {
            clips = await generateNarrationClips(text, {
              voiceURI: demo.narration.voiceURI,
              voiceId: narrationVoiceId(demo),
              rate: demo.narration.rate,
            });
          } else {
            const hosted = await synthesizeHostedSpeech(text, {
              voice: narrationVoiceId(demo),
              language: narrationLanguageOf(demo),
            });
            if (!hosted.ok) {
              if (presentHostedFailure?.(hosted, "tts")) {
                gated = true;
                break;
              }
              throw new Error(hosted.message || t("toast.audioGenFail"));
            }
            clips = [hosted.clip];
            noteHostedUsage?.(hosted.data?.usage);
          }
          const durations = await measureClipDurations(clips);
          const playbackRate = normalizeCaptionPlaybackRate(step.narrationAudio?.playbackRate);
          step.caption = text;
          step.narrationAudio = {
            source: "tts",
            caption: text,
            voiceURI: demo.narration.voiceURI || "",
            voiceId: narrationVoiceId(demo),
            language: narrationLanguageOf(demo),
            rate: demo.narration.rate ?? 1,
            playbackRate,
            durationSeconds: durations.reduce((sum, n) => sum + n, 0),
            clipDurations: durations,
            clips,
          };
          enforceHoldFloor(step);
          ok += 1;
        } catch (err) {
          failed += 1;
          lastError = err?.message || t("toast.audioGenFail");
        }
      }
    } finally {
      setGenerateBusy("audio", false);
    }
    if (ok) {
      syncForm();
      syncCaptionAudio();
      renderCanvas();
      onChange();
    }
    if (gated && !ok) return;
    if (ok && !failed && !skipped) {
      toast(ok > 1 ? t("toast.audioSavedMany", { n: ok }) : t("toast.audioSaved"));
    } else if (ok) {
      toast(t("toast.audioPartial", { ok, fail: failed + skipped }));
    } else {
      toast(lastError || t("toast.audioGenFail"));
    }
  }

  async function uploadCaptionAudio(file) {
    const step = currentStep();
    if (!step || !file) return;
    if (!String(file.type || "").startsWith("audio/") && !/\.(mp3|ogg|wav|m4a|aac|webm)$/i.test(file.name)) {
      toast(t("toast.chooseAudioFile"));
      return;
    }
    const btn = document.getElementById("btn-upload-caption");
    if (btn) {
      btn.disabled = true;
      btn.textContent = t("toast.uploading");
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      if (!String(dataUrl).startsWith("data:audio/")) {
        toast(t("toast.audioReadFail"));
        return;
      }
      const clips = [dataUrl];
      const durations = await measureClipDurations(clips);
      const playbackRate = normalizeCaptionPlaybackRate(step.narrationAudio?.playbackRate);
      step.narrationAudio = {
        source: "upload",
        name: file.name,
        caption: String(step.caption || "").trim(),
        playbackRate,
        durationSeconds: durations.reduce((sum, n) => sum + n, 0),
        clipDurations: durations,
        clips,
      };
      enforceHoldFloor(step);
      onChange();
      ctx.onMediaAdded?.(clips);
      syncCaptionAudio();
      toast(t("toast.audioUploaded"));
    } catch (err) {
      toast(err?.message || t("toast.audioUploadFail"));
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = t("props.uploadAudio");
      }
    }
  }

  function clearCaptionAudio() {
    const step = currentStep();
    if (!step?.narrationAudio) return;
    stopCaptionPlayer();
    delete step.narrationAudio;
    syncCaptionAudio();
    onChange();
    toast(t("toast.audioRemoved"));
  }

  async function clearCartesiaKey() {
    const bridge = cartesiaBridge();
    let result;
    try {
      result = bridge ? await bridge.cartesiaLogout() : await deleteCartesiaKey().then(() => ({ ok: true }));
    } catch {
      result = { ok: false, error: t("toast.cartesiaClearFail") };
    }
    toast(result?.ok ? t("toast.cartesiaCleared") : result?.error || t("toast.cartesiaClearFail"));
    await refreshCartesiaStatus();
  }


  /** why: alt discreto como no Canva/Notion — chip "ALT" na própria imagem abre um popover; ponto = estado. */
  function syncAltChip(step) {
    const chip = els.altChip;
    if (!chip) return;
    const show = Boolean(step) && step.type !== "slide";
    chip.hidden = !show;
    if (!show) {
      closeAltPop({ restoreFocus: false });
      return;
    }
    const state = step.altDecorative === true ? "decorative" : String(step.alt || "").trim() ? "set" : "missing";
    chip.dataset.state = state;
    const label = t(state === "set" ? "props.altChipSet" : state === "decorative" ? "props.altChipDecorative" : "props.altChipMissing");
    chip.setAttribute("aria-label", label);
    chip.title = label;
  }

  function placeAltPop() {
    const pop = els.altPop;
    const r = els.altChip?.getBoundingClientRect();
    if (!pop || !r) return;
    const w = Math.min(320, window.innerWidth - 16);
    pop.style.width = `${w}px`;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    pop.style.left = `${left}px`;
    const h = pop.offsetHeight || 200;
    const top = r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(r.bottom + 8, window.innerHeight - h - 8);
    pop.style.top = `${Math.max(8, top)}px`;
  }

  function openAltPop() {
    if (!els.altPop || !els.altChip) return;
    els.altPop.hidden = false;
    els.altChip.setAttribute("aria-expanded", "true");
    placeAltPop();
    (els.propAlt?.disabled ? els.propAltDecorative : els.propAlt)?.focus();
  }

  function closeAltPop({ restoreFocus = true } = {}) {
    if (!els.altPop || els.altPop.hidden) return;
    els.altPop.hidden = true;
    els.altChip?.setAttribute("aria-expanded", "false");
    if (restoreFocus) els.altChip?.focus();
  }

  function bindAltChip() {
    const chip = els.altChip;
    if (!chip || !els.altPop) return;
    for (const ev of ["pointerdown", "mousedown"]) chip.addEventListener(ev, (e) => e.stopPropagation());
    chip.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (els.altPop.hidden) openAltPop();
      else closeAltPop();
    });
    els.altPop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeAltPop();
      }
    });
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (els.altPop.hidden) return;
        if (els.altPop.contains(e.target) || chip.contains(e.target)) return;
        closeAltPop({ restoreFocus: false });
      },
      true
    );
    window.addEventListener("resize", () => {
      if (!els.altPop.hidden) placeAltPop();
    });
    const refresh = () => queueMicrotask(() => syncAltChip(currentStep()));
    els.propAlt?.addEventListener("input", refresh);
    els.propAltDecorative?.addEventListener("change", refresh);
  }

  function bindForm() {
    bindAltChip();
    [els.propTitle, els.propDescription, els.propCaption, els.propShowCaption, els.propSimulate, els.propShowPopover, els.propZoom, els.propAlt, els.propAltDecorative].forEach((el) => {
      if (!el) return;
      el.addEventListener("input", applyFormToStep);
      el.addEventListener("change", applyFormToStep);
    });
    els.propEnableBranching?.addEventListener("change", () => {
      const step = currentStep();
      if (!step) return;
      if (els.propEnableBranching.checked) {
        step.type = "slide";
        setChoice(els.propType, "slide");
        step.branching = defaultBranchingForStep(step);
        delete step.returnToBranch;
      } else {
        delete step.branching;
      }
      syncBranchingForm(step);
      applyFormToStep();
    });
    [els.propBranchTitle, els.propBranchSubtitle].forEach((el) => {
      el?.addEventListener("input", applyBranchingFromForm);
      el?.addEventListener("change", applyBranchingFromForm);
    });
    els.propReturnBranch?.addEventListener("change", applyBranchingFromForm);
    els.btnAddBranchOpt?.addEventListener("click", () => {
      const step = currentStep();
      if (!step?.branching) return;
      const norm = readBranchingFromForm(step.branching);
      if (norm.options.length >= 3) return;
      const demo = getDemo();
      const blocks = sceneBlocks(demo?.steps || []);
      const nextScene = blocks[Math.min(blocks.length - 1, norm.options.length)]?.scene || 1;
      norm.options.push({
        title: t("branching.option", { n: norm.options.length + 1 }),
        description: "",
        targetScene: nextScene,
      });
      step.branching = normalizeBranching(norm);
      syncBranchingForm(step);
      onChange();
      renderCanvas();
    });
    els.branchingOptionsList?.addEventListener("input", (e) => {
      if (!e.target.closest("[data-branch-field]")) return;
      applyBranchingFromForm();
    });
    els.branchingOptionsList?.addEventListener("change", (e) => {
      if (!e.target.closest("[data-branch-field]")) return;
      applyBranchingFromForm();
    });
    els.branchingOptionsList?.addEventListener("click", (e) => {
      const toggle = e.target.closest("[data-toggle-desc]");
      if (toggle) {
        const row = toggle.closest("[data-branch-opt]");
        const wrap = row?.querySelector("[data-branch-desc]");
        if (wrap) {
          wrap.hidden = false;
          toggle.remove();
          wrap.querySelector("input")?.focus({ preventScroll: true });
        }
        requestAnimationFrame(placeStbPop);
        return;
      }
      const btn = e.target.closest("[data-remove-opt]");
      if (!btn) return;
      const step = currentStep();
      if (!step?.branching) return;
      const idx = Number(btn.dataset.removeOpt);
      const norm = readBranchingFromForm(step.branching);
      if (norm.options.length <= 2) return;
      norm.options.splice(idx, 1);
      step.branching = normalizeBranching(norm);
      syncBranchingForm(step);
      onChange();
      renderCanvas();
    });
    if (els.propHold) {
      els.propHold.addEventListener("input", () => applyFormToStep({ clampHold: false }));
      els.propHold.addEventListener("change", () => applyFormToStep({ clampHold: true }));
    }
    document.getElementById("btn-caption-play")?.addEventListener("click", () => {
      toggleCaptionPlayback();
    });
    document.getElementById("btn-caption-rate")?.addEventListener("click", cycleCaptionRate);
    const captionSeek = document.getElementById("caption-seek");
    captionSeek?.addEventListener("pointerdown", () => {
      captionPlayer.seeking = true;
    });
    captionSeek?.addEventListener("input", () => {
      captionPlayer.seeking = true;
      renderCaptionPlayer();
      const ratio = Number(captionSeek.value || 0) / 1000;
      seekCaption(ratio);
    });
    captionSeek?.addEventListener("change", () => {
      captionPlayer.seeking = false;
      renderCaptionPlayer();
    });
    bindChoice(els.propType);
    bindChoice(els.propSide);
    bindChoice(els.propAlign);

    [
      els.narrationEnabled,
      els.narrationVoice,
      els.narrationVoiceId,
      els.narrationRate,
      els.playbackDefaultHold,
    ].forEach((el) => {
      if (!el) return;
      el.addEventListener("input", applyNarrationPanel);
      el.addEventListener("change", applyNarrationPanel);
    });

    // why: o modo é do projeto — só o ⚙ Preferências (o menu do Preview só escolhe de onde tocar)
    bindPlaybackModeControls(document, {
      getDemo,
      t,
      onChanged: (mode) => {
        onChange();
        toast(t("mode.changed", { mode: t(mode === "gallery" ? "mode.gallery" : "mode.guided") }));
      },
    });

    document.getElementById("narration-panel")?.addEventListener("toggle", (event) => {
      if (event.currentTarget.open) {
        refreshCartesiaStatus();
        refreshLlmStatus();
      }
    });
    document.getElementById("btn-cartesia-save")?.addEventListener("click", saveCartesiaKey);
    document.getElementById("btn-cartesia-clear")?.addEventListener("click", clearCartesiaKey);
    refreshCartesiaStatus();

    document.getElementById("llm-provider")?.addEventListener("change", syncLlmProviderUi);
    document.getElementById("btn-llm-save")?.addEventListener("click", saveLlmSettingsFromForm);
    document.getElementById("btn-llm-clear")?.addEventListener("click", clearLlmSettingsFromForm);
    document.getElementById("btn-llm-list-models")?.addEventListener("click", listLlmModelsFromForm);
    document.getElementById("btn-generate-copy")?.addEventListener("click", generateStepCopy);
    refreshLlmStatus();

    document.getElementById("btn-generate-caption")?.addEventListener("click", generateCaptionAudio);
    document.getElementById("btn-upload-caption")?.addEventListener("click", () => {
      els.captionAudioFile?.click();
    });
    els.captionAudioFile?.addEventListener("change", async () => {
      const file = els.captionAudioFile.files?.[0];
      els.captionAudioFile.value = "";
      if (!file) return;
      await uploadCaptionAudio(file);
    });
    els.btnClearCaptionAudio?.addEventListener("click", clearCaptionAudio);

    document.getElementById("btn-narration-bg")?.addEventListener("click", () => {
      els.narrationBgFile?.click();
    });
    els.narrationBgFile?.addEventListener("change", async () => {
      const file = els.narrationBgFile.files?.[0];
      els.narrationBgFile.value = "";
      if (!file) return;
      const demo = getDemo();
      ensureNarration(demo);
      const dataUrl = await fileToDataUrl(file);
      demo.narration.background = { name: file.name, dataUrl };
      syncNarrationPanel();
      onChange();
      ctx.onMediaAdded?.([dataUrl]);
      toast(t("toast.bgAdded"));
    });
    els.btnNarrationBgClear?.addEventListener("click", () => {
      const demo = getDemo();
      ensureNarration(demo);
      demo.narration.background = null;
      syncNarrationPanel();
      onChange();
      toast(t("toast.bgRemoved"));
    });

    document.getElementById("btn-add-step")?.addEventListener("click", () => addStep(false));
    document.getElementById("btn-add-slide")?.addEventListener("click", () => addStep(true));
    document.getElementById("btn-add-scene")?.addEventListener("click", () => openSceneModal("create"));
    document.getElementById("btn-cancel-scene")?.addEventListener("click", () => {
      document.getElementById("modal-scene")?.close();
    });
    document.getElementById("form-scene")?.addEventListener("submit", (e) => {
      e.preventDefault();
      commitSceneModal();
    });
    document.getElementById("btn-dup-step")?.addEventListener("click", duplicateStep);
    document.getElementById("btn-copy-step")?.addEventListener("click", () => {
      copyStepToClipboard().catch((err) => {
        console.error(err);
        toast(err?.message || t("toast.nothingToCopy"));
      });
    });
    document.getElementById("btn-paste-step")?.addEventListener("click", () => {
      pasteStepFromClipboard().catch((err) => {
        console.error(err);
        toast(err?.message || t("toast.clipboardEmpty"));
      });
    });
    document.getElementById("btn-cut-step")?.addEventListener("click", () => {
      closeFilmContextMenu();
      cutStepToClipboard().catch((err) => {
        console.error(err);
        toast(err?.message || t("toast.nothingToCopy"));
      });
    });
    document.getElementById("btn-delete-step")?.addEventListener("click", () => {
      closeFilmContextMenu();
      if (!currentStep()) return;
      guardedDelete();
    });

    window.addEventListener("keydown", (e) => {
      const editorView = document.getElementById("view-editor");
      if (!editorView || editorView.hidden) return;
      if (editorView.classList.contains("is-presenting")) return;
      if (document.querySelector("dialog[open]")) return;
      // why: título, descrição e narração no palco são contenteditable — mesmos atalhos do painel.
      if (isTypingTarget(e.target)) return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        closeFilmContextMenu();
        duplicateStep();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        closeFilmContextMenu();
        copyStepToClipboard().catch(() => {});
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        closeFilmContextMenu();
        pasteStepFromClipboard().catch(() => {});
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "x") {
        e.preventDefault();
        closeFilmContextMenu();
        cutStepToClipboard().catch(() => {});
        return;
      }

      if (!mod && !e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        if (filmMenuEl) return;
        e.preventDefault();
        moveSelectionByArrow(e.key === "ArrowUp" ? -1 : 1, e.shiftKey, {
          fromFilmstrip: !!els.filmstrip?.contains(e.target),
        });
        return;
      }

      if (!mod && !e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        if (e.shiftKey) watchFromSelected();
        else playFromSelected();
        return;
      }

      if (mod || e.altKey) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if (!currentStep()) return;
      e.preventDefault();
      closeFilmContextMenu();
      guardedDelete();
    });
    document.getElementById("btn-empty-step")?.addEventListener("click", () => addStep(false));
    document.getElementById("btn-empty-slide")?.addEventListener("click", () => addStep(true));
    document.getElementById("btn-empty-images")?.addEventListener("click", () => {
      openImageModal("add");
    });

    function closeSlidePreview() {
      if (!previewDriver) return;
      try {
        previewDriver.destroy();
      } catch {
        /* ignore */
      }
      previewDriver = null;
    }
    document.getElementById("btn-play-from")?.addEventListener("click", () => playFromSelected());
    document.getElementById("btn-preview-here")?.addEventListener("click", () => playFromSelected());
    document.getElementById("btn-preview-start")?.addEventListener("click", () => {
      closeFilmContextMenu();
      if (!onPlayFrom || !getDemo()?.steps?.length) return;
      onPlayFrom(0, { autoplay: false });
    });
    document.getElementById("btn-preview-auto")?.addEventListener("click", () => {
      document.getElementById("preview-panel")?.removeAttribute("open");
      watchFromSelected();
    });
    document.getElementById("canvas-slide-play")?.addEventListener("click", (e) => {
      if (document.getElementById("view-editor")?.classList.contains("is-presenting")) return;
      e.stopPropagation();
      closeSlidePreview();
      playFromSelected();
    });
    document.getElementById("canvas-slide-close")?.addEventListener("click", (e) => {
      if (document.getElementById("view-editor")?.classList.contains("is-presenting")) return;
      e.stopPropagation();
      closeSlidePreview();
    });

    document.getElementById("btn-add-images")?.addEventListener("click", () => {
      openImageModal("add");
    });

    els.imagesFile?.addEventListener("change", async (e) => {
      const files = e.target.files;
      if (!files?.length) return;
      const createSteps = pickMode === "createSteps" || pickMode === "add";
      await ingestImageFiles(files, { createSteps });
      e.target.value = "";
      if (pickMode !== "add") pickMode = "replace";
    });

    document.getElementById("btn-pick-image")?.addEventListener("click", () => {
      openImageModal("replace");
    });

    document.getElementById("btn-close-image-modal")?.addEventListener("click", () => {
      els.imageModal.close();
    });
    els.imageModal?.addEventListener("close", () => {
      listThumbs.releaseScope("grid");
    });

    document.getElementById("btn-upload-in-modal")?.addEventListener("click", () => {
      els.imagesFile.click();
    });

    els.imageSearch?.addEventListener("input", renderImageGrid);

    els.imageGrid?.addEventListener("click", (e) => {
      const remove = e.target.closest("[data-remove-image]");
      if (remove) {
        removeCustomImage(remove.dataset.removeImage);
        return;
      }
      const tile = e.target.closest("[data-ref]");
      if (!tile) return;
      applyImageRef(tile.dataset.ref);
    });

    els.imageModal?.addEventListener("click", (e) => {
      if (e.target === els.imageModal) els.imageModal.close();
    });

    els.imageModal?.addEventListener("dragover", (e) => {
      const items = e.dataTransfer?.items;
      const hasFile = items ? [...items].some((item) => item.kind === "file") : e.dataTransfer?.files?.length;
      if (!hasFile) return;
      e.preventDefault();
      els.imageModal.classList.add("is-drop");
    });
    els.imageModal?.addEventListener("dragleave", (e) => {
      if (e.relatedTarget && els.imageModal.contains(e.relatedTarget)) return;
      els.imageModal.classList.remove("is-drop");
    });
    els.imageModal?.addEventListener("drop", async (e) => {
      e.preventDefault();
      els.imageModal.classList.remove("is-drop");
      await ingestDroppedImages(e.dataTransfer);
    });
    els.imageModal?.addEventListener("paste", (e) => {
      const files = imageFilesFromTransfer(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      ingestImageFiles(files, {
        createSteps: pickMode === "add" || pickMode === "createSteps",
      });
    });

    document.querySelectorAll("[data-theme-key]").forEach((input) => {
      input.addEventListener("input", () => {
        const demo = getDemo();
        demo.theme = formToTheme(demo.theme);
        applyTheme(demo.theme);
        onChange();
      });
    });

    window.addEventListener("resize", () => {
      const step = currentStep();
      if (!step) return;
      if (step.type === "slide") {
        sizeSlideLikeImage(els.canvasSlide, els.canvasStage, getDemo(), step, resolveImageSrc);
        placeCaptionPlaceholder();
        return;
      }
      placeHotspot(step.hotspot);
      if (step.simulateClick !== false) placeClickPoint(ensureClickPoint(step));
      else els.clickPoint.hidden = true;
      placeEditorPopover();
      placeCaptionPlaceholder();
    });
  }

  function stopPreview() {
    if (previewDriver) {
      try {
        previewDriver.destroy();
      } catch {
        /* ignore */
      }
      previewDriver = null;
    }
    pauseCaption();
    stopSpeech();
    clickFx.reset();
    els.hotspot.classList.remove("is-previewing");
    hideEditorPopover();
    for (const el of inlineFields()) {
      if (!el) continue;
      el.contentEditable = "false";
      syncInlinePlaceholder(el, el.textContent, false);
    }
    if (els.canvasCaption && !String(els.canvasCaption.textContent || "").trim()) {
      els.canvasCaption.hidden = true;
    }
  }

  function revealSelected() {
    const el = els.filmstrip?.querySelector(`.film-item[data-index="${getSelectedIndex()}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }

  function refresh() {
    const demo = getDemo();
    if (demo && renumberScenes(demo)) onChange();
    fillImageSelect();
    renderFilmstrip();
    syncForm();
    renderCanvas();
    if (els.imageModal?.open) renderImageGrid();
    ctx.onRefresh?.();
  }

  bindFilmstripDnD();
  bindHotspotDrag();
  bindInlineEditing();
  bindPopoverDrag();
  bindForm();
  bindLayoutChrome();

  /** IA com a chave do autor (BYOK, OSS) para tradução; `null` sem chave configurada. */
  async function byokLlmComplete(messages, { maxTokens = 4096 } = {}) {
    const bridge = llmBridge();
    if (bridge?.llmComplete) return bridge.llmComplete({ messages, maxTokens });
    if (!llmConfigured) return null;
    const settings = await readLlmSettings();
    return chatCompletions({ apiKey: settings.apiKey, baseUrl: settings.baseUrl, model: settings.model, messages, maxTokens });
  }

  /** Para o player de áudio do passo e qualquer fala do editor (troca de projeto, saída). */
  function stopAudio() {
    stopCaptionPlayer();
    stopSpeech();
  }

  return { refresh, revealSelected, selectStep, currentStep, pauseCaption, stopPreview, stopAudio, paintHostedBadges, setEditLang, getEditLang: () => activeEditLang(), generateLangAudio, byokLlmComplete, hasByokLlm: () => Boolean(llmBridge()?.llmComplete || llmConfigured) };
}

function getImageContentRect(img) {
  return {
    left: 0,
    top: 0,
    width: img.clientWidth || img.naturalWidth,
    height: img.clientHeight || img.naturalHeight,
  };
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return escapeHtml(str);
}
