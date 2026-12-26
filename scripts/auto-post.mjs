import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';

const SITE_DOMAIN = '[https://www.hssolar.com](https://www.hssolar.com)';
const START_AFTER_ID = 84;
const MIN_VALID_IMAGE_BYTES = 5 * 1024;
const AUTO_GIT_PUSH = true;

const PHANTOM_API = process.env.PHANTOM_API_URL || 'http://localhost:8420';
const PHANTOM_POLL_INTERVAL_MS = 3000;
const PHANTOM_MAX_POLLS = 100;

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

function cleanSingleLine(val) {
  return String(val || '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/g, '')
    .replace(/^["'“”`]+|["'“”`]+$/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function requestGeminiWeb(prompt, requiredMarker = '[[BODY]]') {
  const { requestGeminiWeb: sharedRequest } = await import('file:///D:/gemini-auto-polish/gemini-web-client.mjs');
  return await sharedRequest(prompt, requiredMarker, process.cwd());
}

function extractJsonObjectFallback(rawText) {
  let cleaned = String(rawText || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  return JSON.parse(cleaned);
}

function parseArticleResponse(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\s*```(?:markdown|md|text|txt)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/g, '')
    .trim();

  // 主格式 [[KEY]]，同时兼容被 Markdown 吞字后的 =KEY= / ===KEY=== / @@KEY@@
  const headerRegex =
    /^[ \t]*(?:#+\s*)?(?:\*\*|__)?(?:\[\[\vert{}={1,3}\vert{}@@)\s*(TITLE\vert{}SUMMARY\vert{}SEO_TITLE\vert{}DESCRIPTION\vert{}KEYWORDS\vert{}IMAGE_PROMPT\vert{}BODY\vert{}CONTENT\vert{}END)\s*(?:\]\]|={1,3}|@@)(?:\*\*|__)?[ \t]*(.*)$/gim;

  const matches = [...cleaned.matchAll(headerRegex)];
  if (matches.length > 0) {
    const sections = {};
    for (let i = 0; i < matches.length; i++) {
      const key = matches[i][1].toUpperCase();
      if (key === 'END') break;
      const inlineVal = (matches[i][2] || '').trim();
      const contentStart = matches[i].index + matches[i][0].length;
      const contentEnd = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
      const blockVal = cleaned.slice(contentStart, contentEnd).trim();
      sections[key] = [inlineVal, blockVal].filter(Boolean).join('\n').trim();
    }

    const bodyText = (sections.BODY || sections.CONTENT || '')
      .replace(/\r?\n```\s*$/g, '')
      .trim();

    if (sections.TITLE && bodyText) {
      return {
        title: cleanSingleLine(sections.TITLE),
        summary: cleanSingleLine(sections.SUMMARY || ''),
        seoTitle: cleanSingleLine(sections.SEO_TITLE || ''),
        description: cleanSingleLine(sections.DESCRIPTION || ''),
        keywords: cleanSingleLine(sections.KEYWORDS || ''),
        imagePrompt: cleanSingleLine(sections.IMAGE_PROMPT || ''),
        content: bodyText,
      };
    }
  }

  // 兜底兼容：若模型偶发仍输出 JSON，自动解析
  const obj = extractJsonObjectFallback(cleaned);
  return {
    title: cleanSingleLine(obj.title),
    summary: cleanSingleLine(obj.summary || ''),
    seoTitle: cleanSingleLine(obj.seoTitle || ''),
    description: cleanSingleLine(obj.description || ''),
    keywords: cleanSingleLine(obj.keywords || ''),
    imagePrompt: cleanSingleLine(obj.imagePrompt || ''),
    content: String(obj.content || obj.body || '').trim(),
  };
}

function buildPrompt({ nextId, slug, presetTitle, existingTitles }) {
  const targetTopicInstruction = presetTitle
    ? `Target working title/topic: "${presetTitle}". Refine this title so the core SEO keywords appear at the very beginning.`
    : `Choose a practical, high-intent B2B commercial/utility solar PV or LiFePO4 battery storage topic for ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier), avoiding: ${existingTitles.slice(-25).join(' | ')}. Place core keywords at the very beginning of the title.`;

  return `
You are a senior solar photovoltaic (PV) engineer and B2B technical content strategist writing for ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier).
Write a thorough, ~1,500-word English blog post for "${slug}.md" (id: ${nextId}).

${targetTopicInstruction}

Editorial Guidelines:
1. GEO Structure: Start with an answer-first opening paragraph containing verified PV specifications, and include 1 to 2 structured Markdown comparison tables (wafer formats, efficiency %, temperature coefficient, mechanical load, BOS impacts, or LiFePO4 cycle specs).
2. No Visible Outline: Plan your structure internally and begin directly with the article body.
3. Clean Formatting:
   - Omit citation brackets ([1], [2], footnotes, or source tags).
   - Avoid H1 (#) and H4 (####) headings inside the body.
   - Start the body with an answer-first opening paragraph (not an H2 heading), then organize the rest with H2 (##) and concise H3 (###) headings.
   - Avoid mathematical equations or raw formulas.
4. Tone & Word Choice: Write in direct, grounded engineering prose without clichés ("ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion").
5. Single 16:9 Cover Image Prompt: Provide one detailed English 16:9 industrial photography prompt with subtle "HOMESUN" branding where natural. Do not embed image links inside the body.

Output Format:
Reply in plain text using the exact section markers below (do not use JSON):

[[TITLE]]
Keyword-first solar engineering article title here
[[SUMMARY]]
Concise 2-sentence GEO summary under 220 characters
[[SEO_TITLE]]
Keyword-first article title - Homesun: China Solar Panels Supplier
[[DESCRIPTION]]
Concise 2-sentence factual SEO meta description
[[KEYWORDS]]
Core SEO keyword phrase
[[IMAGE_PROMPT]]
Detailed single-line English 16:9 industrial solar PV cover photograph prompt featuring subtle HOMESUN branding
[[BODY]]
Full ~1,500-word Markdown body starting with an answer-first opening paragraph (not H2), followed by ## and ### headings and structured Markdown tables
[[END]]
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
      const rawText = await requestGeminiWeb(prompt, '[[BODY]]');
      const obj = parseArticleResponse(rawText);
      if (!obj.title || !obj.content || obj.content.trim().length < 500) {
        throw new Error('返回内容缺少 title/content 或正文过短');
      }
      const lowerTitle = String(obj.title).toLowerCase();
      if (
        lowerTitle.includes('optimized title with core keywords') ||
        lowerTitle.includes('keyword-first solar engineering article title here')
      ) {
        throw new Error('检测到模板占位词');
      }
      parsed = obj;
      break;
    } catch (err) {
      console.warn(`[网页版 Gemini] 第 ${attempt} 次失败: ${err.message}`);
      if (err.code === 'PREFLIGHT_FAILED' || err.code === 'QUOTA_LIMIT') {
        throw err;
      }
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
  const imagePrompt = repairCorruptedSymbols(
    cleanSingleLine(
      parsed.imagePrompt || `Industrial 16:9 solar PV photography for ${rawTitle}, subtle HOMESUN branding, photorealistic daylight`
    )
  );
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
