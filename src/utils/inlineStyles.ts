import { COPYRIGHT } from '@/config/constants'
import type { PageChrome } from '@/lib/page-chrome'
import { pageLabel } from '@/lib/page-chrome'

// A CSS string literal ("...") holding arbitrary text
const cssString = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ').replace(/</g, '\\3C ')}"`

// "Page {n} of {total}" with live page counters, in the current language
function pageCounterContent (): string {
  const [before, rest = ''] = pageLabel('\u0001', '\u0002').split('\u0001')
  const [between, after = ''] = rest.split('\u0002')

  return `${cssString(before)} counter(page) ${cssString(between)} counter(pages) ${cssString(after)}`
}

export function inlineStyles (html: string, chrome: PageChrome = { header: '', footer: COPYRIGHT }): string {
  const styleSheet = `
  <style>
    /* --- Header and footer on every printed page (replace the browser's date/URL header and footer) --- */
    @page {
      @top-left {
        content: ${cssString(chrome.header)};
        font: 8pt 'Inter', system-ui, sans-serif;
        color: #6b7280;
      }
      @bottom-left {
        content: ${cssString(chrome.footer)};
        font: 8pt 'Inter', system-ui, sans-serif;
        color: #6b7280;
      }
      @bottom-right {
        content: ${pageCounterContent()};
        font: 8pt 'Inter', system-ui, sans-serif;
        color: #6b7280;
      }
    }

    /* --- Base giống index.css --- */
    body {
      font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif;
      font-size: 11pt;
      line-height: 1.5;
      color: #000;
      margin: 0;
      padding: 0;
      background: transparent;
    }

    p {
      color: #000;
      margin: 0;
      line-height: 1.5;
      font-size: 11pt;
      /* quan trọng: cho phép wrap trong print, giữ nhiều dấu cách / tab như trong editor */
      white-space: pre-wrap;
      min-height: 1em;
    }
    h1, h2, h3, h4, h5, h6 { white-space: pre-wrap; }
    body { tab-size: 1.27cm; }

    /* --- WRAP/BREAK an toàn khi in --- */
    /* 1) Cho phép bẻ dòng khi text quá dài (kể cả từ dài/URL) */
    body, p, li, blockquote, a, td, th {
      overflow-wrap: anywhere;
      word-break: break-word;
      hyphens: auto;
    }

    /* 2) Nếu nội dung có newline dạng text (\\n) cần hiển thị như xuống dòng
          (chỉ dùng khi HTML output của bạn thực sự chứa newline trong text node) */
    .tiptap, .tiptap-editor-content {
      white-space: normal;
    }

    h1, h2, h3, h4, h5, h6 {
      line-height: 1.3;
      font-weight: 400;
      margin: 16pt 0 4pt 0;
      color: #000;
      font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif;
      page-break-after: avoid;
      break-after: avoid;
    }

    h1 { font-size: 20pt; margin-top: 20pt; margin-bottom: 6pt; }
    h2 { font-size: 16pt; margin-top: 18pt; margin-bottom: 6pt; }
    h3 { font-size: 14pt; color: #434343; }
    h4 { font-size: 12pt; color: #666; margin-top: 14pt; }
    h5 { font-size: 11pt; color: #666; margin-top: 12pt; }
    h6 { font-size: 11pt; color: #666; font-style: italic; margin-top: 12pt; }

    /* Same as in index.css: line spacing and size are those of the text */
    :is(p, h1, h2, h3, h4, h5, h6):has(span[style*='line-height']) { line-height: 1; }
    :is(h1, h2, h3, h4, h5, h6)[data-margin-top] { font-size: 11pt; }

    ul, ol { padding-left: 36pt; margin: 6pt 0; color: #000; }
    ul { list-style-type: disc; }
    ol { list-style-type: decimal; }

    li { margin: 3pt 0; padding-left: 6pt; }
    li > p { margin: 0; line-height: 1.5; }

    code {
      background: #f2f2f2;
      color: #000;
      padding: 2px 4px;
      border-radius: 2px;
      font-size: 10pt;
      font-family: 'Courier New', monospace;
      /* code dài cũng cần wrap khi in */
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    pre {
      background: #f2f2f2;
      border: 1px solid #d0d0d0;
      padding: 8px;
      border-radius: 2px;
      overflow-x: auto;
      margin: 12pt 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    pre code { background: transparent; padding: 0; }

    blockquote {
      border-left: 4pt solid #808080;
      padding-left: 12pt;
      margin: 12pt 0;
      color: #404040;
      font-style: italic;
    }

    a { color: #0563c1; text-decoration: underline; }

    table {
      border-collapse: collapse;
      table-layout: fixed;
      width: 100%;
    }

    td, th {
      border: 1px solid #000;
      padding: 5pt;
      vertical-align: top;
      box-sizing: border-box;
      color: #1f2937;
      background: #fff;

      /* cực quan trọng cho table: cho phép bẻ chữ trong cell khi in */
      overflow-wrap: anywhere;
      word-break: break-word;
      white-space: normal;
    }

    /* The editor CSS (.tiptap table ...) makes cells position: relative and clips the table.
       When printing, each positioned cell then paints its background over the shared
       collapsed borders, so the inner grid lines vanish; overflow: hidden cuts the right edge. */
    .tiptap table { overflow: visible; }
    .tiptap table td,
    .tiptap table th {
      position: static;
      background-clip: padding-box;
    }

    /* Comments are editor annotations, not part of the printed document */
    .comment-mark, .comment-mark-active, .comment-draft {
      background: none !important;
      border: 0 !important;
    }

    table.no-border td,
    table.no-border th {
      border: none !important;
      border-bottom: 1px solid transparent !important;
    }

    img { max-width: 100%; height: auto; margin: 6pt 0; }

    @media print {
      body {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      /* Tránh “cố giữ” khối khiến layout không bẻ dòng tốt */
      img, pre, blockquote, tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }

      /* Widows/orphans giúp đoạn văn chia trang ổn hơn */
      p { orphans: 3; widows: 3; }
    }
  </style>
  `

  return `<!DOCTYPE html>
  <html>
    <head>
      <meta charset="UTF-8" />
      ${styleSheet}
    </head>
    <body>${html}</body>
  </html>`
}
