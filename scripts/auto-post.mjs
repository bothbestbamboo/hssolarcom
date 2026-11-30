import fs from "node:fs";
import path from "node:path";

// ==================== 基础配置 ====================
const SITE_DOMAIN = "https://www.hssolar.com";
const START_AFTER_ID = 84; // 已发到84篇，下一篇从85开始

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

// 合法的最小 1x1 像素 JPEG 二进制（仅作极端兜底，确保文件有效且永不报错）
const MINIMAL_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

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

// 兼容 .jpg / .JPG：巡检并将手工上传的大写 .JPG 统一规范为小写 .jpg，避免生产环境 404
function normalizeExistingImages() {
  if (!fs.existsSync(IMAGES_DIR)) return;
  const files = fs.readdirSync(IMAGES_DIR);
  for (const file of files) {
    if (/^news-\d+\.JPG\$/.test(file)) {
      const lowerName = file.replace(/\.JPG\$/, ".jpg");
      const oldPath = path.join(IMAGES_DIR, file);
      const newPath = path.join(IMAGES_DIR, lowerName);
      if (!fs.existsSync(newPath)) {
        fs.renameSync(oldPath, newPath);
        console.log(`[图片规范化] 已将 ${file} 重命名为 ${lowerName}`);
      }
    }
  }
}

// 四级兜底准备封面占位图（兼容 placeholder.jpg / placeholder.JPG，绝不报错中断）
function preparePlaceholderImage(slug) {
  const targetFilename = `${slug}.jpg`;
  const targetPath = path.join(IMAGES_DIR, targetFilename);
  const webPath = `/Uploads/images/2026/${targetFilename}`;

  if (fs.existsSync(targetPath)) {
    console.log(`[图片] 目标封面已存在: ${targetFilename}`);
    return webPath;
  }

  const files = fs.existsSync(IMAGES_DIR) ? fs.readdirSync(IMAGES_DIR) : [];
  console.log(`[图片诊断] 当前 ${IMAGES_DIR} 文件列表:`, files);

  // 第 1 级：优先查找同目录下的 placeholder.jpg / placeholder.JPG / placeholder.jpeg / placeholder.png
  const exactPlaceholder = files.find((f) =>
    /^placeholder\.(jpe?g|png|webp)\$/i.test(f)
  );
  if (exactPlaceholder) {
    fs.copyFileSync(path.join(IMAGES_DIR, exactPlaceholder), targetPath);
    console.log(`[图片] 已使用 ${exactPlaceholder} 生成占位封面: ${targetFilename}`);
    return webPath;
  }

  // 第 2 级：兼容查找 public 下任意子目录（如大小写差异目录）中的 placeholder 图片
  const candidateDirs = [
    path.resolve("public/uploads/images/2026"),
    path.resolve("public/Public/Uploads/images/2026"),
    path.resolve("public"),
  ];
  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;
    const subFiles = fs.readdirSync(dir);
    const found = subFiles.find((f) =>
      /^placeholder\.(jpe?g|png|webp)\$/i.test(f)
    );
    if (found && fs.statSync(path.join(dir, found)).isFile()) {
      fs.copyFileSync(path.join(dir, found), targetPath);
      console.log(`[图片] 已从 ${dir}/${found} 复制占位封面: ${targetFilename}`);
      return webPath;
    }
  }

  // 第 3 级：自动借用 2026 目录下任意一张已有 .jpg/.JPG 图片作为临时占位图
  const fallbackJpg = files.find((f) => /\.jpe?g\$/i.test(f));
  if (fallbackJpg) {
    fs.copyFileSync(path.join(IMAGES_DIR, fallbackJpg), targetPath);
    console.log(
      `[图片] 未检测到 placeholder.jpg，已自动借用同目录 ${fallbackJpg} 作为 ${targetFilename} 临时占位`
    );
    return webPath;
  }

  // 第 4 级：极端兜底，直接写入合法占位 JPEG 文件，保证工作流 100% 顺利完成
  fs.writeFileSync(targetPath, Buffer.from(MINIMAL_JPEG_BASE64, "base64"));
  console.log(
    `[图片] 已自动创建默认占位文件 ${targetFilename}，后续在本地替换同名文件即可`
  );
  return webPath;
}

// 计算下一篇文章编号（确保从 85 开始递增）
function getNextArticleId(titlesData) {
  let maxId = START_AFTER_ID;

  if (fs.existsSync(NEWS_DIR)) {
    const mdFiles = fs.readdirSync(NEWS_DIR);
    for (const file of mdFiles) {
      const match = file.match(/^news-(\d+)\.md\$/i);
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
      const match = item.slug.match(/^news-(\d+)\$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxId) maxId = num;
      }
    }
  }

  return maxId + 1;
}

// ==================== 提示词构造 ====================
function buildPrompt({ nextId, slug, imageWebPath, presetTitle, existingTitles }) {
  const isFirstTargetPost = nextId === 85 && !presetTitle;
  const targetTopicInstruction = presetTitle
    ? `Target working title/topic: "${presetTitle}". Optimize this title so the core SEO keywords appear at the very beginning.`
    : isFirstTargetPost
    ? `Target working title/topic: "Do Bigger Solar Panels Mean More Power?". Optimize this title so the core SEO keywords appear at the very beginning (for example: "Bigger Solar Panels and Power Output: Do Larger PV Modules Produce More Electricity?").`
    : `Choose a high-intent B2B commercial and utility-scale solar PV topic relevant to ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier) that does NOT duplicate any of these already published titles: ${JSON.stringify(existingTitles)}. Place the core keywords at the very beginning of the optimized title.`;

  return `You are a senior solar photovoltaic (PV) engineer and B2B technical content strategist writing for ${SITE_DOMAIN} (Homesun: China Solar Panels Supplier).

Write a comprehensive, publication-ready English blog post of approximately 1,500 words for article file "${slug}.md" (id: ${nextId}).

${targetTopicInstruction}

STRICT CONTENT & GEO REQUIREMENTS:
1. GEO Optimization (Generative Engine Optimization):
   - Use an answer-first / conclusion-first structure: open the very first paragraph with a clear, direct, data-backed technical answer before unpacking the engineering details.
   - Use clear facts and structured Markdown comparison tables comparing verified PV module specifications (such as 182mm M10 vs. 210mm G12 wafer formats, module dimensions, wattage classes 550W-585W vs. 660W-720W+, cell efficiency, open-circuit voltage Voc, short-circuit current Isc, mechanical load ratings, and Balance of System / tracker impacts).
2. Internal Planning Only:
   - Plan a logical outline internally before writing, then output ONLY the finished article body. Do NOT include the outline in your output.
3. Clean Formatting:
   - Strictly NO citations or reference markers anywhere in the text (no [1], [2], footnotes, or source tags).
   - Do NOT put an H1 heading (# Title) in the Markdown body; start sections with H2 (##) and H3 (###) only.
   - Do NOT include mathematical equations or formulas in the content.
4. Natural Human Engineering Tone (Zero AI Clichés):
   - Write with crisp, authoritative, natural engineering prose, varied sentence rhythm, concrete technical details, and high information density.
   - BANNED words and phrases (must NOT appear anywhere): "ultimate guide", "elevate", "transform", "today's", "in the world of", "in conclusion".
5. Frontmatter Metadata & 16:9 Cover Image Prompt:
   - Prepare Frontmatter fields matching this schema:
     - id: ${nextId}
     - type: "news"
     - title: Optimized English title with core keywords at the very beginning
     - image: "${imageWebPath}"
     - summary: Concise 2-sentence GEO summary (under 220 characters)
     - seoTitle: "<title> - Homesun: China Solar Panels Supplier"
     - description: Same clean SEO description as summary
     - keywords: Primary SEO keyword phrase
   - Provide ONE detailed English image generation prompt (16:9 widescreen aspect ratio) tailored to this article's content for the cover image "${slug}.jpg". The prompt may include clean industrial branding text or logo placement such as "HOMESUN" on solar module framing or architectural signage.

OUTPUT FORMAT:
Return ONLY a valid JSON object (no markdown fences, no commentary outside JSON) with this exact structure:
{
  "title": "Optimized title with core keywords at the very beginning",
  "summary": "Concise 2-sentence summary",
  "seoTitle": "Optimized title - Homesun: China Solar Panels Supplier",
  "description": "Concise 2-sentence SEO description",
  "keywords": "Core SEO keyword phrase",
  "imagePrompt": "Detailed English 16:9 cover image prompt...",
  "content": "Full ~1500-word Markdown article body using ## and ### headings, Markdown tables, and clean paragraphs without H1 or citations."
}`;
}

// ==================== 模型调用与重试 ====================
async function callGemini(model, prompt) {
  if (!GEMINI_API_KEY) {
    throw new Error("缺少环境变量 GEMINI_API_KEY");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.65,
        maxOutputTokens: 8192,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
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
    // 容错修复：处理模型在 JSON 字符串中直接输出未转义换行符的情况
    const sanitizedControlChars = cleaned.replace(
      /"(?:\\.|[^"\\])*"/gs,
      (match) => match.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t")
    );
    parsed = JSON.parse(sanitizedControlChars);
  }

  if (!parsed.title || !parsed.content || !parsed.imagePrompt) {
    throw new Error("JSON 缺少必要字段 (title / content / imagePrompt)");
  }

  // 后处理：移除正文中的 H1 大标题和任何引用角标 [1]
  let body = String(parsed.content).trim();
  body = body.replace(/^#\s+.*$/gm, "").trim();
  body = body.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, "");

  const cleanTitle = String(parsed.title).replace(/"/g, '\\"').trim();
  const rawSeoTitle = String(parsed.seoTitle || "").trim();
  const suffix = "Homesun: China Solar Panels Supplier";
  const finalSeoTitle = rawSeoTitle.includes(suffix)
    ? rawSeoTitle.replace(/"/g, '\\"')
    : `${cleanTitle} - ${suffix}`;

  return {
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
    keywords: String(parsed.keywords || cleanTitle)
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
  normalizeExistingImages();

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

  const imageWebPath = preparePlaceholderImage(slug);
  const beijingDate = getBeijingTimestamp();

  const prompt = buildPrompt({
    nextId,
    slug,
    imageWebPath,
    presetTitle,
    existingTitles,
  });

  const { structured, usedModel } = await generateWithFallback(prompt);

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

${structured.content}
`;

  fs.writeFileSync(mdFilePath, markdownOutput, "utf8");
  console.log(`[博文已保存] ${mdFilePath}`);

  const updatedRecord = {
    id: nextId,
    title: structured.title.replace(/\\"/g, '"'),
    slug,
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

  if (!fs.existsSync(IMAGE_PROMPTS_FILE)) {
    fs.writeFileSync(
      IMAGE_PROMPTS_FILE,
      "# Cover Image Prompts (16:9) - [www.hssolar.com](https://www.hssolar.com)\n\n",
      "utf8"
    );
  }

  const promptLogEntry = `## ${slug} | ${structured.title.replace(/\\"/g, '"')}
- **Target URL**: ${SITE_DOMAIN}/news/${slug}
- **Slug**: \`${slug}\` (\`${mdFilename}\`)
- **Image Filename**: \`${slug}.jpg\`
- **Image Path**: \`public${imageWebPath}\`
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