// Build src/room.mjs into a single self-contained dist/index.html
// (Three.js and textures are bundled/embedded; no external requests).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = await build({
  entryPoints: [path.join(root, 'src/room.mjs')],
  bundle: true,
  minify: true,
  write: false,
});
const bundle = result.outputFiles[0].text;
const html = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>柚月希の部屋（ボクセル）</title>
<style>
html,body{margin:0;height:100%;overflow:hidden;background:#2a2438}
#c{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
#c:active{cursor:grabbing}
#hint{position:fixed;left:12px;bottom:10px;color:#e8dcc4;font:13px sans-serif;
  background:rgba(30,24,40,.55);padding:5px 10px;border-radius:8px;pointer-events:none}
</style></head><body>
<canvas id="c"></canvas>
<div id="hint">ドラッグで回転 / ホイール・ピンチでズーム</div>
<script>${bundle}</script>
</body></html>`;
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/index.html'), html);
console.log('built dist/index.html', html.length, 'bytes');
