import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("../popup.html", import.meta.url), "utf8");

test("popup: Iniciar fica no topo, antes das Novidades recolhidas", () => {
  const start = html.indexOf('id="start"');
  const panels = html.indexOf('id="panels"');
  const news = html.indexOf('id="news"');
  const advanced = html.indexOf('id="advanced"');
  const keys = html.indexOf('id="keys"');
  assert.ok(start > 0 && panels > 0 && news > 0);
  assert.ok(panels < start, "botão de iniciar está em #panels");
  assert.ok(panels < news, "#panels (CTA) vem antes das Novidades");
  assert.ok(news < advanced, "Novidades vem antes de Avançado");
  assert.ok(advanced < keys, "atalhos ficam no rodapé");
  assert.match(html, /<details id="news"/);
  assert.doesNotMatch(html, /id="help"|id="name-preview"/);
  assert.ok(html.indexOf('id="restricted"') < panels, "aviso de página bloqueada vem antes do CTA");
});

test("popup: Novidades abrem se o selo de novidades estava aceso", () => {
  const js = readFileSync(new URL("../popup.js", import.meta.url), "utf8");
  const bg = readFileSync(new URL("../background.js", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<details id="news"[^>]*\sopen/, "HTML parte recolhido");
  assert.match(bg, /newsPending:\s*Boolean\(whatsNew\?\.pending\)/);
  assert.match(js, /state\?\.newsPending/);
  assert.match(js, /getElementById\("news"\)\.open = true/);
  assert.ok(js.indexOf("newsPending") < js.indexOf("WHATS_NEW_SEEN"), "lê o selo antes de marcar como visto");
  assert.match(bg, /actionAppearance/);
  assert.match(bg, /NEWS_ICON_PATHS|icon16-news\.png/);
  assert.match(bg, /setIcon\(\{\s*path:\s*appearance\.icon/);
  assert.match(bg, /setBadgeText\(\{\s*text:\s*appearance\.text/);
});
