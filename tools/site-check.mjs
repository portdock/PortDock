// 사이트 빌드 결과 검사 — 검색엔진이 보는 것(제목·설명·canonical·구조화 데이터·내부 링크·sitemap)을 외부 서비스 없이 확인한다.
// 쓰는 법: npm run build -w portdock-site 뒤 node tools/site-check.mjs [site/dist] [--assets 이름목록.txt]
//   --assets: 실제 릴리스 자산 이름(한 줄에 하나 — 예: gh api repos/portdock/PortDock/releases/latest --jq '.assets[].name')과도 대조. 없으면 release.yml 기준만
// 실패(종료 코드 1): 릴리스 내려받기 링크(/releases/latest/download/<이름>)가 release.yml 이 만드는 파일 이름에 없음, 제목·설명 없음·중복·너무 김, h1 이 하나가 아님, 제목 단계 건너뜀, img alt 없음,
//   canonical·hreflang 이 SITE 와 다름, x-default 가 영어판(hreflang en)과 다름, JSON-LD 파싱 실패·필수 필드 없음, 깨진 내부 링크, sitemap 누락, robots.txt 의 Sitemap 줄 없음.
//   여러 언어(site/src/i18n/langs.ts·scope.ts): hreflang 은 서로 짝이 맞아야 하고(A 가 B 를 가리키면 B 도 같은 묶음), 쪽 자신의 언어를 포함해야 하며,
//   추가 언어(ja 등)는 그 언어의 번역 범위(scope.ts — 1차 묶음 SCOPE 공통 + 언어별 2차 묶음 MORE[언어])의 쪽에만 — 빌드 결과·sitemap 의 /<언어>/ 주소가
//   언어마다 그 목록과 같아야 한다(extraPages()). sitemap 의 xhtml:link 도 있는 쪽만 가리켜야 한다.
//   추가 언어 쪽에서 그 언어로 번역된 쪽(/<언어>/…)으로 가는 링크 글에 «(英語)» 같은 영어 표시(ui.ts inEnglish)가 없어야 한다.
// 길이 기준(대략): 검색 결과 제목 약 600px, 설명 약 920px. 한글·한자 한 글자 = 2칸, 나머지 = 1칸으로 세어 제목 66칸·설명 160칸까지.
import fs from "node:fs";
import path from "node:path";
import { releaseAssetNames } from "./release-assets.mjs";
// 언어 목록·번역 범위는 사이트 소스 한 곳에서(node 가 .ts 를 그대로 읽는다 — 타입 지우기)
import { LANGS, LANG_META, EXTRA_LANGS } from "../site/src/i18n/langs.ts";
import { extraPages } from "../site/src/i18n/scope.ts";
import { isHiddenUrl } from "../site/src/data/hidden.ts";

const argv = process.argv.slice(2);
const ai = argv.indexOf("--assets");
const assetsFile = ai >= 0 ? argv.splice(ai, 2)[1] : null;
const dist = path.resolve(argv[0] ?? "site/dist");
const TITLE_MAX = 66;
const DESC_MIN = 70;
const DESC_MAX = 160;
const HTML_MAX = 150 * 1024;
// 레지스터가 1,000칸이 넘는 장비 쪽(NEX1200 1,516칸 ≈ 650KB)은 표 한 장이라 나눌 수 없다 — 구글이 읽는 HTML 한도(2MB)보다 작은 1MB 까지만 허용
const HTML_MAX_DEVICE = 1024 * 1024;
const isDevicePage = (file) => /(^|\/)devices\/[^/]+\/[^/]+\/index\.html$/.test(file);

const errors = [];
const warns = [];
const err = (file, msg) => errors.push(`${file}: ${msg}`);

/** 검색 결과에서 차지하는 너비(대략) — 한글·한자·전각 = 2 */
export const width = (s) => [...s].reduce((n, c) => n + (/[ᄀ-ᇿ⺀-鿿가-힯＀-￯]/.test(c) ? 2 : 1), 0);
const decode = (s) =>
  s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'" })[e] ?? m);
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}=("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? "") : null;
};
const walk = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

if (!fs.existsSync(dist)) {
  console.error(`빌드 결과가 없습니다: ${dist} — 먼저 npm run build -w portdock-site`);
  process.exit(1);
}
const files = walk(dist);
const htmlFiles = files.filter((f) => f.endsWith(".html"));
const rel = (f) => path.relative(dist, f).split(path.sep).join("/");
/** dist 파일 → 사이트 경로(/a/b/) */
const pagePath = (f) => "/" + rel(f).replace(/index\.html$/, "").replace(/\.html$/, "");

// robots.txt 의 Sitemap 줄에서 사이트 주소를 얻는다(SITE_URL 빌드 변수와 같아야 한다)
const robots = fs.existsSync(path.join(dist, "robots.txt")) ? fs.readFileSync(path.join(dist, "robots.txt"), "utf8") : "";
const sm = robots.match(/^Sitemap:\s*(\S+)/m);
if (!sm) err("robots.txt", "Sitemap 줄이 없습니다");
const SITE = sm ? new URL(sm[1]).origin : "";
if (robots && !/^User-agent:\s*\*/m.test(robots)) err("robots.txt", "User-agent: * 가 없습니다");

// ---- JSON-LD 필수 필드(Google 검색 센터·네이버 서치어드바이저 문서 기준, 리치 결과 자격이 아니라 «틀리지 않음» 확인)
const isAbs = (u) => typeof u === "string" && /^https?:\/\//.test(u);
const onSite = (u) => isAbs(u) && new URL(u).origin === SITE;
const REQUIRED = {
  SoftwareApplication: (o, e) => {
    if (!o.name) e("name");
    if (!o.applicationCategory) e("applicationCategory"); // 네이버 필수
    if (!o.operatingSystem) e("operatingSystem");
    const offers = [].concat(o.offers ?? []);
    if (!offers.length) e("offers");
    for (const of of offers) {
      if (of.price === undefined || Number.isNaN(Number(of.price))) e("offers.price(숫자)");
      if (!/^[A-Z]{3}$/.test(of.priceCurrency ?? "")) e("offers.priceCurrency(ISO 4217)");
    }
    if (o.aggregateRating || o.review) e("평점·리뷰는 실제 자료가 생기기 전에는 넣지 않는다");
    if (!onSite(o.url)) e("url(사이트 주소)");
  },
  TechArticle: (o, e) => {
    if (!o.headline) e("headline");
    else if (o.headline.length > 110) e("headline 110자 이하");
    if (!/^\d{4}-\d{2}-\d{2}/.test(o.datePublished ?? "")) e("datePublished(ISO 8601)");
    if (o.dateModified && !/^\d{4}-\d{2}-\d{2}/.test(o.dateModified)) e("dateModified(ISO 8601)");
    if (!o.author?.name) e("author.name");
    if (!isAbs(o.image)) e("image(절대 주소)");
    if (!onSite(o.url)) e("url(사이트 주소)");
    for (const c of [].concat(o.citation ?? [])) if (typeof c === "object" && (!c.name || !isAbs(c.url))) e("citation 의 name·url");
  },
  Dataset: (o, e) => {
    if (!o.name) e("name");
    if (!o.description || o.description.length < 50 || o.description.length > 5000) e("description 50~5000자");
    if (!o.license) e("license");
    if (!onSite(o.url)) e("url(사이트 주소)");
    for (const d of [].concat(o.distribution ?? [])) if (!isAbs(d.contentUrl) || !d.encodingFormat) e("distribution.contentUrl·encodingFormat");
    // 기계가 읽는 출처 — 근거 문서는 이름·주소가 있어야 한다
    for (const b of [].concat(o.isBasedOn ?? [], o.citation ?? [])) if (typeof b === "object" && (!b.name || !isAbs(b.url))) e("isBasedOn·citation 의 name·url");
    if (o.dateModified && !/^\d{4}-\d{2}-\d{2}/.test(o.dateModified)) e("dateModified(ISO 8601)");
  },
  BreadcrumbList: (o, e) => {
    const items = o.itemListElement ?? [];
    if (items.length < 2) e("itemListElement 2개 이상");
    items.forEach((it, i) => {
      if (it.position !== i + 1) e(`itemListElement[${i}].position = ${i + 1}`);
      if (!it.name) e(`itemListElement[${i}].name`);
      if (!onSite(it.item)) e(`itemListElement[${i}].item(사이트 주소)`);
    });
  },
  WebSite: (o, e) => {
    if (!o.name) e("name");
    if (!onSite(o.url)) e("url(사이트 주소)");
  },
  Organization: (o, e) => {
    if (!o.name) e("name");
    if (!onSite(o.url)) e("url(사이트 주소)");
    if (o.logo && !isAbs(o.logo)) e("logo(절대 주소)");
  },
  FAQPage: (o, e) => {
    const q = o.mainEntity ?? [];
    if (!q.length) e("mainEntity");
    q.forEach((x, i) => {
      if (x["@type"] !== "Question" || !x.name) e(`mainEntity[${i}] Question.name`);
      if (!x.acceptedAnswer?.text) e(`mainEntity[${i}].acceptedAnswer.text`);
    });
  },
};

// ---- 페이지마다
const titles = new Map();
const descs = new Map();
const indexable = [];
const ldCount = {};
const linkTargets = new Set();
/** 쪽 경로 → { hreflang: href } (짝 검사용) */
const altsOf = new Map();
const HREFLANGS = new Set([...LANGS.map((l) => LANG_META[l].hreflang), "x-default"]);
const dlLinks = new Map();
let biggest = { file: "", size: 0 };

for (const f of htmlFiles) {
  const file = rel(f);
  const html = fs.readFileSync(f, "utf8");
  if (html.length > biggest.size) biggest = { file, size: html.length };
  const htmlMax = isDevicePage(file) && html.length <= HTML_MAX_DEVICE && (html.match(/<tr data-filter-item/g) ?? []).length > 1000 ? HTML_MAX_DEVICE : HTML_MAX;
  if (html.length > htmlMax) err(file, `HTML ${Math.round(html.length / 1024)}KB — ${htmlMax / 1024}KB 이하로`);
  const head = html.slice(0, html.indexOf("</head>") + 1 || undefined);
  const noindex = /<meta name="robots" content="[^"]*noindex/.test(head);

  const lang = (html.match(/<html[^>]*\slang="([^"]+)"/) ?? [])[1];
  if (!lang) err(file, "<html lang> 없음");

  const t = [...head.matchAll(/<title>([\s\S]*?)<\/title>/g)].map((m) => decode(m[1]).trim());
  if (t.length !== 1 || !t[0]) err(file, `<title> ${t.length}개`);
  const d = [...head.matchAll(/<meta\s[^>]*name="description"[^>]*>/g)].map((m) => attr(m[0], "content") ?? "");
  if (d.length !== 1 || !d[0]) err(file, `meta description ${d.length}개`);

  if (!noindex) {
    indexable.push(pagePath(f));
    const title = t[0] ?? "";
    const desc = d[0] ?? "";
    if (width(title) > TITLE_MAX) err(file, `제목이 깁니다(${width(title)}칸 > ${TITLE_MAX}): ${title}`);
    if (width(desc) > DESC_MAX) err(file, `설명이 깁니다(${width(desc)}칸 > ${DESC_MAX}): ${desc}`);
    if (width(desc) < DESC_MIN) err(file, `설명이 짧습니다(${width(desc)}칸 < ${DESC_MIN}): ${desc}`);
    titles.set(title, [...(titles.get(title) ?? []), file]);
    descs.set(desc, [...(descs.get(desc) ?? []), file]);

    const canon = [...head.matchAll(/<link\s[^>]*rel="canonical"[^>]*>/g)].map((m) => attr(m[0], "href"));
    if (canon.length !== 1) err(file, `canonical ${canon.length}개`);
    else if (canon[0] !== SITE + pagePath(f)) err(file, `canonical ${canon[0]} ≠ ${SITE + pagePath(f)}`);
    const hl = [...head.matchAll(/<link\s[^>]*rel="alternate"[^>]*hreflang="([^"]+)"[^>]*>/g)].map((m) => [m[1], attr(m[0], "href")]);
    for (const want of ["ko", "en", "x-default"]) {
      const h = hl.find(([l]) => l === want);
      if (!h) err(file, `hreflang ${want} 없음`);
      else if (!h[1].startsWith(SITE + "/")) err(file, `hreflang ${want} 이 사이트 주소가 아님: ${h[1]}`);
      else linkTargets.add(new URL(h[1]).pathname + "|" + file);
    }
    for (const [l] of hl) if (!HREFLANGS.has(l)) err(file, `모르는 hreflang ${l}(site/src/i18n/langs.ts 에 없음)`);
    if (new Set(hl.map(([l]) => l)).size !== hl.length) err(file, "hreflang 이 겹칩니다");
    const mine = hl.find(([l]) => l === lang);
    if (lang && (!mine || mine[1] !== SITE + pagePath(f))) err(file, `hreflang 에 이 쪽 자신(${lang} → ${SITE + pagePath(f)})이 없음`);
    altsOf.set(pagePath(f), Object.fromEntries(hl));
    // x-default = 영어판(한국어·영어 어느 쪽도 아닌 방문자는 영어판으로)
    const xd = hl.find(([l]) => l === "x-default");
    const en = hl.find(([l]) => l === "en");
    if (xd && en && xd[1] !== en[1]) err(file, `hreflang x-default 가 영어판이 아님: ${xd[1]} ≠ ${en[1]}`);
    for (const p of ["og:title", "og:description", "og:url", "og:image"])
      if (!new RegExp(`property="${p}"`).test(head)) err(file, `${p} 없음`);
  }

  // 본문 제목: h1 하나, 단계 건너뛰지 않기(h2 → h4 금지)
  const heads = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
  if (heads.filter((h) => h === 1).length !== 1) err(file, `h1 ${heads.filter((h) => h === 1).length}개`);
  heads.reduce((prev, h) => {
    if (h > prev + 1) err(file, `제목 단계 건너뜀 h${prev} → h${h}`);
    return h;
  }, 0);

  for (const m of html.matchAll(/<img\s[^>]*>/g)) if (attr(m[0], "alt") === null) err(file, `img alt 없음: ${m[0].slice(0, 80)}`);

  // 구조화 데이터
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let data;
    try {
      data = JSON.parse(m[1]);
    } catch (e) {
      err(file, `JSON-LD 파싱 실패: ${e.message}`);
      continue;
    }
    for (const o of [].concat(data)) {
      if (o["@context"] !== "https://schema.org") err(file, `JSON-LD @context: ${o["@context"]}`);
      const type = o["@type"];
      ldCount[type] = (ldCount[type] ?? 0) + 1;
      const check = REQUIRED[type];
      if (!check) err(file, `JSON-LD @type ${type} — 검사 규칙 없음(tools/site-check.mjs 에 더할 것)`);
      else check(o, (what) => err(file, `${type}: ${what}`));
    }
  }

  // 릴리스 내려받기 링크 — 없는 파일 이름이면 404(v0.7.0 MCP 버튼이 앱 3종 이름을 만들었던 일)
  for (const m of html.matchAll(/\shref="https:\/\/github\.com\/portdock\/PortDock\/releases\/(?:latest\/download|download\/[^/"]+)\/([^"?#]+)"/g))
    dlLinks.set(m[1], [...(dlLinks.get(m[1]) ?? []), file]);

  // 내부 링크(같은 사이트로 가는 href·src)
  for (const m of html.matchAll(/\s(?:href|src)="(\/[^"#?]*)/g)) linkTargets.add(m[1] + "|" + file);
}

for (const [k, v] of titles) if (v.length > 1) err(v.join(", "), `제목이 같습니다: ${k}`);
for (const [k, v] of descs) if (v.length > 1) err(v.join(", "), `설명이 같습니다: ${k.slice(0, 60)}…`);

// 깨진 내부 링크
const exists = (p) => {
  const fp = path.join(dist, decodeURIComponent(p));
  if (p.endsWith("/")) return fs.existsSync(path.join(fp, "index.html"));
  return fs.existsSync(fp) && fs.statSync(fp).isFile();
};
const broken = new Map();
for (const lt of linkTargets) {
  const [p, from] = lt.split("|");
  if (!exists(p)) broken.set(p, [...(broken.get(p) ?? []), from]);
}
for (const [p, from] of broken) err(from.slice(0, 3).join(", ") + (from.length > 3 ? ` 외 ${from.length - 3}` : ""), `깨진 내부 링크 ${p}`);

// hreflang 짝: 이 쪽이 가리키는 다른 언어판도 똑같은 묶음을 적어야 한다(한쪽만 가리키면 검색엔진이 무시)
const sameAlts = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
for (const [p, alts] of altsOf) {
  for (const [l, href] of Object.entries(alts)) {
    if (l === "x-default" || !href.startsWith(SITE + "/")) continue;
    const q = new URL(href).pathname;
    const other = altsOf.get(q);
    if (!other) err(p, `hreflang ${l} → ${q} 가 색인 쪽이 아님(없거나 noindex)`);
    else if (!sameAlts(alts, other)) err(p, `hreflang 짝이 안 맞음: ${q} 의 묶음이 다름`);
  }
}
let extraCount = 0;

// sitemap: 색인할 페이지가 모두 들어 있고, 없는 페이지는 없어야 한다
const smFiles = files.filter((f) => /sitemap-\d+\.xml$/.test(f));
if (!smFiles.length) err("sitemap", "sitemap-0.xml 없음");
const inSitemap = new Set(
  smFiles.flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])),
);
for (const u of inSitemap) {
  if (!u.startsWith(SITE + "/")) err("sitemap", `사이트 주소가 아님: ${u}`);
  else if (!exists(new URL(u).pathname)) err("sitemap", `없는 페이지: ${u}`);
}
for (const p of indexable) if (!inSitemap.has(SITE + p)) err("sitemap", `빠진 페이지: ${p}`);

// 추가 언어: 그 언어의 번역 범위(scope.ts pathsOf — 1차 + MORE[언어]) = 빌드된 /<언어>/ 쪽 = sitemap 의 /<언어>/ 주소
// 정리로 noindex 처리한 쪽(site/src/data/hidden.ts)은 번역 범위에 있어도 색인·sitemap 에 없다
const want = new Set(extraPages().filter((p) => !isHiddenUrl(SITE + p)));
for (const l of EXTRA_LANGS) {
  const built = new Set(indexable.filter((p) => p.startsWith(`/${l}/`)));
  const listed = new Set([...inSitemap].map((u) => u.slice(SITE.length)).filter((p) => p.startsWith(`/${l}/`)));
  for (const p of want) if (p.startsWith(`/${l}/`)) {
    if (!built.has(p)) err(`${l}`, `번역 범위의 쪽이 빌드되지 않음: ${p}`);
    if (!listed.has(p)) err("sitemap", `번역 범위의 쪽이 sitemap 에 없음: ${p}`);
  }
  for (const p of built) if (!want.has(p)) err(`${l}`, `번역 범위(scope.ts) 밖의 쪽: ${p}`);
  for (const p of listed) if (!want.has(p)) err("sitemap", `번역 범위(scope.ts) 밖의 ${l} 주소: ${p}`);
  extraCount += built.size;
}
// 추가 언어 쪽의 링크 글: 그 언어로 번역된 쪽(/<언어>/…)으로 가는 링크에 «(英語)» 같은 영어 표시가 붙으면 안 된다.
// 표시는 i18n/names.ts pageName() 이 번역 여부로 붙인다 — 사전 글에 박아 두면 번역 범위가 늘 때 낡는다.
// 표시 글은 각 언어 사전(i18n/<언어>/ui.ts 의 inEnglish). 화면 스크립트가 그리는 링크(data-links JSON 의 href·name)도 본다.
let markChecked = 0;
for (const l of EXTRA_LANGS) {
  const src = fs.readFileSync(new URL(`../site/src/i18n/${l}/ui.ts`, import.meta.url), "utf8");
  const mark = src.match(/inEnglish:\s*"([^"]*)"/)?.[1]?.trim();
  if (!mark) {
    err(`site/src/i18n/${l}/ui.ts`, "inEnglish 를 찾지 못함");
    continue;
  }
  const own = (href) => href.startsWith(`/${l}/`) || href.startsWith(`${SITE}/${l}/`);
  for (const f of htmlFiles) {
    const file = rel(f);
    if (!file.startsWith(`${l}/`)) continue;
    const html = fs.readFileSync(f, "utf8");
    const found = [];
    for (const m of html.matchAll(/<a(\s[^>]*)?>([\s\S]*?)<\/a>/gi)) {
      const href = attr(`<a${m[1] ?? ""}>`, "href") ?? "";
      if (!own(href)) continue;
      markChecked++;
      const text = decode(m[2].replace(/<[^>]*>/g, ""));
      if (text.includes(mark)) found.push(`${href} «${text.trim()}»`);
    }
    for (const m of decode(html).matchAll(/"href":"([^"]*)","name":"([^"]*)"/g)) {
      if (!own(m[1])) continue;
      markChecked++;
      if (m[2].includes(mark)) found.push(`${m[1]} «${m[2]}»`);
    }
    for (const x of found) err(file, `번역된 쪽으로 가는 링크에 영어 표시 ${mark}: ${x} — 링크 글은 names.ts pageName() 으로`);
  }
}
// sitemap 의 xhtml:link(언어별 대응 쪽)도 실제로 있는 쪽만 가리켜야 한다
const LOCALE_OK = new Set(LANGS.map((l) => LANG_META[l].locale));
for (const f of smFiles)
  for (const m of fs.readFileSync(f, "utf8").matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)) {
    if (!LOCALE_OK.has(m[1])) err("sitemap", `모르는 hreflang ${m[1]}`);
    if (!m[2].startsWith(SITE + "/") || !exists(new URL(m[2]).pathname)) err("sitemap", `xhtml:link 가 없는 쪽을 가리킴: ${m[2]}`);
  }

// 데이터 묶음: /data/version.json 이 적은 파일이 실제로 있고 sitemap 에도 있어야 한다(쪽이 아니라 저절로 들어가지 않음 — astro.config.mjs customPages)
const verFile = path.join(dist, "data", "version.json");
if (fs.existsSync(verFile)) {
  const ver = JSON.parse(fs.readFileSync(verFile, "utf8"));
  for (const f of ver.files ?? []) {
    if (!f.url) continue; // 주소 틀(urlTemplate)은 건너뜀
    const p = new URL(f.url).pathname;
    if (!exists(p)) err("data/version.json", `없는 파일: ${p}`);
    if (!inSitemap.has(SITE + p)) err("sitemap", `데이터 파일 빠짐: ${p}`);
  }
  if (!inSitemap.has(SITE + "/data/version.json")) err("sitemap", "데이터 파일 빠짐: /data/version.json");
}

// 릴리스 내려받기 링크 대조 — release.yml 이 만드는 이름, --assets 가 있으면 실제 릴리스 자산 이름에도 있어야 한다
const fromYml = new Set(releaseAssetNames());
const real = assetsFile ? new Set(fs.readFileSync(assetsFile, "utf8").split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) : null;
for (const [name, from] of dlLinks) {
  const where = from.slice(0, 3).join(", ") + (from.length > 3 ? ` 외 ${from.length - 3}` : "");
  if (!fromYml.has(name)) err(where, `릴리스에 없는 내려받기 파일 ${name}(release.yml 기준)`);
  if (real && !real.has(name)) err(where, `실제 릴리스 자산에 없는 파일 ${name}(${assetsFile})`);
}

// ---- 결과
const kb = Math.round(biggest.size / 1024);
console.log(`사이트 검사: ${htmlFiles.length}쪽(색인 ${indexable.length}) · SITE ${SITE} · 가장 큰 HTML ${biggest.file} ${kb}KB`);
console.log(`릴리스 내려받기 링크: 파일 ${dlLinks.size}종${real ? ` · 실제 자산 ${real.size}개와 대조` : ""}`);
console.log(`구조화 데이터: ${Object.entries(ldCount).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
console.log(`언어: ${LANGS.join(" · ")} — 추가 언어 쪽 ${extraCount}(번역 범위 ${want.size}) · hreflang 짝 ${altsOf.size}쪽 검사 · 자기 언어 링크 글 ${markChecked}개(영어 표시 없음)`);
for (const w of warns) console.warn(`주의 ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`✗ ${e}`);
  console.error(`실패 ${errors.length}건`);
  process.exit(1);
}
console.log("✓ 문제 없음");
