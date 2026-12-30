import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cssPath = path.join(rootDir, 'apps', 'web', 'src', 'theme', 'styles.css');
const webSrcDir = path.join(rootDir, 'apps', 'web', 'src');

const cssText = fs.readFileSync(cssPath, 'utf8');
const definedClasses = new Set();
for (const match of cssText.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
  definedClasses.add(match[1]);
}

function collectFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (/\.(tsx|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const errors = [];
for (const file of collectFiles(webSrcDir)) {
  const rel = path.relative(rootDir, file).replace(/\\/g, '/');
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split(/\r?\n/);

  lines.forEach((line, idx) => {
    // 1. 静态 className="a b c"
    for (const m of line.matchAll(/className="([^"]+)"/g)) {
      for (const cls of m[1].trim().split(/\s+/)) {
        if (cls && !definedClasses.has(cls)) {
          errors.push(`${rel}:${idx + 1}: 未在 styles.css 中定义的 CSS 类 ".${cls}"`);
        }
      }
    }
    // 2. 模板字符串静态部分 className={`a b ${...}`}
    for (const m of line.matchAll(/className=\{`([^`]+)`\}/g)) {
      const staticPart = m[1].replace(/\$\{[^}]+\}/g, ' ');
      for (const cls of staticPart.trim().split(/\s+/)) {
        if (cls && !definedClasses.has(cls)) {
          errors.push(`${rel}:${idx + 1}: 未在 styles.css 中定义的 CSS 类 ".${cls}"`);
        }
      }
      // 同时检查三元表达式里的字符串字面量，如 ${cond ? 'active' : ''}
      for (const expr of m[1].matchAll(/\$\{([^}]+)\}/g)) {
        for (const lit of expr[1].matchAll(/['"]([a-zA-Z0-9_\s-]+)['"]/g)) {
          for (const cls of lit[1].trim().split(/\s+/)) {
            if (cls && !definedClasses.has(cls)) {
              errors.push(`${rel}:${idx + 1}: 未在 styles.css 中定义的条件 CSS 类 ".${cls}"`);
            }
          }
        }
      }
    }
  });

  // 3. 禁止在 .md3-switch 内套原生 <input type="checkbox">（styles.css 使用 button::after 实现开关）
  if (src.includes('md3-switch') && /<label[^>]*md3-switch/.test(src)) {
    errors.push(`${rel}: .md3-switch 必须使用 <button className="md3-switch ...">，不要套 <label>/<input>`);
  }
}

if (errors.length > 0) {
  console.error('❌ CSS 类名一致性检查失败：');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(`✅ CSS 类名校验通过（已核对 ${definedClasses.size} 个 MD3 样式类）`);
