/**
 * The deliverable — a project turned into an editable file.
 *
 * Three formats, all built on this machine:
 *
 *   Markdown  the project's text as a `.md` file — plain text, diffable.
 *   HTML      one self-contained `.html` file: inline CSS, no scripts, no
 *             external references of any kind. It opens with the network off.
 *   DOCX      a real Word file, written by the same OOXML writer the
 *             PDF→Word converter uses (`buildDocxFromPages`), so the file
 *             opens clean in Word and its headings land in the Navigation
 *             pane.
 *
 * Zero egress by construction: this module never fetches, never opens a
 * socket and never writes a URL into the HTML. The text comes from the
 * project's own documents, read locally by project.js.
 *
 * What a deliverable is NOT: the source pages are not reproduced. The
 * deliverable carries the text and the heading levels, not the original page
 * layout, and images and vector graphics are not carried over.
 */

import { buildDocxFromPages } from './pdf2word.js';
import { collectProject, encodeText } from './project.js';
import { escapeHtml } from './util.js';

export const FORMATS = {
  docx: {
    ext: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'Word document',
  },
  md: {
    ext: 'md',
    mime: 'text/markdown',
    label: 'Markdown',
  },
  html: {
    ext: 'html',
    mime: 'text/html',
    label: 'HTML page',
  },
};

/** The heading level a document's own heading takes in the deliverable.
 *  The project title is `#`, the document is `##`, so a document's first
 *  level sits at `###`. */
function deliverableLevel(level) {
  return Math.min(6, Math.max(3, (Number(level) || 1) + 2));
}

/** The heading tags a document's own headings take. */
function deliverableTag(level) {
  return `h${deliverableLevel(level)}`;
}

/* ── Markdown ────────────────────────────────────────────────────────────── */

/** The project as a Markdown string. */
export async function buildMarkdown(project) {
  const collected = await collectProject(project);
  const out = [`# ${collected.title}`];
  for (const doc of collected.documents) {
    out.push('');
    out.push(`## ${doc.title}`);
    if (!doc.blocks.length) {
      out.push('');
      out.push(doc.error ? `_(${doc.error})_` : '_No extractable text._');
      continue;
    }
    for (const block of doc.blocks) {
      out.push('');
      if (block.type === 'heading') {
        out.push(`${'#'.repeat(deliverableLevel(block.level))} ${block.text}`);
      } else {
        out.push(block.text);
      }
    }
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/* ── HTML ────────────────────────────────────────────────────────────────── */

/* Inline CSS only: system fonts, no @import, no url(), no web font. The file
   has to render exactly as written, with the network off. */
const HTML_CSS = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 2.5rem 1.25rem 4rem;
  font-family: "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  font-size: 16px;
  line-height: 1.6;
  color: #1d2029;
  background: #ffffff;
}
main { max-width: 46rem; margin: 0 auto; }
h1 { font-size: 2rem; line-height: 1.25; margin: 0 0 2rem; }
h2 { font-size: 1.5rem; line-height: 1.3; margin: 2.5rem 0 0.75rem; padding-top: 1.5rem; border-top: 1px solid #e0d9cd; }
h3 { font-size: 1.2rem; margin: 1.75rem 0 0.5rem; }
h4 { font-size: 1.05rem; margin: 1.5rem 0 0.4rem; }
h5 { font-size: 1rem; margin: 1.25rem 0 0.4rem; }
p { margin: 0 0 1rem; }
section { margin: 0 0 1rem; }
@media (prefers-color-scheme: dark) {
  body { color: #e9e4dc; background: #17140f; }
  h2 { border-top-color: #342e27; }
}
`.trim();

/** The project as one self-contained HTML file. */
export async function buildHtml(project) {
  const collected = await collectProject(project);
  const body = [];
  body.push(`<h1>${escapeHtml(collected.title)}</h1>`);
  for (const doc of collected.documents) {
    body.push('<section>');
    body.push(`<h2>${escapeHtml(doc.title)}</h2>`);
    if (!doc.blocks.length) {
      body.push(`<p><em>${escapeHtml(doc.error || 'No extractable text.')}</em></p>`);
    }
    for (const block of doc.blocks) {
      if (block.type === 'heading') {
        const tag = deliverableTag(block.level);
        body.push(`<${tag}>${escapeHtml(block.text)}</${tag}>`);
      } else {
        body.push(`<p>${escapeHtml(block.text)}</p>`);
      }
    }
    body.push('</section>');
  }
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(collected.title)}</title>`,
    `<style>\n${HTML_CSS}\n</style>`,
    '</head>',
    '<body>',
    '<main>',
    body.join('\n'),
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/* ── DOCX ────────────────────────────────────────────────────────────────── */

/** The project as a real `.docx`: one HTML fragment per document, so each
 *  document starts on its own Word page. */
export async function buildDocx(project) {
  const collected = await collectProject(project);
  const fragments = collected.documents.map((doc) => {
    const parts = [`<h2>${escapeHtml(doc.title)}</h2>`];
    if (!doc.blocks.length) {
      parts.push(`<p><em>${escapeHtml(doc.error || 'No extractable text.')}</em></p>`);
    }
    for (const block of doc.blocks) {
      if (block.type === 'heading') {
        const tag = deliverableTag(block.level);
        parts.push(`<${tag}>${escapeHtml(block.text)}</${tag}>`);
      } else {
        parts.push(`<p>${escapeHtml(block.text)}</p>`);
      }
    }
    return parts.join('');
  });
  return buildDocxFromPages(fragments, {
    title: collected.title,
    creator: 'AiPDF Editor',
    description: 'Local project deliverable — generated on this machine.',
  });
}

/* ── One entry point ─────────────────────────────────────────────────────── */

/** Build a deliverable in the requested format.
 *  Returns `{ bytes, ext, mime, report, text }` — `bytes` is what goes to
 *  disk, `text` is the readable form of a Markdown / HTML file. */
export async function buildDeliverable(project, format) {
  const key = String(format || '').toLowerCase();
  const spec = FORMATS[key];
  if (!spec) throw new Error(`Unknown deliverable format '${format}'. Use docx, md or html.`);
  if (key === 'docx') {
    const bytes = await buildDocx(project);
    const report = (await collectProject(project)).report;
    return { bytes, ext: spec.ext, mime: spec.mime, report, text: '' };
  }
  const text = key === 'md' ? await buildMarkdown(project) : await buildHtml(project);
  const report = (await collectProject(project)).report;
  return { bytes: encodeText(text), ext: spec.ext, mime: spec.mime, report, text };
}

/** Build a deliverable and write it to disk. With `pick: true` the user
 *  chooses the file in a save dialog; otherwise `path` is used as given. */
export async function exportProject(project, { format = 'docx', path = null, pick = false } = {}) {
  const out = await buildDeliverable(project, format);
  const api = (typeof window !== 'undefined' && window.api) ? window.api : null;
  if (!api) throw new Error('No filesystem bridge is available.');
  let target = path;
  if (!target && pick) {
    target = await api.saveDialog({
      title: `Save the ${FORMATS[String(format).toLowerCase()].label}`,
      defaultPath: `${project.name || 'project'}.${out.ext}`,
      filters: [{ name: FORMATS[String(format).toLowerCase()].label, extensions: [out.ext] }],
    });
  }
  if (!target) return { ...out, path: null, written: false };
  const res = await api.writeFile(target, out.bytes);
  if (!res || !res.ok) throw new Error((res && res.error) || `Could not write ${target}.`);
  return { ...out, path: target, written: true };
}
