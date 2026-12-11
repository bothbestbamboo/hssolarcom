import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

// ==================== 基础配置 ====================
const SITE_DOMAIN = "https://www.hssolar.com";
const START_AFTER_ID = 84; // 已发到84篇，从85篇开始自动递增
const MIN_VALID_IMAGE_BYTES = 5 * 1024; // 真实图片最小体积阈值 (5KB)，彻底杜绝1x1空白图

const PHANTOM_API = process.env.PHANTOM_API_URL || "http://localhost:8420";
const PHANTOM_POLL_INTERVAL_MS = 3000;
const PHANTOM_MAX_POLLS = 100; // 最多轮询约 5 分钟

const NEWS_DIR = path.resolve("src/content/news");
const IMAGES_DIR = path.resolve("public/Uploads/images/2026");
const TITLES_FILE = path.resolve("scripts/titles.json");
const IMAGE_PROMPTS_FILE = path.resolve("scripts/image-prompts.md");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";

// 模型优先级配置：每个模型内置 3 次网络/接口异常重试
const MODEL_CHAIN = [
  { provider: "gemini", model: "gemini-4-hydrogen", retries: 3 },
  { provider: "gemini", model: "gemini-3.8-flash", retries: 3 },
  { provider: "deepseek", model: "deepseek-flash", retries: 3 },
];

// 英文停用词表（用于从标题提取干净的 SEO 图片文件名关键词）
const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "for", "nor", "on", "at", "to", "from",
  "by", "in", "of", "with", "as", "is", "are", "was", "were", "be", "been",
  "do", "does", "did", "what", "which", "who", "whom", "whose", "why", "how",
  "when", "where", "that", "this", "these", "those", "it", "its", "they",
  "them", "their", "can", "could", "will", "would", "should", "may", "might",
  "actually", "really", "makes", "make", "more", "most", "into", "about"
]);

// ==================== 工具函数 ====================
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getBeijingTimestamp() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

function ensureDirectories() {
  fs.mkdirSync(NEWS_DIR, { recursive: true });
  fs.mkdirSync(IMAGES_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(TITLES_FILE), { recursive: true });
}

// 递归查找全仓库中真实的 placeholder.jpg / placeholder.JPG（必须 > 5KB）
function findRealPlaceholderFile() {
  const priorityPaths = [
    path.join(IMAGES_DIR, "placeholder.jpg"),
    path.join(IMAGES_DIR, "placeholder.JPG"),
    path.join(IMAGES_DIR, "placeholder.jpeg"),
    path.resolve("public/uploads/images/2026/placeholder.jpg"),
    path.resolve("public/Public/Uploads/images/2026/placeholder.jpg"),
  ];

  for (const p of priorityPaths) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      const size = fs.statSync(p).size;
      if (size >= MIN_VALID_IMAGE_BYTES) {
        return p;
      }
    }
  }

  // 全仓库递归扫描 placeholder.jpg / .JPG
  const skipDirs = new Set([".git", "node_modules", ".astro", "dist", ".vercel"]);
  function walk(dir) {
    if (!fs.existsSync(dir)) return null;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (skipDirs.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = walk(fullPath);
        if (found) return found;
      } else if (/^placeholder\.jpe?g$/i.test(entry.name)) {
        const size = fs.statSync(fullPath).size;
        if (size >= MIN_VALID_IMAGE_BYTES) {
          return fullPath;
        }
      }
    }
    return null;
  }

  const scannedPlaceholder = walk(process.cwd());
  if (scannedPlaceholder) return scannedPlaceholder;

  // 若确实找不到名为 placeholder 的文件，则借用 2026 目录下体积最大的真实 .jpg 照片 (> 10KB)
  if (fs.existsSync(IMAGES_DIR)) {
    const validJpgs = fs
      .readdirSync(IMAGES_DIR)
      .filter((f) => /\.jpe?g$/i.test(f))
      .map((f) => {
        const full = path.join(IMAGES_DIR, f);
        return { full, size: fs.statSync(full).size };
      })
      .filter((item) => item.size >= 10 * 1024)
      .sort((a, b) => b.size - a.size);

    if (validJpgs.length > 0) {
      return validJpgs[0].full;
    }
  }

  return null;
}

// 兼容 .jpg / .JPG，并自动用真实 placeholder.jpg 修复历史遗留的 <5KB 空白图片
function normalizeAndRepairImages(placeholderSourcePath) {
  if (!fs.existsSync(IMAGES_DIR)) return;
  const files = fs.readdirSync(IMAGES_DIR);

  for (const file of files) {
    const fullPath = path.join(IMAGES_DIR, file);
    if (!fs.statSync(fullPath).isFile()) continue;

    // 1. 统一将手工上传的大写 .JPG 重命名为小写 .jpg（保留 placeholder.JPG 原名）
    if (/\.JPG$/.test(file) && !/^placeholder\.JPG$/.test(file)) {
      const lowerName = file.replace(/\.JPG$/, ".jpg");
      const lowerPath = path.join(IMAGES_DIR, lowerName);
      if (!fs.existsSync(lowerPath)) {
        fs.renameSync(fullPath, lowerPath);
        console.log(`[图片大小写规范] 已将 ${file} 重命名为 ${lowerName}`);
      }
    }
  }

  // 2. 巡检并修复任何小于 5KB 的空白损坏图片（如之前生成的空白 news-85.jpg）
  if (placeholderSourcePath) {
    const refreshedFiles = fs.readdirSync(IMAGES_DIR);
    for (const file of refreshedFiles) {
      if (!/\.jpe?g$/i.test(file) || /^placeholder\./i.test(file)) continue;
      const fullPath = path.join(IMAGES_DIR, file);
      const size = fs.statSync(fullPath).size;
      if (size < MIN_VALID_IMAGE_BYTES) {
        fs.copyFileSync(placeholderSourcePath, fullPath);
        console.log(
          `[空白图自动修复] 检测到 ${file} 仅 ${size} 字节（空白图），已用 ${path.basename(
            placeholderSourcePath
          )} 覆盖修复！`
        );
      }
    }
  }
}

// 根据博文标题生成带核心关键词的 .jpg 文件名（如 lithium-iron-phosphate-lfp-batteries-solar.jpg）
function buildKeywordImageFilename(title, keywords, articleId) {
  const cleanSource = `${title} ${keywords || ""}`
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ");

  const rawWords = cleanSource.split(/[\s-]+/).filter(Boolean);
  const meaningfulWords = [];
  for (const w of rawWords) {
    if (STOP_WORDS.has(w) || w.length < 2) continue;
    if (!meaningfulWords.includes(w)) {
      meaningfulWords.push(w);
    }
    if (meaningfulWords.length >= 6) break;
  }

  let baseSlug = meaningfulWords.join("-");
  if (!baseSlug || baseSlug.length < 6) {
    baseSlug = `homesun-solar-news-${articleId}`;
  }

  let filename = `${baseSlug}.jpg`;
  if (fs.existsSync(path.join(IMAGES_DIR, filename))) {
    filename = `${baseSlug}-${articleId}.jpg`;
  }
  return filename;
}

// 通过 phantom-canvas HTTP 服务生成图片并保存到 outputDir
async function generateImageViaPhantom(prompt, outputDir, targetFilename) {
  const baseUrl = PHANTOM_API.replace(/\/+$/, "");

  // 1. 提交生成任务
  const submitRes = await fetch(`${baseUrl}/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, type: "image" }),
    signal: AbortSignal.timeout(30000),
  });
  if (!submitRes.ok) {
    throw new Error(`提交任务失败: ${submitRes.status}`);
  }

  const submitData = await submitRes.json();
  const taskId = submitData?.task_id;
  if (!taskId) {
    throw new Error("提交任务成功但未返回 task_id");
  }

  console.log(`[Phantom 任务已创建] task_id=${taskId}`);

  // 2. 轮询任务状态（phantom-canvas 为串行队列，带最大次数和超时保护）
  let imageUrl = null;
  for (let i = 0; i < PHANTOM_MAX_POLLS; i++) {
    await sleep(PHANTOM_POLL_INTERVAL_MS);

    const statusRes = await fetch(`${baseUrl}/task/${taskId}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!statusRes.ok) {
      throw new Error(`查询任务状态失败: ${statusRes.status}`);
    }

    const data = await statusRes.json();
    const status = data?.status;

    if (status === "completed") {
      imageUrl = data?.images?.[0]?.url || null;
      if (!imageUrl) {
        throw new Error(`任务 ${taskId} 已完成但未返回图片地址`);
      }
      break;
    }

    if (status === "failed" || status === "error" || status === "cancelled") {
      throw new Error(`图片生成失败（状态: ${status}），任务 ID: ${taskId}`);
    }
  }

  if (!imageUrl) {
    throw new Error(`轮询超时（已等待 ${PHANTOM_MAX_POLLS * (PHANTOM_POLL_INTERVAL_MS / 1000)} 秒），任务 ID: ${taskId}`);
  }

  // 3. 下载图片到目标目录
  const fullImageUrl = /^https?:\/\//i.test(imageUrl)
    ? imageUrl
    : `${baseUrl}${imageUrl.startsWith("/") ? "" : "/"}${imageUrl}`;

  const imageRes = await fetch(fullImageUrl, {
    signal: AbortSignal.timeout(60000),
  });
  if (!imageRes.ok) {
    throw new Error(`下载生成图片失败: ${imageRes.status}`);
  }

  const buffer = Buffer.from(await imageRes.arrayBuffer());
  if (buffer.length < MIN_VALID_IMAGE_BYTES) {
    throw new Error(`下载图片体积过小（${buffer.length} bytes），疑似空白或损坏图片`);
  }

  await fsp.mkdir(outputDir, { recursive: true });
  const localPath = path.join(outputDir, targetFilename);
  await fsp.writeFile(localPath, buffer);

  console.log(
    `[Phantom 封面就绪] 已保存 ${localPath} (${Math.round(buffer.length / 1024)} KB)`
  );
  return `/Uploads/images/2026/${targetFilename}`;
}

// 复制真实 placeholder.jpg 到目标关键词图片路径，并强制验证文件非空（兜底用）
function createCoverFromPlaceholder(placeholderSourcePath, targetFilename) {
  if (!placeholderSourcePath || !fs.existsSync(placeholderSourcePath)) {
    throw new Error(
      `严重错误：未在仓库中找到有效的 placeholder.jpg（要求大于 5KB），已中止发布以防止产生空白封面！`
    );
  }

  const targetPath = path.join(IMAGES_DIR, targetFilename);
  fs.copyFileSync(placeholderSourcePath, targetPath);

  const copiedSize = fs.existsSync(targetPath) ? fs.statSync(targetPath).size : 0;
  if (copiedSize < MIN_VALID_IMAGE_BYTES) {
    throw new Error(
      `严重错误：复制后的封面图 ${targetFilename} 体积异常（${copiedSize} bytes），已中止发布！`
    );
  }

  console.log(
    `[占位封面就绪] 已复制 ${placeholderSourcePath} -> public/Uploads/images/2026/${targetFilename} (${Math.round(
      copiedSize / 1024
    )} KB)`
  );
  return `/Uploads/images/2026/${targetFilename}`;
}

// 在博文正文中插入封面图（放在首个 ## 标题之后；若无 ## 则放在开头）
function injectImageIntoMarkdownBody(markdownBody, imageWebPath, altText) {
  const safeAlt = String(altText || "Solar PV Engineering").replace(/"/g, "").trim();
  const imgSnippet = `![${safeAlt}](${imageWebPath})`;

  if (markdownBody.includes(imageWebPath)) {
    return markdownBody;
  }

  const firstH2Match = markdownBody.match(/^##\s+.*$/m);
  if (firstH2Match && typeof firstH2Match.index === "number") {
    const insertPos = firstH2Match.index + firstH2Match[0].length;
    return (
      markdownBody.slice(0, insertPos) +
      `\n\n${imgSnippet}` +
      markdownBody.slice(insertPos)
    );
  }

  return `${imgSnippet}\n\n${markdownBody}`;
}

// 计算下一篇文章编号（自动扫描现有最大编号，确保不覆盖）
function getNextArticleId(titlesData) {
  let maxId = START_AFTER_ID;

  if (fs.existsSync(NEWS_DIR)) {
    const mdFiles = fs.readdirSync(NEWS_DIR);
    for (const file of mdFiles) {
      const match = file.match(/^news-(\d+)\.md$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxId) maxId = num;
      }
    }
  }

  for (const item of titlesData) {
    if (typeof item.id === "number" && item.id > maxId) {
      maxId = item.id;
    }
    if (typeof item.slug === "string") {
      const match = item.slug.match(/^news-(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxId) maxId = num;
      }
    }
  }

  return maxId + 1;
}

// ==================== 提示词构造 ====================
function buildPrompt({ nextId, slug, presetTitle, existingTitles }) {
  const isFirstTargetPost = nextId === 85 && !presetTitle;
  const targetTopicInstruction = presetTitle
    ? `Target working title/topic: "${presetTitle}". Optimize this title so the core SEO keywords appear at the very beginning.`
    : isFirstTargetPost
    ? `Target working title/topic: "Do Bigger Solar Panels Mean More Power?". Optimize this title so the core SEO keywords appear at the very beginning.`
    : `Choose a high-intent B2B commercial and utility-scale solar PV topic relevant to ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier) that does NOT duplicate any of these already published titles: ${JSON.stringify(
        existingTitles
      )}. Place the core keywords at the very beginning of the optimized title.`;

  return `You are a senior solar photovoltaic (PV) engineer and B2B technical content strategist writing for ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier).

Write a comprehensive, publication-ready English blog post of approximately 1,500 words for article file "${slug}.md" (id: ${nextId}).

${targetTopicInstruction}

STRICT CONTENT & GEO REQUIREMENTS:
1. GEO Optimization (Generative Engine Optimization):
   - Use an answer-first / conclusion-first structure: open the very first paragraph with a clear, direct, data-backed technical answer before unpacking the engineering details.
   - Use clear facts and structured Markdown comparison tables comparing verified PV module or system specifications (such as 182mm M10 vs. 210mm G12 wafer formats, module dimensions, wattage classes, efficiency ratings, voltage/current parameters, mechanical load ratings, or Balance of System impacts).
2. Internal Planning Only:
   - Plan a logical outline internally before writing, then output ONLY the finished article body. Do NOT include the outline in your output.
3. Clean Formatting:
   - Strictly NO citations or reference markers anywhere in the text (no [1], [2], footnotes, or source tags).
   - Do NOT put an H1 heading (# Title) anywhere in the Markdown body.
   - Do NOT start the first line of the Markdown body with an H2 heading (##); always begin the body with an introductory/answer-first paragraph before introducing the first H2 (##) section, and use H2 (##) and H3 (###) for subsequent sections.
   - Do NOT include mathematical equations or formulas in the content.
4. Natural Human Engineering Tone (Zero AI Clichés):
   - Write with crisp, authoritative, natural engineering prose, varied sentence rhythm, concrete technical details, and high information density.
   - BANNED words and phrases (must NOT appear anywhere): "ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion".
5. Frontmatter Metadata & 16:9 Cover Image Prompt:
   - Prepare Frontmatter fields matching this schema:
     - id: ${nextId}
     - type: "news"
     - title: Optimized English title with core keywords at the very beginning
     - summary: Concise 2-sentence GEO summary (under 220 characters)
     - seoTitle: "<title> - Homesun: China Solar Panels Supplier"
     - description: Same clean SEO description as summary
     - keywords: Primary SEO keyword phrase
   - Provide ONE detailed English image generation prompt (16:9 widescreen aspect ratio) tailored to this article's content. The prompt may include clean industrial branding text or logo placement such as "HOMESUN" on solar module framing or architectural signage.

OUTPUT FORMAT:
Return ONLY a valid JSON object (no markdown fences, no commentary outside JSON) with this exact structure:
{
  "title": "Optimized title with core keywords at the very beginning",
  "summary": "Concise 2-sentence summary",
  "seoTitle": "Optimized title - Homesun: China Solar Panels Supplier",
  "description": "Concise 2-sentence SEO description",
  "keywords": "Core SEO keyword phrase",
  "imagePrompt": "Detailed English 16:9 cover image prompt...",
  "content": "Full ~1500-word Markdown article body starting with an introductory paragraph (NOT an H2 heading), followed by ## and ### headings, Markdown tables, and clean paragraphs without H1 or citations."
}`;
}

// 调用 Gemini API（主力模型 gemini-4-hydrogen 与兜底模型 gemini-3.8-flash 均显式开启 HIGH 思考等级）
async function callGemini(model, prompt) {
  if (!GEMINI_API_KEY) {
    throw new Error("缺少环境变量 GEMINI_API_KEY");
  }

  const generationConfig = {
    temperature: 0.7,
    maxOutputTokens: 16384,
  };

  if (model === "gemini-4-hydrogen" || model === "gemini-3.8-flash") {
    generationConfig.thinkingConfig = {
      thinkingLevel: "HIGH",
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": GEMINI_API_KEY,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig,
    }),
    signal: AbortSignal.timeout(120000),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text || "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini 返回内容为空");
  }
  return text;
}

async function callDeepSeek(model, prompt) {
  if (!DEEPSEEK_API_KEY) {
    throw new Error("缺少环境变量 DEEPSEEK_API_KEY");
  }

  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            "You are a senior solar PV engineer and technical writer. Always output valid JSON only.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.65,
      max_tokens: 8192,
      response_format: { type: "json_object" },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`DeepSeek HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error("DeepSeek 返回内容为空");
  }
  return text;
}

function parseAndSanitizeResult(rawText) {
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const sanitizedControlChars = cleaned.replace(
      /"(?:\\.|[^"\\])*"/gs,
      (match) => match.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t")
    );
    parsed = JSON.parse(sanitizedControlChars);
  }

  if (!parsed.title || !parsed.content || !parsed.imagePrompt) {
    throw new Error("JSON 缺少必要字段 (title / content / imagePrompt)");
  }

  let body = String(parsed.content).trim();
  body = body.replace(/^#\s+.*$/gm, "").trim();
  body = body.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, "");

  const rawTitle = String(parsed.title).trim();
  const cleanTitle = rawTitle.replace(/"/g, '\\"');
  const rawSeoTitle = String(parsed.seoTitle || "").trim();
  const suffix = "Homesun: China Solar Panels Supplier";
  const finalSeoTitle = rawSeoTitle.includes(suffix)
    ? rawSeoTitle.replace(/"/g, '\\"')
    : `${cleanTitle} - ${suffix}`;

  return {
    rawTitle,
    title: cleanTitle,
    summary: String(parsed.summary || parsed.description || "")
      .replace(/\s+/g, " ")
      .replace(/"/g, '\\"')
      .trim(),
    seoTitle: finalSeoTitle,
    description: String(parsed.description || parsed.summary || "")
      .replace(/\s+/g, " ")
      .replace(/"/g, '\\"')
      .trim(),
    keywords: String(parsed.keywords || rawTitle)
      .replace(/"/g, '\\"')
      .trim(),
    imagePrompt: String(parsed.imagePrompt).replace(/\s+/g, " ").trim(),
    content: body,
  };
}

async function generateWithFallback(prompt) {
  for (const entry of MODEL_CHAIN) {
    for (let attempt = 1; attempt <= entry.retries; attempt++) {
      try {
        console.log(
          `[模型调用] 正在尝试 ${entry.model} (第 ${attempt}/${entry.retries} 次)...`
        );
        const raw =
          entry.provider === "gemini"
            ? await callGemini(entry.model, prompt)
            : await callDeepSeek(entry.model, prompt);

        const structured = parseAndSanitizeResult(raw);
        console.log(`[模型成功] ${entry.model} 生成并通过校验！`);
        return { structured, usedModel: entry.model };
      } catch (err) {
        console.warn(
          `[调用失败] ${entry.model} 第 ${attempt} 次失败: ${err.message}`
        );
        if (attempt < entry.retries) {
          const waitMs = attempt * 4000;
          console.log(`[重试等待] ${waitMs / 1000} 秒后重试...`);
          await sleep(waitMs);
        }
      }
    }
    console.warn(`[模型切换] ${entry.model} 3次重试均失败，切换下一个备选模型...`);
  }

  throw new Error(
    "所有配置模型（gemini-4-hydrogen / gemini-3.8-flash / deepseek-flash）均调用失败！"
  );
}

// ==================== 主流程 ====================
async function main() {
  ensureDirectories();

  // 1. 优先锁定真实的 placeholder.jpg（必须 > 5KB），并自动修复任何历史空白图片
  const placeholderSourcePath = findRealPlaceholderFile();
  console.log(`[占位图源] ${placeholderSourcePath || "未找到"}`);
  normalizeAndRepairImages(placeholderSourcePath);

  // 2. 读取 titles.json 并确定下一篇文章编号
  let titlesData = [];
  if (fs.existsSync(TITLES_FILE)) {
    const rawTitles = fs.readFileSync(TITLES_FILE, "utf8").trim();
    if (rawTitles) {
      titlesData = JSON.parse(rawTitles);
    }
  }

  const nextId = getNextArticleId(titlesData);
  const slug = `news-${nextId}`;
  const mdFilename = `${slug}.md`;
  const mdFilePath = path.join(NEWS_DIR, mdFilename);

  if (fs.existsSync(mdFilePath)) {
    throw new Error(`安全中止：目标文件 ${mdFilename} 已存在，防止覆盖！`);
  }

  const pendingIndex = titlesData.findIndex((item) => item.published === false);
  const presetTitle =
    pendingIndex !== -1 && titlesData[pendingIndex].title
      ? titlesData[pendingIndex].title.trim()
      : "";

  const existingTitles = titlesData
    .filter((item) => item.published && item.title)
    .map((item) => item.title);

  // 3. 调用 AI 生成博文内容与标题
  const prompt = buildPrompt({
    nextId,
    slug,
    presetTitle,
    existingTitles,
  });

  const { structured, usedModel } = await generateWithFallback(prompt);

  // 4. 根据新博文标题提取关键词生成文件名，优先通过 phantom-canvas 生成，失败则回退到 placeholder.jpg
  const imageFilename = buildKeywordImageFilename(
    structured.rawTitle,
    structured.keywords,
    nextId
  );

  let imageWebPath;
  let imageSourceLabel;
  try {
    imageWebPath = await generateImageViaPhantom(
      structured.imagePrompt,
      IMAGES_DIR,
      imageFilename
    );
    imageSourceLabel = `phantom-canvas (${PHANTOM_API})`;
  } catch (phantomErr) {
    console.warn(
      `[Phantom 降级] 图片生成失败（${phantomErr.message}），回退使用占位图...`
    );
    imageWebPath = createCoverFromPlaceholder(
      placeholderSourcePath,
      imageFilename
    );
    imageSourceLabel = "placeholder-fallback";
  }

  const finalBodyContent = injectImageIntoMarkdownBody(
    structured.content,
    imageWebPath,
    structured.rawTitle
  );
  const beijingDate = getBeijingTimestamp();

  // 5. 写入博文 Markdown 文件
  const markdownOutput = `---
id: ${nextId}
type: "news"
title: "${structured.title}"
date: "${beijingDate}"
image: "${imageWebPath}"
summary: "${structured.summary}"
seoTitle: "${structured.seoTitle}"
description: "${structured.description}"
keywords: "${structured.keywords}"
---

${finalBodyContent}
`;

  fs.writeFileSync(mdFilePath, markdownOutput, "utf8");
  console.log(`[博文已保存] ${mdFilePath}`);

  // 6. 更新 scripts/titles.json（回填 title、slug、image、published、model）
  const updatedRecord = {
    id: nextId,
    title: structured.rawTitle,
    slug,
    image: imageWebPath,
    published: true,
    model: usedModel,
    date: beijingDate,
  };

  if (pendingIndex !== -1) {
    titlesData[pendingIndex] = updatedRecord;
  } else {
    titlesData.push(updatedRecord);
  }
  fs.writeFileSync(TITLES_FILE, JSON.stringify(titlesData, null, 2) + "\n", "utf8");
  console.log(`[记录已更新] ${TITLES_FILE} (生成模型: ${usedModel})`);

  // 7. 将 16:9 英文封面图提示词、带关键词的图片文件名、slug 完整保存到 scripts/image-prompts.md
  if (!fs.existsSync(IMAGE_PROMPTS_FILE)) {
    fs.writeFileSync(
      IMAGE_PROMPTS_FILE,
      "# Cover Image Prompts (16:9) - [www.hssolar.com](https://www.hssolar.com)\n\n",
      "utf8"
    );
  }

  const promptLogEntry = `## ${slug} | ${structured.rawTitle}
- **Target URL**: ${SITE_DOMAIN}/news/${slug}
- **Slug**: \`${slug}\` (\`${mdFilename}\`)
- **Image Filename**: \`${imageFilename}\`
- **Image Path**: \`public${imageWebPath}\`
- **Image Source**: \`${imageSourceLabel}\`
- **Generated By Model**: \`${usedModel}\`
- **Created At (CST)**: ${beijingDate}
- **16:9 English Prompt**:
\`\`\`text
${structured.imagePrompt}
\`\`\`

---

`;

  fs.appendFileSync(IMAGE_PROMPTS_FILE, promptLogEntry, "utf8");
  console.log(`[提示词已保存] ${IMAGE_PROMPTS_FILE}`);
}

main().catch((error) => {
  console.error("[执行失败]", error);
  process.exit(1);
});
