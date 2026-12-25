/** HTML shell served for the system-level floating data panel window. */
export function renderFloatingHtml(input: { css: string; js: string; title: string; version: string }): string {
  const safeTitle = input.title.replace(/[<>&]/g, '')
  return [
    '<!doctype html>',
    '<html lang="zh-CN" data-theme="dark">',
    '<head>',
    '<meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width,initial-scale=1"/>',
    `<title>${safeTitle}</title>`,
    `<meta name="scidata-floating-version" content="${input.version.replace(/[^0-9A-Za-z._-]/g, '')}"/>`,
    `<style>${input.css}</style>`,
    '</head>',
    '<body>',
    '<div id="app" class="sd-root" data-sd-root></div>',
    `<script>${input.js}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}