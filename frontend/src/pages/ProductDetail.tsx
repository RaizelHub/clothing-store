import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, ChevronDown, Ruler, Heart, Truck, RefreshCw } from "lucide-react";
import { getProduct, getProducts } from "@/api/products";
import { ProductGallery } from "@/components/product/ProductGallery";
import { VariantPicker } from "@/components/product/VariantPicker";
import { BackInStockBox } from "@/components/product/BackInStockBox";
import { ProductReviews } from "@/components/product/ProductReviews";
import { SizeGuide } from "@/components/product/SizeGuide";
import { Button } from "@/components/ui/Button";
import { QuantityStepper, Notice, Stars, Skeleton } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/StateViews";
import { ProductGrid } from "@/components/product/ProductGrid";
import { useUIStore } from "@/store/useUIStore";
import { useAddToCart } from "@/hooks/useCart";
import { useWishlist, useWishlistActions } from "@/hooks/useWishlist";
import { useCompareStore } from "@/store/useCompareStore";
import { trackRecentlyViewed } from "@/hooks/useRecentlyViewed";
import { getApiErrorMessage } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { getProductDetailImages } from "@/lib/images";
import { cn } from "@/lib/utils";

export function ProductDetailPage() {
  const { slug = "" } = useParams();
  const [searchParams] = useSearchParams();
  const { data: product, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["products", slug],
    queryFn: () => getProduct(slug),
    enabled: Boolean(slug),
  });

  const [colorId, setColorId] = useState<number | null>(null);
  const [sizeId, setSizeId] = useState<number | null>(null);
  const [qty, setQty] = useState(1);
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);
  const [addNotice, setAddNotice] = useState<string | null>(null);

  const addToCart = useAddToCart();
  const openCartDrawer = useUIStore((s) => s.openCartDrawer);

  useEffect(() => {
    if (!product) return;
    trackRecentlyViewed(product);
    const colorQuery = searchParams.get("color");
    const matchingColor = colorQuery ? product.colors.find((c) => String(c.id) === colorQuery) : null;
    setColorId(matchingColor ? matchingColor.id : (product.colors[0]?.id ?? null));
    setSizeId(null);
    setQty(1);
    setAddNotice(null);
  }, [product?.id, searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  // Structured data for SEO
  useEffect(() => {
    if (!product) return;
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = "product-jsonld";
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      description: product.tagline,
      image: product.images.map((i) => i.image),
      offers: {
        "@type": "Offer",
        price: product.price_effective,
        priceCurrency: "PHP",
        availability: product.variants.some((v) => v.stock > 0)
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      },
    });
    document.head.appendChild(script);
    return () => {
      document.getElementById("product-jsonld")?.remove();
    };
  }, [product]);

  const selectedVariant = useMemo(
    () => product?.variants.find((v) => v.color.id === colorId && v.size.id === sizeId) ?? null,
    [product, colorId, sizeId]
  );

  useEffect(() => {
    if (selectedVariant && selectedVariant.stock > 0 && qty > selectedVariant.stock) {
      setQty(selectedVariant.stock);
    }
  }, [selectedVariant, qty]);

  const selectedImages = useMemo(
    () => (product ? getProductDetailImages(product.images, colorId) : []),
    [product, colorId]
  );

  const handleAdd = () => {
    if (!product) return;
    if (!colorId || !sizeId) {
      setAddNotice("Please select a size to proceed.");
      return;
    }
    if (!selectedVariant || selectedVariant.stock === 0) {
      setAddNotice("That variant combination is currently out of stock.");
      return;
    }
    if (qty <= 0) {
      setAddNotice("Quantity must be at least 1.");
      return;
    }
    if (qty > selectedVariant.stock) {
      setAddNotice(`Only ${selectedVariant.stock} pieces available in this size.`);
      return;
    }
    setAddNotice(null);
    addToCart.mutate(
      { variant_id: selectedVariant.id, quantity: qty },
      {
        onSuccess: () => openCartDrawer(),
        onError: (e) => setAddNotice(getApiErrorMessage(e)),
      }
    );
  };

  return (
    <section className="container-editorial py-8 sm:py-12 md:py-16">
      {isLoading && (
        <div className="grid gap-12 md:grid-cols-12">
          <div className="md:col-span-7">
            <Skeleton className="aspect-[4/5] w-full" />
          </div>
          <div className="md:col-span-5 space-y-6">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-10 w-3/4" />
            <Skeleton className="h-6 w-1/4" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        </div>
      )}

      {isError && (
        <ErrorState
          title="Product unavailable"
          message="This piece may have completed its production run, or an unexpected network interruption occurred."
          onRetry={() => refetch()}
          isRetrying={isFetching}
          secondaryAction={{ label: "Explore New Arrivals", href: "/new" }}
        />
      )}

      {product && (
        <div className="grid gap-12 md:grid-cols-12 lg:gap-16 items-start">
          {/* Left Column: Vertical Editorial Gallery */}
          <div className="md:col-span-7">
            <ProductGallery images={selectedImages} alt={product.name} />
          </div>

          {/* Right Column: Sticky Purchasing Column */}
          <div className="md:col-span-5 md:sticky md:top-28 space-y-8">
            {/* Category breadcrumb */}
            <div>
              <nav className="text-[10.5px] uppercase tracking-widest text-stone-400 font-mono">
                <Link to={`/category/${product.category_slug}`} className="transition-colors hover:text-ink">
                  {product.category_name}
                </Link>
                <span className="mx-2 text-stone-300">/</span>
                <span>Capsule 01</span>
              </nav>

              <h1 className="mt-2 font-display text-3xl sm:text-4xl lg:text-5xl font-normal leading-tight text-ink">
                {product.name}
              </h1>
              <p className="mt-2 text-xs sm:text-sm text-stone-500 leading-relaxed">
                {product.tagline}
              </p>

              {/* Price */}
              <div className="mt-4 flex items-baseline gap-3 font-mono">
                <span className={cn("text-2xl font-normal", product.sale_price && "text-accent font-medium")}>
                  {formatMoney(product.price_effective)}
                </span>
                {product.sale_price && (
                  <span className="text-sm text-stone-400 line-through">
                    {formatMoney(product.base_price)}
                  </span>
                )}
                {product.sale_price && (
                  <span className="text-[10px] uppercase tracking-widest text-accent font-medium bg-accent-subtle px-2 py-0.5">
                    Sale
                  </span>
                )}
              </div>

              {/* Rating summary */}
              {product.average_rating !== null && (
                <div className="mt-2.5 flex items-center gap-2 text-xs text-stone-500">
                  <Stars value={product.average_rating} />
                  <span className="text-[11px] font-mono">
                    ({product.review_count} {product.review_count === 1 ? "review" : "reviews"})
                  </span>
                </div>
              )}
            </div>

            {/* Variant Picker (Color & Size) */}
            <div className="border-t border-stone-200 pt-6">
              <VariantPicker
                variants={product.variants}
                colors={product.colors}
                sizes={product.sizes}
                selectedColorId={colorId}
                selectedSizeId={sizeId}
                onColor={(id) => {
                  setColorId(id);
                  setSizeId(null);
                }}
                onSize={setSizeId}
                onOpenSizeGuide={() => setSizeGuideOpen(true)}
              />
            </div>

            {/* Model note & Size Guide trigger */}
            <div className="flex items-center justify-between text-xs text-stone-500 pt-1">
              <span className="text-[11px]">Model is 178 cm / 5'10" and wears size S</span>
              <button
                type="button"
                onClick={() => setSizeGuideOpen(true)}
                className="flex items-center gap-1.5 text-[11px] uppercase tracking-widest text-ink hover:underline underline-offset-4"
              >
                <Ruler size={13} strokeWidth={1.5} /> Size Guide
              </button>
            </div>

            {/* Fit Guidance Card */}
            {product.fit && (
              <div className="flex items-start gap-2.5 rounded bg-stone-50 border border-stone-200/80 p-3 text-xs text-stone-700">
                <span className="font-mono text-[10px] uppercase tracking-wider text-stone-500 font-medium shrink-0 pt-0.5">
                  Fit Note:
                </span>
                <p className="leading-relaxed text-stone-700 font-sans">
                  {product.fit}
                </p>
              </div>
            )}

            {/* Purchasing Action Bar */}
            <div className="space-y-4 pt-2">
              {selectedVariant && selectedVariant.stock > 0 && selectedVariant.stock <= 3 && (
                <p className="text-[11px] font-mono text-accent">
                  Only {selectedVariant.stock} {selectedVariant.stock === 1 ? "piece" : "pieces"} left in this size
                </p>
              )}
              <div className="flex items-center gap-3">
                <QuantityStepper
                  value={qty}
                  max={selectedVariant?.stock ? Math.max(1, selectedVariant.stock) : 10}
                  onChange={setQty}
                />
                <Button
                  size="lg"
                  className="flex-1 py-4"
                  onClick={handleAdd}
                  loading={addToCart.isPending}
                  disabled={!product.variants.some((v) => v.stock > 0) || (Boolean(selectedVariant && selectedVariant.stock === 0))}
                >
                  {selectedVariant && selectedVariant.stock === 0 ? "Sold out" : "Add to Bag"}
                </Button>
                <WishlistButton
                  productId={product.id}
                  variantId={selectedVariant?.id ?? null}
                />
                <CompareButton product={product} />
              </div>

              {addNotice && (
                <div className="animate-fade-in">
                  <Notice tone="error">{addNotice}</Notice>
                </div>
              )}

              {selectedVariant && selectedVariant.stock === 0 && (
                <BackInStockBox productName={product.name} variant={selectedVariant} />
              )}

              {/* Guarantees */}
              <div className="grid grid-cols-2 gap-3 pt-2 text-[10.5px] uppercase tracking-widest text-stone-500 font-mono">
                <div className="flex items-center gap-2">
                  <Truck size={13} strokeWidth={1.5} /> Express Worldwide
                </div>
                <div className="flex items-center gap-2">
                  <RefreshCw size={13} strokeWidth={1.5} /> 30-Day Returns
                </div>
              </div>
            </div>

            {/* Editorial Accordions */}
            <div className="border-t border-stone-200 pt-2">
              <Accordion
                items={[
                  {
                    title: "Atelier Sourcing & Fabric",
                    body: product.description || "100% noble fiber fabrication. Sourced from certified European heritage mills.",
                  },
                  {
                    title: "Fit & Silhouette",
                    body: product.fit || "Tailored fit with relaxed drape for layering ease.",
                  },
                  {
                    title: "Care & Maintenance",
                    body: product.care || "Dry clean or gentle hand wash cold with silk/wool detergent. Lay flat to dry.",
                  },
                  {
                    title: "Complimentary Delivery & Returns",
                    body: "Complimentary express courier delivery on qualifying orders. Pre-paid return labels included in all parcels.",
                  },
                ]}
              />
            </div>

            {/* Reviews Section */}
            <ProductReviews product={product} />
          </div>
        </div>
      )}

      {/* Floating Sticky Add-to-Bag Bar for Mobile */}
      {product && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-paper/95 backdrop-blur-md border-t border-stone-200 p-4 md:hidden shadow-lg">
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="block text-xs font-medium text-ink truncate max-w-[150px]">
                {product.name}
              </span>
              <span className="text-xs font-mono text-stone-500">
                {formatMoney(product.price_effective)}
              </span>
            </div>
            <Button
              size="md"
              className="flex-1 py-3"
              onClick={() => {
                if (selectedVariant && selectedVariant.stock === 0) {
                  document.getElementById("back-in-stock-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
                  return;
                }
                handleAdd();
              }}
              loading={addToCart.isPending}
            >
              {selectedVariant && selectedVariant.stock === 0 ? "Notify Me" : "Add to Bag"}
            </Button>
          </div>
        </div>
      )}

      {/* Related Products Grid */}
      {product && <RelatedProducts categorySlug={product.category_slug} currentId={product.id} />}

      {/* Size Guide Modal */}
      {product && (
        <SizeGuide
          open={sizeGuideOpen}
          onClose={() => setSizeGuideOpen(false)}
          categorySlug={product.category_slug}
          categoryName={product.category_name}
          productName={product.name}
          productFit={product.fit}
          selectedSizeName={
            selectedVariant?.size.name ??
            (product.sizes.find((s) => s.id === sizeId)?.name ?? null)
          }
          onSelectSizeName={(sizeName) => {
            const match = product.sizes.find((s) => s.name === sizeName);
            if (match) {
              setSizeId(match.id);
            }
          }}
        />
      )}
    </section>
  );
}

function WishlistButton({
  productId,
  variantId,
}: {
  productId: number;
  variantId?: number | null;
}) {
  const { data: wishlist = [] } = useWishlist();
  const { add, remove } = useWishlistActions();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const wished = wishlist.some((w) => w.product.id === productId);
  const isBusy = add.isPending || remove.isPending;

  const handleToggle = () => {
    setErrorMsg(null);
    if (wished) {
      remove.mutate(productId, {
        onSuccess: () => {
          setFeedback("Removed from wishlist");
          setTimeout(() => setFeedback(null), 2200);
        },
        onError: (err) => setErrorMsg(getApiErrorMessage(err, "Could not remove from wishlist.")),
      });
    } else {
      add.mutate(
        { product_id: productId, variant_id: variantId ?? null },
        {
          onSuccess: () => {
            setFeedback("Saved to wishlist");
            setTimeout(() => setFeedback(null), 2200);
          },
          onError: (err) => setErrorMsg(getApiErrorMessage(err, "Could not save to wishlist.")),
        },
      );
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        disabled={isBusy}
        aria-label={wished ? "Remove from wishlist" : "Add to wishlist"}
        aria-pressed={wished}
        title={errorMsg ?? feedback ?? (wished ? "Remove from wishlist" : "Save to wishlist")}
        onClick={handleToggle}
        className={cn(
          "flex size-12 items-center justify-center border transition-all duration-300 disabled:opacity-50",
          wished
            ? "border-ink bg-ink text-paper"
            : "border-stone-300 text-ink/70 hover:border-ink hover:text-ink bg-paper"
        )}
      >
        <Heart size={18} strokeWidth={1.5} fill={wished ? "currentColor" : "none"} />
      </button>
      {(feedback || errorMsg) && (
        <span
          role={errorMsg ? "alert" : "status"}
          className={cn(
            "absolute right-0 top-14 z-20 whitespace-nowrap rounded px-2.5 py-1 text-[10px] uppercase tracking-wider shadow-sm",
            errorMsg ? "bg-red-700 text-white" : "bg-ink text-paper",
          )}
        >
          {errorMsg ?? feedback}
        </span>
      )}
    </div>
  );
}

function CompareButton({ product }: { product: Parameters<ReturnType<typeof useCompareStore.getState>["toggleItem"]>[0] }) {
  const compared = useCompareStore((s) => s.items.some((i) => i.id === product.id));
  const toggleItem = useCompareStore((s) => s.toggleItem);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const handleToggle = () => {
    const result = toggleItem(product);
    setNotice({
      tone: result.status === "limit_reached" ? "error" : "ok",
      text: result.message,
    });
    setTimeout(() => setNotice(null), 2800);
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={compared ? "Remove from comparison" : "Add to comparison"}
        aria-pressed={compared}
        title={compared ? "Remove from comparison" : "Compare product"}
        onClick={handleToggle}
        className={cn(
          "flex size-12 items-center justify-center border transition-all duration-300",
          compared
            ? "border-ink bg-ink text-paper"
            : "border-stone-300 text-ink/70 hover:border-ink hover:text-ink bg-paper"
        )}
      >
        <ArrowLeftRight size={18} strokeWidth={1.5} />
      </button>
      {notice && (
        <span
          role={notice.tone === "error" ? "alert" : "status"}
          className={cn(
            "absolute right-0 top-14 z-20 whitespace-nowrap rounded px-2.5 py-1 text-[10px] uppercase tracking-wider shadow-sm",
            notice.tone === "error" ? "bg-red-700 text-white" : "bg-ink text-paper",
          )}
        >
          {notice.text}
        </span>
      )}
    </div>
  );
}

function Accordion({ items }: { items: { title: string; body: string }[] }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="border-t border-stone-200 divide-y divide-stone-200">
      {items.map((item, i) => (
        <div key={item.title} className="py-1">
          <button
            type="button"
            onClick={() => setOpen(open === i ? -1 : i)}
            className="flex w-full items-center justify-between py-3.5 text-left text-xs uppercase tracking-widest text-ink font-medium"
          >
            {item.title}
            <ChevronDown
              size={15}
              strokeWidth={1.5}
              className={cn("transition-transform duration-300 ease-editorial", open === i && "rotate-180")}
            />
          </button>
          {open === i && (
            <p className="pb-4 text-xs leading-relaxed text-stone-600 animate-fade-in">
              {item.body}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function RelatedProducts({ categorySlug, currentId }: { categorySlug: string; currentId: number }) {
  const { data } = useQuery({
    queryKey: ["products", { category: categorySlug, page: 1 }],
    queryFn: () => getProducts({ category: categorySlug, page: 1 }),
  });
  const related = (data?.results ?? []).filter((p) => p.id !== currentId).slice(0, 4);
  if (!related.length) return null;
  return (
    <div className="mt-28 border-t border-stone-200 pt-16">
      <div className="mb-10 flex items-end justify-between border-b border-stone-200 pb-5">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-stone-500 font-medium">
            Considered Layering
          </p>
          <h2 className="mt-1 font-display text-3xl text-ink">You might also like</h2>
        </div>
      </div>
      <ProductGrid products={related} />
    </div>
  );
}