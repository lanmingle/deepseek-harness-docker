// 构建期语法自检：用 TypeScript 编译器 API 解析 src/server、src/web、tests、scripts 下的 .ts/.tsx，只报告语法级诊断
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scanDirs = ['src/server', 'src/web', 'tests', 'scripts'];
const tsExts = new Set(['.ts', '.tsx']);

const fail = (message) => {
  console.error(`[check-syntax] ${message}`);
  process.exit(1);
};

// 先检查 node_modules/typescript 再动态导入，避免在无依赖的宿主目录抛出裸 ERR_MODULE_NOT_FOUND
const tsPackageFile = path.join(rootDir, 'node_modules', 'typescript', 'package.json');
if (!fs.existsSync(tsPackageFile)) {
  fail('未找到 node_modules/typescript：本脚本依赖构建环境已安装的开发依赖，请在 Docker web-builder 容器内通过 npm run typecheck 或 npm run check:syntax 运行');
}

let ts;
try {
  const mod = await import('typescript');
  ts = mod.default || mod;
} catch (e) {
  fail(`加载 typescript 模块失败: ${e instanceof Error ? e.message : String(e)}`);
}

/** 递归收集目录下的 .ts/.tsx 文件，跳过 node_modules。 */
const collectFiles = (dir) => {
  const out = [];
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') {
        continue;
      }
      out.push(...collectFiles(full));
    } else if (entry.isFile() && tsExts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
};

const fileNames = scanDirs
  .flatMap((dir) => collectFiles(path.join(rootDir, dir)))
  .sort();

if (fileNames.length === 0) {
  fail(`未在 ${scanDirs.join('、')} 下找到可检查的 .ts/.tsx 文件`);
}

// noLib/noResolve 阻断类型与模块解析，只取 syntactic diagnostics，类型错误交给 tsc 两个配置检查
const compilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  noEmit: true,
  noLib: true,
  noResolve: true,
  skipLibCheck: true,
  allowJs: false,
};

const host = ts.createCompilerHost(compilerOptions, true);
host.getSourceFile = (fileName, languageVersion) => {
  const text = fs.readFileSync(fileName, 'utf8');
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, text, languageVersion, true, scriptKind);
};
host.readFile = (fileName) => fs.readFileSync(fileName, 'utf8');
host.fileExists = (fileName) => fs.existsSync(fileName);
host.getCurrentDirectory = () => rootDir;
host.getCanonicalFileName = (fileName) => fileName;
host.useCaseSensitiveFileNames = () => true;
host.getNewLine = () => '\n';

const program = ts.createProgram(fileNames, compilerOptions, host);
let errorCount = 0;

for (const fileName of fileNames) {
  const sourceFile = program.getSourceFile(fileName);
  if (!sourceFile) {
    const rel = path.relative(rootDir, fileName).replace(/\\/g, '/');
    console.error(`${rel}:1:1 error: 无法读取源文件内容`);
    errorCount += 1;
    continue;
  }
  const diagnostics = program.getSyntacticDiagnostics(sourceFile);
  for (const diagnostic of diagnostics) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    const rel = path.relative(rootDir, fileName).replace(/\\/g, '/');
    if (typeof diagnostic.start === 'number') {
      const pos = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
      console.error(`${rel}:${pos.line + 1}:${pos.character + 1} error TS${diagnostic.code}: ${message}`);
    } else {
      console.error(`${rel} error TS${diagnostic.code}: ${message}`);
    }
    errorCount += 1;
  }
}

if (errorCount > 0) {
  console.error(`[check-syntax] 语法解析发现 ${errorCount} 处错误（仅语法级诊断，类型错误由 tsc 两个配置检查）`);
  process.exit(1);
}

console.log(`[check-syntax] 语法解析通过：${fileNames.length} 个 TypeScript/TSX 文件`);
