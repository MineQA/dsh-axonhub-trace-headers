// Read-only ASAR explorer. Run through the installed DSH executable with ELECTRON_RUN_AS_NODE=1:
//   tools/explore-asar.cjs ls <rel>
//   tools/explore-asar.cjs grep <regex> <rel> [max] [ctx]
//   tools/explore-asar.cjs show <rel> <from> <to>
const fs = require('node:fs');
const path = require('node:path');
const ROOT = 'D:\\DSH-NEXT\\resources\\app.asar';
const [mode, ...args] = process.argv.slice(2);
const target = p => path.join(ROOT, p);
function walk(p, out, filter) {
  let st; try { st = fs.statSync(p); } catch { return; }
  if (st.isDirectory()) {
    let entries; try { entries = fs.readdirSync(p, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' && p !== target('node_modules\\.pnpm')) continue;
      walk(path.join(p, e.name), out, filter);
    }
    return;
  }
  if (filter && !filter(p)) return;
  if (st.size > 6 * 1024 * 1024) return;
  out.push(p);
}
if (mode === 'ls') {
  const p = target(args[0]);
  for (const e of fs.readdirSync(p, { withFileTypes: true })) console.log(e.isDirectory() ? e.name + '/' : e.name);
} else if (mode === 'show') {
  const lines = fs.readFileSync(target(args[0]), 'utf8').split('\n');
  const a = Number(args[1] || 1), b = Number(args[2] || lines.length);
  for (let i = a; i <= b && i <= lines.length; i++) console.log(i + ' | ' + lines[i - 1]);
} else if (mode === 'grep') {
  const re = new RegExp(args[0]);
  const base = target(args[1]);
  const max = Number(args[2] || 80), ctx = Number(args[3] || 0);
  const exts = /\.(ts|tsx|js|mjs|cjs)$/;
  const files = []; walk(base, files, p => exts.test(p) && !process.env.SRC_ONLY?.split(',').some(part => p.includes(part)));
  let count = 0;
  outer: for (const f of files) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (!re.test(text)) continue;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      console.log('--- ' + f.slice(ROOT.length + 1) + ':' + (i + 1));
      for (let j = Math.max(0, i - ctx); j <= Math.min(lines.length - 1, i + ctx); j++) console.log((j === i ? '> ' : '  ') + (j + 1) + ' | ' + lines[j].trimEnd().slice(0, 260));
      if (++count >= max) break outer;
    }
  }
  console.log('== shown ' + count + ' matches of ' + files.length + ' files');
}
