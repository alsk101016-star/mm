/**
 * 발표자료 번들러: deck.config.json, vendor/qrcode.js, slides/NN-*.html 을 읽어
 * 단일 실행 가능한 index.html 을 생성합니다.
 *
 * 사용법: node build.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const CONFIG_PATH = path.join(ROOT, 'deck.config.json');
const SLIDES_DIR = path.join(ROOT, 'slides');
const QR_VENDOR_PATH = path.join(ROOT, 'vendor', 'qrcode.js');
const OUTPUT_PATH = path.join(ROOT, 'index.html');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error('deck.config.json 파일을 찾을 수 없습니다: ' + CONFIG_PATH);
  }
  const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  return {
    title: String(parsed.title || '발표자료'),
    subtitle: String(parsed.subtitle || ''),
    presenter: String(parsed.presenter || ''),
    date: String(parsed.date || '')
  };
}

function applyTemplate(html, config) {
  return html
    .replace(/\{\{\s*title\s*\}\}/g, escapeHtml(config.title))
    .replace(/\{\{\s*subtitle\s*\}\}/g, escapeHtml(config.subtitle))
    .replace(/\{\{\s*presenter\s*\}\}/g, escapeHtml(config.presenter))
    .replace(/\{\{\s*date\s*\}\}/g, escapeHtml(config.date));
}

function titleFromFilename(filename) {
  return filename
    .replace(/\.html$/i, '')
    .replace(/^\d{2}[-_\s]*/, '')
    .replace(/[-_]+/g, ' ')
    .trim() || filename;
}

function parseSlide(filename, config) {
  const fullPath = path.join(SLIDES_DIR, filename);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const numberMatch = filename.match(/^(\d{2})/);
  const number = numberMatch ? numberMatch[1] : '00';

  // Extract <style> blocks
  const styles = [];
  const styleRegex = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let styleMatch;
  while ((styleMatch = styleRegex.exec(raw)) !== null) {
    styles.push(styleMatch[1].trim());
  }

  // Extract slide title: data-title > <title> > filename
  let slideTitle = '';
  const dataTitleMatch = raw.match(/data-title\s*=\s*"([^"]+)"/i);
  const headTitleMatch = raw.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (dataTitleMatch) {
    slideTitle = dataTitleMatch[1].trim();
  } else if (headTitleMatch) {
    slideTitle = headTitleMatch[1].trim();
  } else {
    slideTitle = titleFromFilename(filename);
  }

  // Extract inner <section class="slide ..."> or <body> content
  let markup = '';
  const bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyContent = bodyMatch ? bodyMatch[1].trim() : raw.trim();

  if (/<section\b[^>]*class\s*=\s*"[^"]*\bslide\b/i.test(bodyContent)) {
    markup = bodyContent;
  } else {
    markup = `<section class="slide" data-title="${escapeHtml(slideTitle)}">\n${bodyContent}\n</section>`;
  }

  return {
    filename,
    number,
    order: parseInt(number, 10),
    title: applyTemplate(slideTitle, config),
    styles: styles.join('\n'),
    markup: applyTemplate(markup, config)
  };
}

function loadSlides(config) {
  if (!fs.existsSync(SLIDES_DIR)) {
    throw new Error('slides 폴더를 찾을 수 없습니다: ' + SLIDES_DIR);
  }
  const files = fs
    .readdirSync(SLIDES_DIR)
    .filter((name) => /^\d{2}.*\.html$/i.test(name))
    .sort((a, b) => {
      const na = parseInt(a.slice(0, 2), 10);
      const nb = parseInt(b.slice(0, 2), 10);
      if (na !== nb) return na - nb;
      return a.localeCompare(b, 'ko');
    });

  if (files.length === 0) {
    throw new Error('slides 폴더에 두 자리 번호로 시작하는 HTML 파일이 없습니다.');
  }

  return files.map((file) => parseSlide(file, config));
}

function buildHtml(config, slides, qrScript) {
  const safeQrScript = qrScript.replace(/<\/script>/gi, '<\\/script>');
  const combinedStyles = slides
    .map((s) => `/* --- ${s.filename} --- */\n${s.styles}`)
    .join('\n\n');

  const slideSections = slides
    .map((s, idx) => {
      const activeAttr = idx === 0 ? ' is-active' : '';
      return `      <div class="slide-slot${activeAttr}" data-index="${idx}" data-number="${escapeHtml(s.number)}" data-title="${escapeHtml(s.title)}" aria-hidden="${idx === 0 ? 'false' : 'true'}">\n${s.markup}\n      </div>`;
    })
    .join('\n\n');

  const tocItems = slides
    .map(
      (s, idx) => `          <li>
            <button type="button" class="toc-item${idx === 0 ? ' is-current' : ''}" data-goto="${idx}">
              <span class="toc-num">${escapeHtml(s.number)}</span>
              <span class="toc-title">${escapeHtml(s.title)}</span>
              <span class="toc-arrow" aria-hidden="true">→</span>
            </button>
          </li>`
    )
    .join('\n');

  const pageTitle = config.subtitle
    ? `${config.title} — ${config.subtitle}`
    : config.title;

  const metaLine = [config.presenter, config.date].filter(Boolean).join(' · ');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  <style>
    :root {
      --bg-stage: #141E1C;
      --bg-dock: rgba(20, 30, 28, 0.88);
      --border-dock: rgba(250, 247, 242, 0.14);
      --ink-light: #FAF7F2;
      --ink-muted: rgba(250, 247, 242, 0.68);
      --accent: #D4943A;
      --accent-terra: #C95F3B;
      --forest: #1B3A34;
      --paper: #FAF7F2;
      --dock-height: 62px;
      --slide-w: 1280;
      --slide-h: 720;
      --ui-font: 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background:
        radial-gradient(circle at 50% 42%, #1E2E2B 0%, #141E1C 68%, #0E1614 100%);
      color: var(--ink-light);
      font-family: var(--ui-font);
      -webkit-font-smoothing: antialiased;
    }

    /* Top reading progress bar */
    .progress-track {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      background: rgba(250, 247, 242, 0.08);
      z-index: 40;
    }

    .progress-fill {
      height: 100%;
      width: 20%;
      background: linear-gradient(90deg, #C95F3B 0%, #D4943A 100%);
      transition: width 320ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    /* Presentation stage */
    .stage {
      position: fixed;
      inset: 0 0 var(--dock-height) 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px 28px;
      touch-action: pan-y;
    }

    .viewport {
      position: relative;
      width: 1280px;
      height: 720px;
      transform-origin: center center;
      border-radius: 14px;
      overflow: hidden;
      box-shadow:
        0 30px 70px rgba(0, 0, 0, 0.45),
        0 0 0 1px rgba(250, 247, 242, 0.08);
      background: var(--paper);
    }

    .slide-slot {
      position: absolute;
      inset: 0;
      width: 1280px;
      height: 720px;
      opacity: 0;
      visibility: hidden;
      transform: translateX(26px);
      transition:
        opacity 320ms cubic-bezier(0.22, 1, 0.36, 1),
        transform 360ms cubic-bezier(0.22, 1, 0.36, 1),
        visibility 320ms;
      pointer-events: none;
    }

    .slide-slot.from-left {
      transform: translateX(-26px);
    }

    .slide-slot.is-active {
      opacity: 1;
      visibility: visible;
      transform: translateX(0);
      pointer-events: auto;
      z-index: 2;
    }

    /* Side arrow buttons for desktop comfort */
    .edge-nav {
      position: fixed;
      top: calc(50% - (var(--dock-height) / 2));
      transform: translateY(-50%);
      z-index: 25;
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 1px solid rgba(250, 247, 242, 0.16);
      background: rgba(20, 30, 28, 0.56);
      color: var(--ink-light);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      backdrop-filter: blur(8px);
      transition: background 180ms ease, transform 180ms ease, opacity 180ms ease;
    }

    .edge-nav:hover:not(:disabled) {
      background: rgba(46, 111, 94, 0.85);
      transform: translateY(-50%) scale(1.06);
    }

    .edge-nav:disabled {
      opacity: 0.22;
      cursor: not-allowed;
    }

    .edge-nav.prev { left: 16px; }
    .edge-nav.next { right: 16px; }

    /* Bottom control dock */
    .dock {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      height: var(--dock-height);
      background: var(--bg-dock);
      border-top: 1px solid var(--border-dock);
      backdrop-filter: blur(12px);
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      padding: 0 22px;
      gap: 16px;
      z-index: 35;
    }

    .dock-left {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }

    .deck-badge {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--accent);
      flex-shrink: 0;
    }

    .deck-info {
      min-width: 0;
      display: flex;
      flex-direction: column;
      line-height: 1.25;
    }

    .deck-title {
      font-size: 13.5px;
      font-weight: 700;
      color: var(--ink-light);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .deck-meta {
      font-size: 11.5px;
      color: var(--ink-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .dock-center {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .nav-btn {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      border: 1px solid rgba(250, 247, 242, 0.16);
      background: rgba(250, 247, 242, 0.06);
      color: var(--ink-light);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 160ms ease, border-color 160ms ease;
    }

    .nav-btn:hover:not(:disabled) {
      background: rgba(250, 247, 242, 0.16);
      border-color: rgba(250, 247, 242, 0.3);
    }

    .nav-btn:disabled {
      opacity: 0.3;
      cursor: not-allowed;
    }

    .counter {
      min-width: 68px;
      text-align: center;
      font-size: 14px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--ink-light);
      letter-spacing: 0.04em;
    }

    .counter .total {
      color: var(--ink-muted);
      font-weight: 400;
    }

    .dock-right {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }

    .tool-btn {
      height: 36px;
      padding: 0 13px;
      border-radius: 10px;
      border: 1px solid rgba(250, 247, 242, 0.18);
      background: rgba(250, 247, 242, 0.07);
      color: var(--ink-light);
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      transition: background 160ms ease, border-color 160ms ease, color 160ms ease;
      white-space: nowrap;
    }

    .tool-btn:hover {
      background: rgba(250, 247, 242, 0.16);
      border-color: rgba(250, 247, 242, 0.32);
    }

    .tool-btn[aria-expanded="true"],
    .tool-btn[aria-pressed="true"] {
      background: #2E6F5E;
      border-color: #4D9884;
      color: #FFFFFF;
    }

    .tool-btn:focus-visible,
    .nav-btn:focus-visible,
    .edge-nav:focus-visible,
    .toc-item:focus-visible,
    .modal-close:focus-visible,
    .copy-btn:focus-visible {
      outline: 2px solid #F4D8A8;
      outline-offset: 2px;
    }

    /* Modals */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(10, 18, 16, 0.68);
      backdrop-filter: blur(6px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      z-index: 60;
      opacity: 0;
      visibility: hidden;
      transition: opacity 200ms ease, visibility 200ms ease;
    }

    .modal-backdrop.is-open {
      opacity: 1;
      visibility: visible;
    }

    .modal-card {
      width: 100%;
      max-width: 460px;
      background: #FAF7F2;
      color: #1B3A34;
      border-radius: 22px;
      box-shadow: 0 28px 60px rgba(0, 0, 0, 0.42);
      overflow: hidden;
      transform: translateY(10px) scale(0.98);
      transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .modal-backdrop.is-open .modal-card {
      transform: translateY(0) scale(1);
    }

    .modal-head {
      padding: 22px 24px 16px;
      background: #1B3A34;
      color: #FAF7F2;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
    }

    .modal-head h2 {
      margin: 0 0 4px;
      font-size: 20px;
      font-weight: 700;
    }

    .modal-head p {
      margin: 0;
      font-size: 13px;
      color: rgba(250, 247, 242, 0.78);
      line-height: 1.45;
    }

    .modal-close {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid rgba(250, 247, 242, 0.24);
      background: rgba(250, 247, 242, 0.08);
      color: #FAF7F2;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .modal-close:hover {
      background: rgba(250, 247, 242, 0.2);
    }

    .modal-body {
      padding: 18px 20px 22px;
    }

    /* TOC list */
    .toc-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 56vh;
      overflow-y: auto;
    }

    .toc-item {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 13px 15px;
      border-radius: 13px;
      border: 1px solid #E6DDD0;
      background: #FFFFFF;
      color: #16302B;
      font-family: inherit;
      font-size: 15.5px;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      transition: background 150ms ease, border-color 150ms ease, transform 150ms ease;
    }

    .toc-item:hover {
      background: #F2ECE2;
      border-color: #CFC3B0;
      transform: translateX(2px);
    }

    .toc-item.is-current {
      background: #EAF3EF;
      border-color: #2E6F5E;
      color: #16302B;
    }

    .toc-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 30px;
      border-radius: 8px;
      background: #1B3A34;
      color: #FAF7F2;
      font-size: 13px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }

    .toc-item.is-current .toc-num {
      background: #C95F3B;
    }

    .toc-title {
      flex: 1;
      min-width: 0;
    }

    .toc-arrow {
      color: #8C9994;
      font-size: 15px;
    }

    .toc-footer {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid #E6DDD0;
      font-size: 12.5px;
      color: #5C6964;
      display: flex;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    /* QR modal */
    .qr-panel {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      text-align: center;
    }

    .qr-frame {
      padding: 14px;
      background: #FFFFFF;
      border: 1px solid #E6DDD0;
      border-radius: 16px;
      box-shadow: 0 8px 20px rgba(27, 58, 52, 0.08);
      line-height: 0;
    }

    .qr-frame svg {
      display: block;
      width: 224px;
      height: 224px;
    }

    .qr-url-row {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 8px;
      background: #FFFFFF;
      border: 1px solid #DDD3C4;
      border-radius: 11px;
      padding: 8px 10px 8px 12px;
    }

    .qr-url-text {
      flex: 1;
      min-width: 0;
      font-size: 12.5px;
      color: #3A4B46;
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    .copy-btn {
      flex-shrink: 0;
      padding: 6px 12px;
      border-radius: 8px;
      border: none;
      background: #1B3A34;
      color: #FAF7F2;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }

    .copy-btn:hover {
      background: #2E6F5E;
    }

    .qr-note {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.5;
      color: #6B5C45;
      background: #FDF4E3;
      border: 1px solid #EED9AF;
      border-radius: 10px;
      padding: 9px 12px;
      width: 100%;
      text-align: left;
    }

    .qr-note[hidden] {
      display: none;
    }

    .toast {
      position: fixed;
      bottom: calc(var(--dock-height) + 16px);
      left: 50%;
      transform: translateX(-50%) translateY(8px);
      background: rgba(22, 48, 43, 0.94);
      color: #FAF7F2;
      border: 1px solid rgba(250, 247, 242, 0.16);
      border-radius: 999px;
      padding: 9px 18px;
      font-size: 13px;
      font-weight: 600;
      opacity: 0;
      pointer-events: none;
      transition: opacity 180ms ease, transform 180ms ease;
      z-index: 80;
    }

    .toast.is-visible {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }

    /* Slide-specific styles bundled from slides/*.html */
${combinedStyles}

    @media (max-width: 720px) {
      .dock {
        padding: 0 12px;
        grid-template-columns: auto 1fr;
      }
      .dock-left {
        display: none;
      }
      .edge-nav {
        display: none;
      }
      .tool-btn {
        padding: 0 10px;
        font-size: 12.5px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .slide-slot,
      .progress-fill,
      .modal-backdrop,
      .modal-card {
        transition: none !important;
      }
    }

    /* Print / PDF export: one 16:9 slide per page */
    @media print {
      @page {
        size: 1280px 720px;
        margin: 0;
      }
      html, body {
        width: auto;
        height: auto;
        overflow: visible;
        background: #FFFFFF;
      }
      .progress-track,
      .edge-nav,
      .dock,
      .modal-backdrop,
      .toast {
        display: none !important;
      }
      .stage {
        position: static;
        padding: 0;
        display: block;
      }
      .viewport {
        width: auto;
        height: auto;
        transform: none !important;
        border-radius: 0;
        box-shadow: none;
        overflow: visible;
      }
      .slide-slot {
        position: relative;
        opacity: 1 !important;
        visibility: visible !important;
        transform: none !important;
        pointer-events: auto;
        page-break-after: always;
        break-after: page;
      }
    }
  </style>
</head>
<body>
  <div class="progress-track" aria-hidden="true">
    <div class="progress-fill" id="progressFill"></div>
  </div>

  <button type="button" class="edge-nav prev" id="edgePrev" aria-label="이전 슬라이드">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="15 18 9 12 15 6"/>
    </svg>
  </button>

  <main class="stage" id="stage" aria-live="polite">
    <div class="viewport" id="viewport">
${slideSections}
    </div>
  </main>

  <button type="button" class="edge-nav next" id="edgeNext" aria-label="다음 슬라이드">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="9 18 15 12 9 6"/>
    </svg>
  </button>

  <footer class="dock" role="toolbar" aria-label="발표 제어 도구">
    <div class="dock-left">
      <span class="deck-badge" aria-hidden="true"></span>
      <div class="deck-info">
        <span class="deck-title">${escapeHtml(config.title)}</span>
        <span class="deck-meta">${escapeHtml(metaLine)}</span>
      </div>
    </div>

    <div class="dock-center">
      <button type="button" class="nav-btn" id="prevBtn" aria-label="이전 슬라이드 (←)">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="15 18 9 12 15 6"/>
        </svg>
      </button>
      <div class="counter" aria-label="현재 슬라이드">
        <span id="currentNum">1</span><span class="total"> / ${slides.length}</span>
      </div>
      <button type="button" class="nav-btn" id="nextBtn" aria-label="다음 슬라이드 (→)">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      </button>
    </div>

    <div class="dock-right">
      <button type="button" class="tool-btn" id="tocBtn" aria-expanded="false" aria-controls="tocModal">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <line x1="4" y1="6" x2="20" y2="6"/>
          <line x1="4" y1="12" x2="20" y2="12"/>
          <line x1="4" y1="18" x2="14" y2="18"/>
        </svg>
        <span>목차</span>
      </button>
      <button type="button" class="tool-btn" id="qrBtn" aria-expanded="false" aria-controls="qrModal">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1"/>
          <rect x="14" y="3" width="7" height="7" rx="1"/>
          <rect x="3" y="14" width="7" height="7" rx="1"/>
          <path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4h-4"/>
        </svg>
        <span>QR</span>
      </button>
      <button type="button" class="tool-btn" id="fsBtn" aria-pressed="false">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="15 3 21 3 21 9"/>
          <polyline points="9 21 3 21 3 15"/>
          <line x1="21" y1="3" x2="14" y2="10"/>
          <line x1="3" y1="21" x2="10" y2="14"/>
        </svg>
        <span id="fsLabel">전체화면</span>
      </button>
    </div>
  </footer>

  <!-- 목차 모달 -->
  <div class="modal-backdrop" id="tocModal" role="dialog" aria-modal="true" aria-labelledby="tocTitle">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <h2 id="tocTitle">${escapeHtml(config.title)}</h2>
          <p>${escapeHtml(config.subtitle)}</p>
        </div>
        <button type="button" class="modal-close" data-close-modal="tocModal" aria-label="목차 닫기">×</button>
      </div>
      <div class="modal-body">
        <ul class="toc-list">
${tocItems}
        </ul>
        <div class="toc-footer">
          <span>발표: ${escapeHtml(config.presenter)}</span>
          <span>${escapeHtml(config.date)}</span>
        </div>
      </div>
    </div>
  </div>

  <!-- QR 모달 -->
  <div class="modal-backdrop" id="qrModal" role="dialog" aria-modal="true" aria-labelledby="qrTitle">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <h2 id="qrTitle">발표자료 QR 코드</h2>
          <p>스마트폰 카메라로 스캔하면 현재 페이지가 열립니다.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal="qrModal" aria-label="QR 창 닫기">×</button>
      </div>
      <div class="modal-body">
        <div class="qr-panel">
          <div class="qr-frame" id="qrContainer"></div>
          <div class="qr-url-row">
            <span class="qr-url-text" id="qrUrlText"></span>
            <button type="button" class="copy-btn" id="copyUrlBtn">복사</button>
          </div>
          <p class="qr-note" id="qrLocalNote" hidden>
            현재 로컬 파일 주소(<code>file://</code>)로 열려 있어 스마트폰에서 직접 접속할 수 없습니다. GitHub Pages 등 웹 주소(<code>https://</code>)에 올려 열면 이 QR로 바로 공유할 수 있습니다.
          </p>
        </div>
      </div>
    </div>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

  <!-- Offline QR Generator (bundled from vendor/qrcode.js) -->
  <script>
${safeQrScript}
  </script>

  <script>
    (function () {
      'use strict';

      var DECK_CONFIG = ${JSON.stringify(config)};
      var SLIDE_W = 1280;
      var SLIDE_H = 720;

      var stage = document.getElementById('stage');
      var viewport = document.getElementById('viewport');
      var slots = Array.prototype.slice.call(document.querySelectorAll('.slide-slot'));
      var tocButtons = Array.prototype.slice.call(document.querySelectorAll('.toc-item'));
      var total = slots.length;

      var currentNumEl = document.getElementById('currentNum');
      var progressFill = document.getElementById('progressFill');
      var prevBtn = document.getElementById('prevBtn');
      var nextBtn = document.getElementById('nextBtn');
      var edgePrev = document.getElementById('edgePrev');
      var edgeNext = document.getElementById('edgeNext');

      var tocBtn = document.getElementById('tocBtn');
      var qrBtn = document.getElementById('qrBtn');
      var fsBtn = document.getElementById('fsBtn');
      var fsLabel = document.getElementById('fsLabel');

      var tocModal = document.getElementById('tocModal');
      var qrModal = document.getElementById('qrModal');
      var qrContainer = document.getElementById('qrContainer');
      var qrUrlText = document.getElementById('qrUrlText');
      var qrLocalNote = document.getElementById('qrLocalNote');
      var copyUrlBtn = document.getElementById('copyUrlBtn');
      var toast = document.getElementById('toast');

      var currentIndex = 0;
      var toastTimer = null;

      function showToast(message) {
        toast.textContent = message;
        toast.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
          toast.classList.remove('is-visible');
        }, 2000);
      }

      function fitStage() {
        var rect = stage.getBoundingClientRect();
        var padX = window.innerWidth <= 720 ? 12 : 76;
        var padY = window.innerWidth <= 720 ? 16 : 36;
        var availW = Math.max(240, rect.width - padX);
        var availH = Math.max(160, rect.height - padY);
        var scale = Math.min(availW / SLIDE_W, availH / SLIDE_H);
        viewport.style.transform = 'scale(' + scale.toFixed(4) + ')';
      }

      function parseInitialIndex() {
        var hash = window.location.hash.replace('#', '').trim();
        var num = parseInt(hash, 10);
        if (!isNaN(num) && num >= 1 && num <= total) {
          return num - 1;
        }
        return 0;
      }

      function updateUrlHash(index) {
        var nextHash = '#' + (index + 1);
        if (window.location.hash !== nextHash) {
          try {
            window.history.replaceState(null, '', nextHash);
          } catch (e) {
            window.location.hash = nextHash;
          }
        }
      }

      function goTo(index, options) {
        var target = Math.max(0, Math.min(total - 1, index));
        var opts = options || {};
        var dir = target < currentIndex ? 'left' : 'right';

        slots.forEach(function (slot, i) {
          if (i === target) {
            slot.classList.remove('from-left');
            slot.classList.add('is-active');
            slot.setAttribute('aria-hidden', 'false');
          } else {
            slot.classList.remove('is-active');
            slot.classList.toggle('from-left', dir === 'right' ? i < target : i < target);
            slot.setAttribute('aria-hidden', 'true');
          }
        });

        tocButtons.forEach(function (btn, i) {
          btn.classList.toggle('is-current', i === target);
        });

        currentIndex = target;
        currentNumEl.textContent = String(currentIndex + 1);
        progressFill.style.width = (((currentIndex + 1) / total) * 100).toFixed(2) + '%';

        var isFirst = currentIndex === 0;
        var isLast = currentIndex === total - 1;
        prevBtn.disabled = isFirst;
        edgePrev.disabled = isFirst;
        nextBtn.disabled = isLast;
        edgeNext.disabled = isLast;

        if (!opts.skipHash) {
          updateUrlHash(currentIndex);
        }

        // Refresh QR if open so encoded URL stays accurate
        if (qrModal.classList.contains('is-open')) {
          renderQR();
        }
      }

      function openModal(modal) {
        closeAllModals();
        modal.classList.add('is-open');
        if (modal === tocModal) {
          tocBtn.setAttribute('aria-expanded', 'true');
          var activeToc = tocModal.querySelector('.toc-item.is-current');
          if (activeToc) activeToc.focus();
        } else if (modal === qrModal) {
          qrBtn.setAttribute('aria-expanded', 'true');
          renderQR();
        }
      }

      function closeAllModals() {
        tocModal.classList.remove('is-open');
        qrModal.classList.remove('is-open');
        tocBtn.setAttribute('aria-expanded', 'false');
        qrBtn.setAttribute('aria-expanded', 'false');
      }

      function isAnyModalOpen() {
        return tocModal.classList.contains('is-open') || qrModal.classList.contains('is-open');
      }

      function renderQR() {
        var currentUrl = window.location.href;
        qrUrlText.textContent = currentUrl;
        qrLocalNote.hidden = !/^file:/i.test(currentUrl);
        try {
          window.QRCode.render(qrContainer, currentUrl, {
            size: 224,
            margin: 4,
            dark: '#16302B',
            light: '#FFFFFF'
          });
        } catch (err) {
          qrContainer.textContent = 'QR 생성 오류: ' + err.message;
        }
      }

      function toggleFullscreen() {
        if (!document.fullscreenElement) {
          var el = document.documentElement;
          if (el.requestFullscreen) {
            el.requestFullscreen().catch(function () {
              showToast('이 환경에서는 전체화면을 열 수 없습니다.');
            });
          } else {
            showToast('브라우저가 전체화면을 지원하지 않습니다.');
          }
        } else if (document.exitFullscreen) {
          document.exitFullscreen().catch(function () {});
        }
      }

      function syncFullscreenUI() {
        var active = Boolean(document.fullscreenElement);
        fsBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        fsLabel.textContent = active ? '전체화면 종료' : '전체화면';
        fitStage();
      }

      // Wire controls
      prevBtn.addEventListener('click', function () { goTo(currentIndex - 1); });
      edgePrev.addEventListener('click', function () { goTo(currentIndex - 1); });
      nextBtn.addEventListener('click', function () { goTo(currentIndex + 1); });
      edgeNext.addEventListener('click', function () { goTo(currentIndex + 1); });

      tocBtn.addEventListener('click', function () {
        if (tocModal.classList.contains('is-open')) closeAllModals();
        else openModal(tocModal);
      });

      qrBtn.addEventListener('click', function () {
        if (qrModal.classList.contains('is-open')) closeAllModals();
        else openModal(qrModal);
      });

      fsBtn.addEventListener('click', toggleFullscreen);

      tocButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var target = parseInt(btn.getAttribute('data-goto'), 10);
          closeAllModals();
          goTo(target);
        });
      });

      document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
        btn.addEventListener('click', closeAllModals);
      });

      [tocModal, qrModal].forEach(function (modal) {
        modal.addEventListener('click', function (e) {
          if (e.target === modal) closeAllModals();
        });
      });

      copyUrlBtn.addEventListener('click', function () {
        var url = window.location.href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            showToast('현재 주소를 복사했습니다.');
          }).catch(function () {
            showToast('복사에 실패했습니다. 주소를 직접 선택해 주세요.');
          });
        } else {
          showToast('복사를 지원하지 않는 브라우저입니다.');
        }
      });

      // Keyboard navigation
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          if (isAnyModalOpen()) {
            e.preventDefault();
            closeAllModals();
          }
          return;
        }

        if (isAnyModalOpen()) return;

        var tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          goTo(currentIndex + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          goTo(currentIndex - 1);
        } else if (e.key === ' ') {
          e.preventDefault();
          goTo(e.shiftKey ? currentIndex - 1 : currentIndex + 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          goTo(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          goTo(total - 1);
        } else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          toggleFullscreen();
        } else if (e.key === 't' || e.key === 'T' || e.key === 'm' || e.key === 'M') {
          e.preventDefault();
          openModal(tocModal);
        } else if (e.key === 'q' || e.key === 'Q') {
          e.preventDefault();
          openModal(qrModal);
        }
      });

      // Touch swipe navigation
      var touchStartX = 0;
      var touchStartY = 0;
      stage.addEventListener('touchstart', function (e) {
        if (e.touches.length !== 1) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }, { passive: true });

      stage.addEventListener('touchend', function (e) {
        if (isAnyModalOpen() || e.changedTouches.length !== 1) return;
        var dx = e.changedTouches[0].clientX - touchStartX;
        var dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          goTo(dx < 0 ? currentIndex + 1 : currentIndex - 1);
        }
      }, { passive: true });

      window.addEventListener('hashchange', function () {
        goTo(parseInitialIndex(), { skipHash: true });
      });
      window.addEventListener('resize', fitStage);
      document.addEventListener('fullscreenchange', syncFullscreenUI);

      // Initialize
      document.title = DECK_CONFIG.subtitle
        ? DECK_CONFIG.title + ' — ' + DECK_CONFIG.subtitle
        : DECK_CONFIG.title;
      goTo(parseInitialIndex(), { skipHash: false });
      fitStage();
    })();
  </script>
</body>
</html>
`;
}

function main() {
  const config = loadConfig();
  const slides = loadSlides(config);

  if (!fs.existsSync(QR_VENDOR_PATH)) {
    throw new Error('vendor/qrcode.js 파일을 찾을 수 없습니다: ' + QR_VENDOR_PATH);
  }
  const qrScript = fs.readFileSync(QR_VENDOR_PATH, 'utf8');
  const html = buildHtml(config, slides, qrScript);

  fs.writeFileSync(OUTPUT_PATH, html, 'utf8');

  const sizeKB = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log('빌드 완료: index.html (' + sizeKB + ' KB)');
  console.log('제목: ' + config.title);
  console.log('부제: ' + config.subtitle);
  console.log('발표자: ' + config.presenter);
  console.log('날짜: ' + config.date);
  console.log('포함된 슬라이드 (' + slides.length + '장):');
  slides.forEach((s) => {
    console.log('  - [' + s.number + '] ' + s.title + ' (' + s.filename + ')');
  });
}

main();
