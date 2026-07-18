import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const SKIP_DIRECTORIES = new Set([
  '.git',
  'coverage',
  'dist',
  'miniprogram_npm',
  'node_modules'
]);
const TEXT_EXTENSIONS = new Set([
  '.css',
  '.d.ts',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.ts',
  '.txt',
  '.wxml',
  '.wxss',
  '.yaml',
  '.yml'
]);
const REQUIRED_FILES = [
  '.gitignore',
  'README.md',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'PRIVACY.md',
  'SECURITY.md',
  'project.config.json'
];

function walk(directory, result = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRECTORIES.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute, result);
    else result.push(path.relative(ROOT, absolute));
  }
  return result;
}

function trackedFiles() {
  try {
    return execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard'],
      {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
      }
    )
      .split(/\r?\n/)
      .filter(Boolean);
  } catch (_error) {
    return walk(ROOT).filter(
      (file) =>
        file !== 'project.private.config.json' &&
        path.basename(file) !== '.DS_Store'
    );
  }
}

const errors = [];
const files = trackedFiles();
const tracked = new Set(files);

for (const file of REQUIRED_FILES) {
  if (!fs.existsSync(path.join(ROOT, file))) errors.push(`缺少必要文件：${file}`);
}

for (const forbidden of ['project.private.config.json', '.DS_Store']) {
  if (tracked.has(forbidden)) errors.push(`不应纳入版本控制：${forbidden}`);
}

const projectConfigPath = path.join(ROOT, 'project.config.json');
try {
  const projectConfig = JSON.parse(fs.readFileSync(projectConfigPath, 'utf8'));
  if (projectConfig.appid !== 'touristappid') {
    errors.push('project.config.json 必须使用 touristappid，不能提交真实 AppID');
  }
} catch (error) {
  errors.push(`project.config.json 无法解析：${error.message}`);
}

try {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  );
  if (packageJson.license !== 'MIT') {
    errors.push('package.json 的 license 必须为 MIT');
  }
  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  if (
    !license.startsWith('MIT License') ||
    !license.includes('Copyright (c) 2026 Findly contributors')
  ) {
    errors.push('LICENSE 不是预期的 MIT License 或版权署名不一致');
  }
} catch (error) {
  errors.push(`许可证配置无法读取：${error.message}`);
}

const secretPatterns = [
  {
    label: '疑似 OpenAI 风格 API Key',
    pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/
  },
  {
    label: '疑似 AWS Access Key',
    pattern: /\bAKIA[0-9A-Z]{16}\b/
  },
  {
    label: '疑似私钥',
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/
  },
  {
    label: '疑似硬编码 Bearer Token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i
  },
  {
    label: '本机用户绝对路径',
    pattern: /\/Users\/[^/\s]+\/|[A-Z]:\\Users\\[^\\\s]+\\/i
  }
];

for (const file of files) {
  const absolute = path.join(ROOT, file);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) continue;
  const extension = path.extname(file).toLowerCase();
  const isKnownText =
    TEXT_EXTENSIONS.has(extension) ||
    ['.editorconfig', '.gitattributes', '.gitignore'].includes(file);
  if (!isKnownText) continue;
  const content = fs.readFileSync(absolute, 'utf8');

  if (extension === '.json') {
    try {
      JSON.parse(content);
    } catch (error) {
      errors.push(`${file} 不是有效 JSON：${error.message}`);
    }
  }

  for (const check of secretPatterns) {
    if (check.pattern.test(content)) {
      errors.push(`${file}：${check.label}`);
    }
  }
}

if (errors.length) {
  console.error('仓库检查失败：');
  errors.forEach((error) => console.error(`- ${error}`));
  process.exitCode = 1;
} else {
  console.log(`仓库检查通过，共检查 ${files.length} 个文件。`);
}
