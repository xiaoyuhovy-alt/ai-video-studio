import fs from 'node:fs';
import path from 'node:path';
import type { OpenFilmCompileResult } from '../openfilmCompiler.js';
import type {
  BoundingBoxPx,
  PackagingComposeResult,
  PackagingOverlayTrace,
  VisualPackagingPlan,
} from './types.js';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeHtmlAttr(val: string): string {
  return escapeHtml(val).replace(/'/g, '&#39;');
}

/**
 * Generates a pure deterministic OpenFilm overlay HTML page (window.film.frame(t)).
 * Transparent background, readable frosted pill, smooth opacity/translateY driven purely by t.
 */
function buildTextOverlayHtml(params: {
  kind: 'hook_reinforcement' | 'subtitle' | 'dynamic_text' | 'cta_carrier';
  lines: string[];
  fontSizePx: number;
  durationSec: number;
  stageWidth: number;
  stageHeight: number;
  boxPx: BoundingBoxPx;
}): string {
  const { kind, lines, fontSizePx, durationSec, stageWidth, stageHeight, boxPx } = params;
  const isHook = kind === 'hook_reinforcement';
  const isCta = kind === 'cta_carrier';

  const lineHeight = 1.38;
  const padY = isHook ? 18 : 14;
  const padX = isHook ? 28 : 24;
  const bgColor = isHook
    ? 'rgba(12, 16, 24, 0.62)'
    : isCta
      ? 'rgba(20, 32, 48, 0.78)'
      : 'rgba(10, 14, 20, 0.56)';
  const borderColor = isHook
    ? 'rgba(255, 255, 255, 0.24)'
    : isCta
      ? 'rgba(255, 255, 255, 0.32)'
      : 'rgba(255, 255, 255, 0.16)';
  const fontWeight = isHook ? 700 : 600;
  const linesHtml = lines.map((l) => `<div class="line">${escapeHtml(l)}</div>`).join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${stageWidth}px;
      height: ${stageHeight}px;
      overflow: hidden;
      background: transparent;
      font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Heiti SC", sans-serif;
    }
    #anchor {
      position: absolute;
      left: ${boxPx.left}px;
      top: ${boxPx.top}px;
      width: ${boxPx.width}px;
      min-height: ${boxPx.height}px;
      display: flex;
      align-items: center;
      justify-content: center;
      will-change: opacity, transform;
    }
    .pill {
      max-width: 100%;
      padding: ${padY}px ${padX}px;
      border-radius: ${isHook ? 18 : 14}px;
      background: ${bgColor};
      border: 1.5px solid ${borderColor};
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
      text-align: center;
    }
    .line {
      color: #ffffff;
      font-size: ${fontSizePx}px;
      font-weight: ${fontWeight};
      line-height: ${lineHeight};
      letter-spacing: 0.02em;
      text-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <div id="anchor">
    <div class="pill">${linesHtml}</div>
  </div>
  <script type="module">
    const DUR = ${round3(durationSec)};
    const FADE_IN = Math.min(0.18, DUR * 0.25);
    const FADE_OUT = Math.min(0.18, DUR * 0.25);
    const el = document.getElementById('anchor');

    function easeOutCubic(x) {
      const c = Math.max(0, Math.min(1, x));
      return 1 - Math.pow(1 - c, 3);
    }

    window.film = {
      duration: DUR,
      frame(t) {
        let opacity = 1;
        let offsetY = 0;
        if (FADE_IN > 0 && t < FADE_IN) {
          const p = easeOutCubic(t / FADE_IN);
          opacity = p;
          offsetY = (1 - p) * 10;
        } else if (FADE_OUT > 0 && t > DUR - FADE_OUT) {
          const p = easeOutCubic((DUR - t) / FADE_OUT);
          opacity = p;
          offsetY = 0;
        }
        el.style.opacity = String(Math.max(0, Math.min(1, opacity)));
        el.style.transform = 'translateY(' + offsetY.toFixed(2) + 'px)';
      },
    };
  </script>
</body>
</html>
`;
}

/**
 * Generates a pure zero-drift black fade-out overlay page for the final shot (G1).
 * Keeps the underlying frozen <video> track 100% byte-identical.
 */
function buildEndFadeOverlayHtml(params: {
  durationSec: number;
  stageWidth: number;
  stageHeight: number;
}): string {
  const { durationSec, stageWidth, stageHeight } = params;
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: ${stageWidth}px;
      height: ${stageHeight}px;
      overflow: hidden;
      background: transparent;
    }
    #veil {
      position: absolute;
      inset: 0;
      background: #000000;
      opacity: 0;
    }
  </style>
</head>
<body>
  <div id="veil"></div>
  <script type="module">
    const DUR = ${round3(durationSec)};
    const veil = document.getElementById('veil');
    window.film = {
      duration: DUR,
      frame(t) {
        const p = Math.max(0, Math.min(1, t / Math.max(0.001, DUR)));
        veil.style.opacity = String(p * p);
      },
    };
  </script>
</body>
</html>
`;
}

/**
 * Standalone post-layer Composer (V1-A):
 * Takes a FROZEN OpenFilm Project + VisualPackagingPlan and writes a NEW packaged OpenFilm
 * project directory with overlays/ and an augmented film.html.
 * NEVER modifies the frozen OpenFilm project, NEVER touches frozen <video> or <audio> sections.
 */
export function composePackagedOpenFilmProject(params: {
  compiledBase: OpenFilmCompileResult;
  packagingPlan: VisualPackagingPlan;
  packagedProjectDir: string;
}): PackagingComposeResult {
  const { compiledBase, packagingPlan, packagedProjectDir } = params;
  const { target } = packagingPlan;

  const destAssetsDir = path.join(packagedProjectDir, 'assets');
  const overlaysDir = path.join(packagedProjectDir, 'overlays');
  fs.mkdirSync(destAssetsDir, { recursive: true });
  fs.mkdirSync(overlaysDir, { recursive: true });

  // 1. Copy frozen assets verbatim (read-only from frozen project)
  for (const file of fs.readdirSync(compiledBase.assetsDir)) {
    const srcAbs = path.join(compiledBase.assetsDir, file);
    const dstAbs = path.join(destAssetsDir, file);
    if (fs.statSync(srcAbs).isFile() && !fs.existsSync(dstAbs)) {
      fs.copyFileSync(srcAbs, dstAbs);
    }
  }

  // 2. Read frozen film.html and extract verbatim <body> inner sections (video + audio untouched!)
  const frozenHtml = fs.readFileSync(compiledBase.filmHtmlPath, 'utf-8');
  const bodyMatch = /<body>([\s\S]*?)<\/body>/i.exec(frozenHtml);
  if (!bodyMatch) {
    throw new Error('Frozen film.html missing <body> block');
  }
  const frozenBodySections = bodyMatch[1].trim();

  // 3. Emit deterministic overlay pages + build overlay tracks (non-overlapping tracks placed ABOVE video)
  const overlayTraces: PackagingOverlayTrace[] = [];
  const primaryOverlayIframes: string[] = [];
  const endFadeIframes: string[] = [];

  const emitTextOverlay = (item: {
    id: string;
    kind: 'hook_reinforcement' | 'subtitle' | 'dynamic_text' | 'cta_carrier';
    lines: string[];
    text: string;
    fontSizePx: number;
    startSec: number;
    endSec: number;
    shotId: string | null;
    zone: PackagingOverlayTrace['zone'];
    boxPx: BoundingBoxPx;
    sourceRef: PackagingOverlayTrace['sourceRef'];
  }) => {
    const durationSec = round3(item.endSec - item.startSec);
    if (durationSec <= 0) return;

    const relPath = `overlays/${item.id}.html`;
    const absPath = path.join(packagedProjectDir, relPath);
    const html = buildTextOverlayHtml({
      kind: item.kind,
      lines: item.lines,
      fontSizePx: item.fontSizePx,
      durationSec,
      stageWidth: target.width,
      stageHeight: target.height,
      boxPx: item.boxPx,
    });
    fs.writeFileSync(absPath, html, 'utf-8');

    const compiledSrc = `${relPath}#t=0,${durationSec}`;
    primaryOverlayIframes.push(
      `    <iframe id="${escapeHtmlAttr(item.id)}" src="${escapeHtmlAttr(compiledSrc)}" at="${round3(item.startSec)}"></iframe>`
    );

    overlayTraces.push({
      id: item.id,
      kind: item.kind,
      overlayRelativePath: relPath,
      compiledSrc,
      compiledAt: round3(item.startSec),
      durationSec,
      shotId: item.shotId,
      text: item.text,
      fontSizePx: item.fontSizePx,
      zone: item.zone,
      boxPx: item.boxPx,
      sourceRef: item.sourceRef,
    });
  };

  if (packagingPlan.hookReinforcement?.enabled) {
    const h = packagingPlan.hookReinforcement;
    emitTextOverlay({
      id: 'hook_01',
      kind: 'hook_reinforcement',
      lines: h.lines,
      text: h.text,
      fontSizePx: h.fontSizePx,
      startSec: h.startSec,
      endSec: h.endSec,
      shotId: h.targetShotId,
      zone: h.zone,
      boxPx: h.boxPx,
      sourceRef: h.sourceRef,
    });
  }

  for (const sub of packagingPlan.subtitles) {
    emitTextOverlay({
      id: sub.id,
      kind: 'subtitle',
      lines: sub.lines,
      text: sub.text,
      fontSizePx: sub.fontSizePx,
      startSec: sub.startSec,
      endSec: sub.endSec,
      shotId: sub.shotId,
      zone: sub.zone,
      boxPx: sub.boxPx,
      sourceRef: sub.sourceRef,
    });
  }

  for (const dt of packagingPlan.dynamicTexts) {
    emitTextOverlay({
      id: dt.id,
      kind: 'dynamic_text',
      lines: dt.lines,
      text: dt.text,
      fontSizePx: dt.fontSizePx,
      startSec: dt.startSec,
      endSec: dt.endSec,
      shotId: dt.shotId,
      zone: dt.zone,
      boxPx: dt.boxPx,
      sourceRef: dt.sourceRef,
    });
  }

  const c = packagingPlan.ctaCarrier;
  if (
    c.carrierRendered &&
    c.text !== null &&
    c.fontSizePx !== null &&
    c.startSec !== null &&
    c.endSec !== null &&
    c.boxPx !== null &&
    c.sourceRef !== null
  ) {
    emitTextOverlay({
      id: 'cta_01',
      kind: 'cta_carrier',
      lines: c.text.split('\n'),
      text: c.text,
      fontSizePx: c.fontSizePx,
      startSec: c.startSec,
      endSec: c.endSec,
      shotId: c.targetShotId,
      zone: c.zone,
      boxPx: c.boxPx,
      sourceRef: c.sourceRef,
    });
  }

  // Optional G1 zero-drift final fade-out veil (separate top track so it never collides with text track)
  const finalFade = packagingPlan.transitions.find(
    (tr) => tr.type === 'fade_out_end' && tr.durationSec > 0
  );
  if (finalFade) {
    const fadeDur = round3(Math.min(finalFade.durationSec, packagingPlan.totalDurationSec * 0.25));
    const fadeStart = round3(packagingPlan.totalDurationSec - fadeDur);
    const fadeRel = 'overlays/end_fade.html';
    fs.writeFileSync(
      path.join(packagedProjectDir, fadeRel),
      buildEndFadeOverlayHtml({
        durationSec: fadeDur,
        stageWidth: target.width,
        stageHeight: target.height,
      }),
      'utf-8'
    );
    endFadeIframes.push(
      `    <iframe id="end_fade" src="${fadeRel}#t=0,${fadeDur}" at="${fadeStart}"></iframe>`
    );
  }

  // 4. Assemble packaged film.html: Overlay <section>s on top, frozen video & audio <section>s UNTOUCHED below
  const topSections: string[] = [];
  if (endFadeIframes.length > 0) {
    topSections.push(['  <section>', ...endFadeIframes, '  </section>'].join('\n'));
  }
  if (primaryOverlayIframes.length > 0) {
    topSections.push(['  <section>', ...primaryOverlayIframes, '  </section>'].join('\n'));
  }

  const packagedHtml = [
    '<!doctype html>',
    '<html>',
    '<head>',
    '  <meta charset="utf-8">',
    `  <meta name="viewport" content="width=${target.width}, height=${target.height}">`,
    '</head>',
    '<body>',
    ...topSections,
    `  ${frozenBodySections}`,
    '</body>',
    '</html>',
    '',
  ].join('\n');

  const filmHtmlPath = path.join(packagedProjectDir, 'film.html');
  fs.writeFileSync(filmHtmlPath, packagedHtml, 'utf-8');

  return {
    packagedProjectDir,
    filmHtmlPath,
    overlaysDir,
    packagingPlan,
    overlayTraces,
  };
}
