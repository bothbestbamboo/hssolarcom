import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';

const SITE_DOMAIN = 'https://www.hssolar.com';
const START_AFTER_ID = 84;
const MIN_VALID_IMAGE_BYTES = 5 * 1024;
const AUTO_GIT_PUSH = true;

const PHANTOM_API = process.env.PHANTOM_API_URL || 'http://localhost:8420';
const PHANTOM_POLL_INTERVAL_MS = 3000;
const PHANTOM_MAX_POLLS = 100;

const GEMINI_PROFILE_DIR = 'D:\\gemini-auto-polish\\gemini-profile';
const GEMINI_URL = 'https://gemini.google.com/app';

const ROOT_DIR = process.cwd();
const NEWS_DIR = path.join(ROOT_DIR, 'src', 'content', 'news');
const IMAGES_DIR = path.join(ROOT_DIR, 'public', 'Uploads', 'images', '2026');
const TITLES_FILE = path.join(ROOT_DIR, 'scripts', 'titles.json');
const IMAGE_PROMPTS_FILE = path.join(ROOT_DIR, 'scripts', 'image-prompts.md');

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'nor', 'on', 'at', 'to', 'from',
  'by', 'in', 'of', 'with', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'do', 'does', 'did', 'what', 'which', 'who', 'whom', 'whose', 'why', 'how',
  'when', 'where', 'that', 'this', 'these', 'those', 'it', 'its', 'they',
  'them', 'their', 'can', 'could', 'will', 'would', 'should', 'may', 'might',
  'actually', 'really', 'makes', 'make', 'more', 'most', 'into', 'about',
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

fs.mkdirSync(NEWS_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });
fs.mkdirSync(path.dirname(TITLES_FILE), { recursive: true });

function isTaskPending(item) {
  if (!item) return false;
  if (item.published === true) return false;
  if (item.published === false) return true;
  return !item.title || !item.title.trim() || !item.slug || !item.slug.trim();
}

function getBeijingTimestamp() {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

function stripJpegExif(buffer) {
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return buffer;
  const chunks = [buffer.subarray(0, 2)];
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    const nextOffset = offset + 2 + segmentLength;
    if (marker !== 0xe1) chunks.push(buffer.subarray(offset, nextOffset));
    offset = nextOffset;
  }
  return Buffer.concat(chunks);
}

function findRealPlaceholderFile() {
  const priorityPaths = [
    path.join(IMAGES_DIR, 'placeholder.jpg'),
    path.join(IMAGES_DIR, 'placeholder.JPG'),
    path.join(IMAGES_DIR, 'placeholder.jpeg'),
  ];
  for (const p of priorityPaths) {
    if (fs.existsSync(p) && fs.statSync(p).isFile() && fs.statSync(p).size >= MIN_VALID_IMAGE_BYTES) return p;
  }
  const validJpgs = fs
    .readdirSync(IMAGES_DIR)
    .filter((f) => /\.jpe?g$/i.test(f))
    .map((f) => ({ full: path.join(IMAGES_DIR, f), size: fs.statSync(path.join(IMAGES_DIR, f)).size }))
    .filter((item) => item.size >= 10 * 1024)
    .sort((a, b) => b.size - a.size);
  return validJpgs.length > 0 ? validJpgs[0].full : null;
}

function normalizeAndRepairImages(placeholderSourcePath) {
  for (const file of fs.readdirSync(IMAGES_DIR)) {
    const fullPath = path.join(IMAGES_DIR, file);
    if (!fs.statSync(fullPath).isFile()) continue;
    if (/\.JPG$/.test(file) && !/^placeholder\.JPG$/.test(file)) {
      const lowerPath = path.join(IMAGES_DIR, file.replace(/\.JPG$/, '.jpg'));
      if (!fs.existsSync(lowerPath)) fs.renameSync(fullPath, lowerPath);
    }
  }
  if (placeholderSourcePath) {
    for (const file of fs.readdirSync(IMAGES_DIR)) {
      if (!/\.jpe?g$/i.test(file) || /^placeholder\./i.test(file)) continue;
      const fullPath = path.join(IMAGES_DIR, file);
      if (fs.statSync(fullPath).size < MIN_VALID_IMAGE_BYTES) {
        fs.copyFileSync(placeholderSourcePath, fullPath);
      }
    }
  }
}

function buildKeywordImageFilename(title, keywords, articleId) {
  const cleanSource = `${title} ${keywords || ''}`.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9\s-]/g, ' ');
  const meaningfulWords = [];
  for (const w of cleanSource.split(/[\s-]+/).filter(Boolean)) {
    if (STOP_WORDS.has(w) || w.length < 2) continue;
    if (!meaningfulWords.includes(w)) meaningfulWords.push(w);
    if (meaningfulWords.length >= 6) break;
  }
  let baseSlug = meaningfulWords.join('-');
  if (!baseSlug || baseSlug.length < 6) baseSlug = `homesun-solar-news-${articleId}`;
  let filename = `${baseSlug}.jpg`;
  if (fs.existsSync(path.join(IMAGES_DIR, filename))) filename = `${baseSlug}-${articleId}.jpg`;
  return filename;
}

async function generateImageViaPhantom(prompt, outputDir, targetFilename) {
  const baseUrl = PHANTOM_API.replace(/\/+$/, '');
  const submitRes = await fetch(`${baseUrl}/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, type: 'image' }),
    signal: AbortSignal.timeout(8000),
  });
  if (!submitRes.ok) throw new Error(`提交任务失败: ${submitRes.status}`);
  const taskId = (await submitRes.json())?.task_id;
  if (!taskId) throw new Error('未返回 task_id');

  let imageUrl = null;
  for (let i = 0; i < PHANTOM_MAX_POLLS; i++) {
    await sleep(PHANTOM_POLL_INTERVAL_MS);
    const statusRes = await fetch(`${baseUrl}/task/${taskId}`, { signal: AbortSignal.timeout(15000) });
    if (!statusRes.ok) throw new Error(`查询状态失败: ${statusRes.status}`);
    const data = await statusRes.json();
    if (data?.status === 'completed') {
      imageUrl = data?.images?.[0]?.url || null;
      if (!imageUrl) throw new Error('完成但未返回图片地址');
      break;
    }
    if (['failed', 'error', 'cancelled'].includes(data?.status)) throw new Error(`生图失败: ${data.status}`);
  }
  if (!imageUrl) throw new Error('Phantom 轮询超时');

  const fullImageUrl = /^https?:\/\//i.test(imageUrl) ? imageUrl : `${baseUrl}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
  const imageRes = await fetch(fullImageUrl, { signal: AbortSignal.timeout(60000) });
  if (!imageRes.ok) throw new Error(`下载失败: ${imageRes.status}`);
  const buffer = Buffer.from(await imageRes.arrayBuffer());
  if (buffer.length < MIN_VALID_IMAGE_BYTES) throw new Error('图片体积过小');

  await fsp.mkdir(outputDir, { recursive: true });
  await fsp.writeFile(path.join(outputDir, targetFilename), buffer);
  console.log(`[Phantom 封面就绪] ${targetFilename}`);
  return `/Uploads/images/2026/${targetFilename}`;
}

function createCoverFromPlaceholder(placeholderSourcePath, targetFilename) {
  if (!placeholderSourcePath || !fs.existsSync(placeholderSourcePath)) {
    throw new Error('未找到有效 placeholder.jpg（>5KB），终止发布！');
  }
  const targetPath = path.join(IMAGES_DIR, targetFilename);
  fs.writeFileSync(targetPath, stripJpegExif(fs.readFileSync(placeholderSourcePath)));
  const now = new Date();
  fs.utimesSync(targetPath, now, now);
  console.log(`[占位封面就绪] ${targetFilename}`);
  return `/Uploads/images/2026/${targetFilename}`;
}

function injectImageIntoMarkdownBody(markdownBody, imageWebPath, altText) {
  const safeAlt = String(altText || 'Solar PV Engineering').replace(/"/g, '').trim();
  const imgSnippet = `![${safeAlt}](${imageWebPath})`;
  if (markdownBody.includes(imageWebPath)) return markdownBody;
  const firstH2Match = markdownBody.match(/^##\s+.*$/m);
  if (firstH2Match && typeof firstH2Match.index === 'number') {
    const insertPos = firstH2Match.index + firstH2Match[0].length;
    return markdownBody.slice(0, insertPos) + `\n\n${imgSnippet}` + markdownBody.slice(insertPos);
  }
  return `${imgSnippet}\n\n${markdownBody}`;
}

function getNextArticleId(titlesData) {
  let maxId = START_AFTER_ID;
  for (const file of fs.readdirSync(NEWS_DIR)) {
    const match = file.match(/^news-(\d+)\.md$/i);
    if (match) maxId = Math.max(maxId, parseInt(match[1], 10));
  }
  for (const item of titlesData) {
    if (typeof item.id === 'number') maxId = Math.max(maxId, item.id);
    if (typeof item.slug === 'string') {
      const m = item.slug.match(/^news-(\d+)$/i);
      if (m) maxId = Math.max(maxId, parseInt(m[1], 10));
    }
  }
  return maxId + 1;
}

function repairCorruptedSymbols(text) {
  if (!text) return '';
  return String(text)
    .replace(/(\d+(?:\.\d+)?)\uFFFD+([CF]\b)/g, '$1°$2')
    .replace(/\uFFFD+(\d+(?:\.\d+)?\s*(?:°[CF]|mm|cm|%|W|V|A|kW|kWh))/gi, '±$1')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+C(\d+(?:\.\d+)?)/g, '$1–$2')
    .replace(/(\d+(?:\.\d+)?)\uFFFD+(\d+(?:\.\d+)?)/g, '$1–$2')
    .replace(/([a-zA-Z])\uFFFD+([a-zA-Z])/g, '$1—$2')
    .replace(/\uFFFD+/g, '');
}

function sanitizeMarkdownBody(md) {
  return String(md || '')
    .replace(/\s*\[\d+(?:,\s*\d+)*\]/g, '')
    .replace(/\s*【\d+】/g, '')
    .replace(/^#\s+.*$/gm, '')
    .replace(/^####+\s+(.+)$/gm, '**$1**')
    .replace(/\bultimate guide\b/gi, 'complete engineering breakdown')
    .replace(/\bin the world of\b/gi, 'across')
    .replace(/\btoday's\b/gi, 'modern')
    .replace(/\bin conclusion,?\s*/gi, '')
    .replace(/\belevate\b/gi, 'improve')
    .replace(/\btransform\b/gi, 'upgrade')
    .trim();
}

async function ensureDedicatedChrome() {
  const endpoint = 'http://127.0.0.1:9222';
  try {
    const res = await fetch(`${endpoint}/json/version`);
    if (res.ok) return endpoint;
  } catch (_) {}

  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  fs.mkdirSync(GEMINI_PROFILE_DIR, { recursive: true });
  const child = spawn(
    chromePath,
    [
      '--remote-debugging-port=9222',
      `--user-data-dir=${GEMINI_PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      GEMINI_URL,
    ],
    { detached: true, stdio: 'ignore' }
  );
  child.unref();

  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    try {
      const res = await fetch(`${endpoint}/json/version`);
      if (res.ok) return endpoint;
    } catch (_) {}
  }
  throw new Error('启动独立 Chrome 调试端口 9222 失败。');
}

function readClipboardText() {
  try {
    return execSync(
      'powershell -NoProfile -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw"',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
  } catch (_) {
    return '';
  }
}

async function requestGeminiWeb(prompt, requiredMarker = '"content"') {
  const endpoint = await ensureDedicatedChrome();
  const browser = await chromium.connectOverCDP(endpoint);
  let page = null;

  try {
    const context = browser.contexts()[0];
    page = await context.newPage();
    await page.goto(GEMINI_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);

    if (page.url().includes('accounts.google.com')) {
      console.log('请在独立 Chrome 窗口中完成 Google 登录（最多等待 180 秒）...');
      await page.waitForURL((url) => !url.toString().includes('accounts.google.com'), { timeout: 180000 });
      await page.waitForTimeout(4000);
    }

    const selectors = ['div[contenteditable="true"]', '[role="textbox"]', 'rich-textarea div[contenteditable="true"]', 'textarea'];
    let inputBox = null;
    for (let round = 0; round < 8 && !inputBox; round++) {
      for (const sel of selectors) {
        const loc = page.locator(sel).last();
        if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
          inputBox = loc;
          break;
        }
      }
      if (!inputBox) await page.waitForTimeout(2000);
    }
    if (!inputBox) throw new Error('未找到网页版 Gemini 输入框。');

    await inputBox.click();
    await inputBox.fill(prompt).catch(async () => {
      await page.keyboard.insertText(prompt);
    });
    await page.waitForTimeout(600);

    const sendBtn = page.locator('button[aria-label*="Send"], button[aria-label*="发送"], button[aria-label*="Submit"]').last();
    if ((await sendBtn.count()) > 0 && (await sendBtn.isEnabled().catch(() => false))) {
      await sendBtn.click();
    } else {
      await page.keyboard.press('Enter');
    }

    console.log('[网页版 Gemini] 提示词已发送，等待生成（约 30~120 秒）...');
    await page.waitForTimeout(15000);

    const startTime = Date.now();
    let lastCodeText = '';
    let stableRounds = 0;

    while (Date.now() - startTime < 240000) {
      await page.waitForTimeout(3000);
      let currentCodeText = '';
      const codeCount = await page.locator('pre code, code').count();
      if (codeCount > 0) {
        currentCodeText = (await page.locator('pre code, code').nth(codeCount - 1).innerText().catch(() => '')).trim();
      }
      if (!currentCodeText) {
        const bodyText = (await page.locator('body').innerText().catch(() => '')).trim();
        if (bodyText.includes(requiredMarker)) currentCodeText = bodyText;
      }
      if (currentCodeText.length > 300 && currentCodeText === lastCodeText) {
        stableRounds += 1;
        if (stableRounds >= 3) break;
      } else {
        lastCodeText = currentCodeText;
        stableRounds = 0;
      }
    }

    const copyBtn = page.locator('button[aria-label*="Copy"], button[aria-label*="复制"]').last();
    if ((await copyBtn.count()) > 0 && (await copyBtn.isVisible().catch(() => false))) {
      await copyBtn.click().catch(() => {});
      await page.waitForTimeout(500);
      const clipText = readClipboardText();
      if (clipText && clipText.includes(requiredMarker)) return clipText;
    }
    if (lastCodeText && lastCodeText.includes(requiredMarker)) return lastCodeText;
    throw new Error('未能从网页版 Gemini 提取到有效 JSON。');
  } finally {
    if (page) await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

function extractJsonObject(rawText) {
  let cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  return JSON.parse(cleaned);
}

function buildPrompt({ nextId, slug, presetTitle, existingTitles }) {
  const targetTopicInstruction = presetTitle
    ? `Target working title/topic: "${presetTitle}". Optimize this title so core SEO keywords appear at the very beginning.`
    : `Choose a high-intent B2B commercial/utility solar PV or LiFePO4 battery storage topic for ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier) avoiding: ${JSON.stringify(existingTitles.slice(-25))}. Place core keywords at the very beginning.`;

  return `
You are a senior solar photovoltaic (PV) engineer and B2B technical content strategist writing for ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier).
Write a comprehensive, ~1,500-word English blog post for "${slug}.md" (id: ${nextId}).

${targetTopicInstruction}

STRICT REQUIREMENTS:
1. GEO Optimization: Answer-first opening paragraph with verified PV specs, plus structured Markdown comparison tables (wafer formats, efficiency %, temperature coefficient, mechanical load, BOS impacts, or LiFePO4 cycle specs).
2. Internal Planning Only: Plan outline silently; DO NOT include the outline in output.
3. Clean Formatting:
   - Strictly NO citations ([1], [2], footnotes, source tags).
   - NO H1 (#) anywhere in "content".
   - Do NOT start "content" with an H2 (##); begin with an answer-first opening paragraph, then use H2 (##) and short H3 (###) headings. NO H4 (####).
   - No mathematical equations or formulas.
4. Natural Human Engineering Tone: FORBIDDEN phrases: "ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion".
5. Single 16:9 Cover Image Prompt: Include clean industrial branding such as "HOMESUN" where natural. Do NOT embed images in "content".

CRITICAL OUTPUT RULE:
Output ONLY a single valid JSON code block (\`\`\`json ... \`\`\`) with NO extra text:
{
  "title": "Optimized title with core keywords at the very beginning",
  "summary": "Concise 2-sentence GEO summary under 220 characters",
  "seoTitle": "Optimized title - Homesun: China Solar Panels Supplier",
  "description": "Concise 2-sentence SEO description",
  "keywords": "Core SEO keyword phrase",
  "imagePrompt": "Detailed English 16:9 cover image prompt...",
  "content": "Full ~1500-word Markdown body starting with an opening paragraph (NOT H2), followed by ## and ### headings and Markdown tables"
}
`.trim();
}

function pushToGitHub(slug) {
  try {
    console.log('[Git] 正在提交并推送到 GitHub...');
    execSync('git add .', { stdio: 'inherit' });
    const status = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
    if (status) execSync(`git commit -m "chore(blog): auto publish ${slug}"`, { stdio: 'inherit' });
    execSync('git pull --rebase', { stdio: 'inherit' });
    execSync('git push', { stdio: 'inherit' });
    console.log('[Git] 推送成功！');
  } catch (err) {
    console.error('[Git] 自动推送失败，可稍后手动推送：', err.message);
  }
}

async function main() {
  const placeholderSourcePath = findRealPlaceholderFile();
  normalizeAndRepairImages(placeholderSourcePath);

  let titlesData = fs.existsSync(TITLES_FILE) ? JSON.parse(fs.readFileSync(TITLES_FILE, 'utf8') || '[]') : [];
  const nextId = getNextArticleId(titlesData);
  const slug = `news-${nextId}`;
  const mdFilename = `${slug}.md`;
  const mdFilePath = path.join(NEWS_DIR, mdFilename);
  if (fs.existsSync(mdFilePath)) throw new Error(`目标文件 ${mdFilename} 已存在，中止发布！`);

  const pendingIndex = titlesData.findIndex(isTaskPending);
  const presetTitle =
    pendingIndex !== -1
      ? (titlesData[pendingIndex].title || titlesData[pendingIndex].topicHint || titlesData[pendingIndex].topic || '').trim()
      : '';
  const existingTitles = titlesData.filter((i) => !isTaskPending(i) && i.title).map((i) => i.title);

  console.log(`[准备生成] ${SITE_DOMAIN} | ${slug} | 标题: ${presetTitle || '自动选题'}`);
  const prompt = buildPrompt({ nextId, slug, presetTitle, existingTitles });

  let parsed = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      console.log(`[网页版 Gemini] 第 ${attempt}/2 次尝试...`);
      const rawText = await requestGeminiWeb(prompt, '"content"');
      const obj = extractJsonObject(rawText);
      if (!obj.title || !obj.content || obj.content.trim().length < 500) {
        throw new Error('JSON 缺少 title/content 或正文过短');
      }
      if (String(obj.title).toLowerCase().includes('optimized title with core keywords')) {
        throw new Error('检测到模板占位词');
      }
      parsed = obj;
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
    }
  }
  if (!parsed) throw new Error('网页版 Gemini 生成失败，终止发布。');

  const rawTitle = repairCorruptedSymbols(parsed.title.trim());
  const suffix = 'Homesun: China Solar Panels Supplier';
  const rawSeoTitle = repairCorruptedSymbols((parsed.seoTitle || '').trim());
  const finalSeoTitle = rawSeoTitle.includes(suffix) ? rawSeoTitle : `${rawTitle} - ${suffix}`;
  const finalSummary = repairCorruptedSymbols((parsed.summary || parsed.description || rawTitle).replace(/\s+/g, ' ').trim());
  const finalDesc = repairCorruptedSymbols((parsed.description || finalSummary).replace(/\s+/g, ' ').trim());
  const finalKeywords = repairCorruptedSymbols((parsed.keywords || rawTitle).trim());
  const imagePrompt = repairCorruptedSymbols((parsed.imagePrompt || `Industrial 16:9 solar PV photography for ${rawTitle}, HOMESUN branding`).replace(/\s+/g, ' ').trim());
  const cleanBody = repairCorruptedSymbols(sanitizeMarkdownBody(parsed.content));

  const imageFilename = buildKeywordImageFilename(rawTitle, finalKeywords, nextId);
  let imageWebPath;
  let imageSourceLabel;
  try {
    imageWebPath = await generateImageViaPhantom(imagePrompt, IMAGES_DIR, imageFilename);
    imageSourceLabel = `phantom-canvas (${PHANTOM_API})`;
  } catch (phantomErr) {
    console.warn(`[Phantom 跳过/降级] ${phantomErr.message}，使用本地占位图...`);
    imageWebPath = createCoverFromPlaceholder(placeholderSourcePath, imageFilename);
    imageSourceLabel = 'placeholder-fallback';
  }

  const finalBodyContent = injectImageIntoMarkdownBody(cleanBody, imageWebPath, rawTitle);
  const beijingDate = getBeijingTimestamp();
  const usedModel = 'gemini-web-account';

  const markdownOutput = [
    '---',
    `id: ${nextId}`,
    'type: "news"',
    `title: ${JSON.stringify(rawTitle)}`,
    `date: "${beijingDate}"`,
    `image: "${imageWebPath}"`,
    `summary: ${JSON.stringify(finalSummary)}`,
    `seoTitle: ${JSON.stringify(finalSeoTitle)}`,
    `description: ${JSON.stringify(finalDesc)}`,
    `keywords: ${JSON.stringify(finalKeywords)}`,
    '---',
    '',
    finalBodyContent,
    '',
  ].join('\n');

  fs.writeFileSync(mdFilePath, markdownOutput, 'utf8');
  console.log(`[博文已保存] ${mdFilePath}`);

  const updatedRecord = {
    id: nextId,
    title: rawTitle,
    slug,
    image: imageWebPath,
    published: true,
    model: usedModel,
    date: beijingDate,
  };
  if (pendingIndex !== -1) titlesData[pendingIndex] = updatedRecord;
  else titlesData.push(updatedRecord);
  fs.writeFileSync(TITLES_FILE, JSON.stringify(titlesData, null, 2) + '\n', 'utf8');

  if (!fs.existsSync(IMAGE_PROMPTS_FILE)) {
    fs.writeFileSync(IMAGE_PROMPTS_FILE, '# Cover Image Prompts (16:9) - www.hssolar.com\n\n', 'utf8');
  }
  const promptLogEntry = `## ${slug} | ${rawTitle}
- **Target URL**: ${SITE_DOMAIN}/news/${slug}
- **Slug**: \`${slug}\` (\`${mdFilename}\`)
- **Image Filename**: \`${imageFilename}\`
- **Image Path**: \`public${imageWebPath}\`
- **Image Source**: \`${imageSourceLabel}\`
- **Generated By Model**: \`${usedModel}\`
- **Created At (CST)**: ${beijingDate}
- **16:9 English Prompt**:
\`\`\`text
${imagePrompt}
\`\`\`

---

`;
  fs.appendFileSync(IMAGE_PROMPTS_FILE, promptLogEntry, 'utf8');

  if (AUTO_GIT_PUSH) pushToGitHub(slug);
}

main().catch((error) => {
  console.error('[执行失败]', error);
  process.exit(1);
});
