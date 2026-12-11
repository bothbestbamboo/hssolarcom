import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const dateField = z
  .union([z.string(), z.date()])
  .transform((val) => (val instanceof Date ? val.toISOString().slice(0, 10) : val))
  .default('2025-01-01');

const specItemSchema = z.object({
  label: z.string(),
  value: z.string(),
});

const reviewItemSchema = z.object({
  author: z.string(),
  rating: z.number(),
  date: dateField,
  content: z.string(),
});

const tagsField = z
  .array(z.union([z.string(), z.number()]))
  .transform((arr) => arr.map(String))
  .default([]);

const products = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/products' }),
  schema: z.object({
    id: z.number(),
    title: z.string(),
    categoryIds: z.array(z.number()).default([1]),
    tags: tagsField,
    isHot: z.boolean().default(false),
    image: z.string().default('/Uploads/images/20241119/673c9f32ace84.jpg'),
    gallery: z.array(z.string()).optional(),
    summary: z.string().optional(),
    specs: z.array(specItemSchema).optional(),
    datasheet: z.string().optional(),
    seoTitle: z.string().optional(),
    description: z.string().optional(),
    keywords: z.string().optional(),
    sku: z.string().optional(),
    brand: z.string().optional(),
    price: z.union([z.string(), z.number()]).transform(String).optional(),
    currency: z.string().optional(),
    availability: z.string().optional(),
    condition: z.string().optional(),
    reviews: z.array(reviewItemSchema).optional(),
  }),
});

const solutions = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/solutions' }),
  schema: z.object({
    categoryId: z.number(),
    title: z.string(),
    tags: tagsField,
    image: z.string().default('/Uploads/images/20241119/673c9f32ace84.jpg'),
    gallery: z.array(z.string()).optional(),
    summary: z.string().optional(),
    specs: z.array(specItemSchema).optional(),
    highlights: z.array(z.string()).optional(),
    datasheet: z.string().optional(),
    relatedProductIds: z.array(z.number()).optional(),
    seoTitle: z.string().optional(),
    description: z.string().optional(),
    keywords: z.string().optional(),
    sku: z.string().optional(),
    brand: z.string().optional(),
    reviews: z.array(reviewItemSchema).optional(),
  }),
});

const news = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/news' }),
  schema: z.object({
    id: z.number(),
    type: z.enum(['news', 'case', 'project', 'solution', 'knowledge']).default('news'),
    title: z.string(),
    date: dateField,
    image: z.string().default('/Uploads/images/20241119/673c9f55de2e1.jpg'),
    summary: z.string().default(''),
    seoTitle: z.string().optional(),
    description: z.string().optional(),
    keywords: z.string().optional(),
  }),
});

const pages = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/pages' }),
  schema: z.object({
    title: z.string(),
    bannerImg: z.string().optional(),
    seoTitle: z.string().optional(),
    description: z.string().optional(),
    keywords: z.string().optional(),
  }),
});

export const collections = {
  products,
  solutions,
  news,
  pages,
};
