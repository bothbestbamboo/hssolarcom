$code = @'
---
import { getCollection, render } from 'astro:content';
import BaseLayout from '../layouts/BaseLayout.astro';
import InnerBanner from '../components/InnerBanner.astro';
import ProductSidebar from '../components/ProductSidebar.astro';
import ProductDetailView from '../components/ProductDetailView.astro';
import { CATEGORIES } from '../data/categories';

export async function getStaticPaths() {
  const products = await getCollection('products');
  return products.map((product) => ({
    params: { id: String(product.data.id) },
    props: { product, allProducts: products },
  }));
}

const { product, allProducts } = Astro.props;
const { Content } = await render(product);

const gallery = product.data.gallery?.length
  ? product.data.gallery
  : [product.data.image];

const matchedCats = (product.data.categoryIds || [])
  .map((cid: number) => CATEGORIES.find((c) => c.id === cid))
  .filter((c): c is NonNullable<typeof c> => Boolean(c));

const subCat = matchedCats.find((c) => Boolean(c.parentId));
const topCat =
  matchedCats.find((c) => !c.parentId) ||
  (subCat?.parentId ? CATEGORIES.find((c) => c.id === subCat.parentId) : undefined);

const primaryCat = topCat || matchedCats[0];
const activeSubCatId = subCat?.id || primaryCat?.id;

const currentTagSet = new Set(
  (product.data.tags || []).map((t: string) => String(t).trim().toLowerCase())
);

const relatedItems = allProducts
  .filter((p) => p.data.id !== product.data.id)
  .map((p) => {
    let score = 0;
    const pCats = p.data.categoryIds || [];
    if (subCat && pCats.includes(subCat.id)) score += 100;
    else if (topCat && pCats.includes(topCat.id)) score += 40;

    for (const t of p.data.tags || []) {
      if (currentTagSet.has(String(t).trim().toLowerCase())) score += 8;
    }
    if (p.data.isHot) score += 3;
    return { item: p, score };
  })
  .sort((a, b) => b.score - a.score || b.item.data.id - a.item.data.id)
  .slice(0, 4)
  .map(({ item }) => ({
    href: `/product-detail-${item.data.id}.html`,
    title: item.data.title,
    image: item.data.image,
    ctaLabel: 'View Details',
  }));

const reviews = product.data.reviews || [];
const reviewCount = reviews.length;
const avgRating =
  reviewCount > 0
    ? (
        reviews.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) /
        reviewCount
      ).toFixed(1)
    : null;

const siteOrigin = Astro.site ? Astro.site.origin : 'https://www.hssolar.com';
const toAbsUrl = (path: string) =>
  path.startsWith('http') ? path : `${siteOrigin}${path.startsWith('/') ? path : `/${path}`}`;

const productSchema: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: product.data.title,
  image: gallery.map(toAbsUrl),
  description: product.data.description || product.data.summary || product.data.title,
  ...(product.data.sku ? { sku: product.data.sku } : {}),
  brand: {
    '@type': 'Brand',
    name: product.data.brand || 'Homesun',
  },
};

if (product.data.price) {
  productSchema.offers = {
    '@type': 'Offer',
    url: `${siteOrigin}/product-detail-${product.data.id}.html`,
    priceCurrency: product.data.currency || 'USD',
    price: product.data.price,
    availability: `https://schema.org/${product.data.availability || 'InStock'}`,
    itemCondition: `https://schema.org/${product.data.condition || 'NewCondition'}`,
  };
}

if (reviewCount > 0 && avgRating) {
  productSchema.aggregateRating = {
    '@type': 'AggregateRating',
    ratingValue: avgRating,
    reviewCount: String(reviewCount),
    bestRating: '5',
    worstRating: '1',
  };
  productSchema.review = reviews.map((r) => ({
    '@type': 'Review',
    author: {
      '@type': 'Person',
      name: r.author,
    },
    datePublished: r.date,
    reviewBody: r.content,
    reviewRating: {
      '@type': 'Rating',
      ratingValue: String(r.rating),
      bestRating: '5',
      worstRating: '1',
    },
  }));
}
---

<BaseLayout
  title={product.data.seoTitle || `${product.data.title} - Homesun Solar`}
  description={product.data.description || product.data.summary || product.data.title}
  keywords={product.data.keywords || product.data.tags?.join(', ')}
>
  <script type="application/ld+json" slot="head" set:html={JSON.stringify(productSchema)} />

  <InnerBanner
    title={primaryCat ? primaryCat.name : 'Product Details'}
    bannerImg={primaryCat?.bannerImg || '/Public/theme/default/picture/product.jpg'}
    isDetail={true}
    breadcrumbs={[
      { label: 'Products', href: '/category.html' },
      ...(primaryCat ? [{ label: primaryCat.name, href: `/category-${primaryCat.id}.html` }] : []),
      ...(subCat && subCat.id !== primaryCat?.id
        ? [{ label: subCat.name, href: `/category-${subCat.id}.html` }]
        : []),
      { label: product.data.title },
    ]}
  />

  <section class="hs-inner-section">
    <div class="hs-inner-container hs-two-col">
      <ProductSidebar activeCategoryId={activeSubCatId} />

      <ProductDetailView
        mode="product"
        title={product.data.title}
        image={product.data.image}
        gallery={product.data.gallery}
        summary={product.data.summary}
        specs={product.data.specs}
        tags={product.data.tags}
        datasheet={product.data.datasheet}
        reviews={reviews}
        relatedItems={relatedItems}
      >
        <Content />
      </ProductDetailView>
    </div>
  </section>
</BaseLayout>
'@
[System.IO.File]::WriteAllText("D:\网站hssolar.com\src\pages\product-detail-[id].astro", $code, [System.Text.UTF8Encoding]::new($false))
Write-Host "已重置 product-detail-[id].astro"
