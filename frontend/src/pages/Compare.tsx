import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ShoppingBag,
  Sparkles,
  X,
} from "lucide-react";
import { useComparison } from "@/hooks/useComparison";
import { useAddToCart } from "@/hooks/useCart";
import { MAX_COMPARE_ITEMS } from "@/store/useCompareStore";
import { useUIStore } from "@/store/useUIStore";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/StateViews";
import { Badge, Notice, Stars } from "@/components/ui/misc";
import { formatMoney } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/errors";
import { getImageSrcSet, getImageUrl, getProductCardImages } from "@/lib/images";
import { cn } from "@/lib/utils";
import type { ProductDetail, VariantSummary } from "@/types/api";

interface CompareRowDef {
  key: string;
  label: string;
  values: string[];
  renderCell: (product: ProductDetail) => ReactNode;
}

function CompareCartCell({
  product,
  onAdded,
}: {
  product: ProductDetail;
  onAdded: (text: string) => void;
}) {
  const addToCart = useAddToCart();
  const openCartDrawer = useUIStore((s) => s.openCartDrawer);
  const variants = useMemo(() => product.variants ?? [], [product.variants]);

  const colors = useMemo(() => {
    const map = new Map<number, VariantSummary["color"]>();
    for (const v of variants) {
      if (!map.has(v.color.id)) map.set(v.color.id, v.color);
    }
    return Array.from(map.values());
  }, [variants]);

  const inStockColors = useMemo(
    () =>
      colors.filter((c) =>
        variants.some((v) => v.color.id === c.id && v.stock > 0),
      ),
    [colors, variants],
  );

  const [selectedColorId, setSelectedColorId] = useState<number | null>(() =>
    inStockColors.length === 1 ? inStockColors[0].id : null,
  );
  const [selectedSizeId, setSelectedSizeId] = useState<number | null>(() =>
    variants.length === 1 && variants[0].stock > 0 ? variants[0].size.id : null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const visibleSizes = useMemo(() => {
    const filtered = selectedColorId
      ? variants.filter((v) => v.color.id === selectedColorId)
      : variants;
    const map = new Map<
      number,
      { size: VariantSummary["size"]; maxStock: number }
    >();
    for (const v of filtered) {
      const prev = map.get(v.size.id);
      if (!prev || v.stock > prev.maxStock) {
        map.set(v.size.id, { size: v.size, maxStock: v.stock });
      }
    }
    return Array.from(map.values());
  }, [variants, selectedColorId]);

  const selectedVariant = useMemo(() => {
    if (!selectedSizeId) return null;
    if (selectedColorId) {
      return (
        variants.find(
          (v) => v.color.id === selectedColorId && v.size.id === selectedSizeId,
        ) ?? null
      );
    }
    return variants.find((v) => v.size.id === selectedSizeId) ?? null;
  }, [variants, selectedColorId, selectedSizeId]);

  const totalStock = variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0);
  const isSoldOut =
    variants.length > 0 ? totalStock <= 0 : product.in_stock === false;

  const handleSelectColor = (colorId: number) => {
    setErrorMsg(null);
    setSelectedColorId(colorId);
    if (selectedSizeId) {
      const stillInStock = variants.some(
        (v) =>
          v.color.id === colorId && v.size.id === selectedSizeId && v.stock > 0,
      );
      if (!stillInStock) {
        setSelectedSizeId(null);
      }
    }
  };

  const handleAddToBag = () => {
    setErrorMsg(null);
    if (isSoldOut) {
      setErrorMsg("This garment is currently sold out.");
      return;
    }
    if (!selectedVariant) {
      setErrorMsg(
        colors.length > 1 && !selectedColorId
          ? "Please select a color and size first."
          : "Please select a size first.",
      );
      return;
    }
    if (selectedVariant.stock <= 0) {
      setErrorMsg("Selected variant is out of stock.");
      return;
    }

    addToCart.mutate(
      { variant_id: selectedVariant.id, quantity: 1 },
      {
        onSuccess: () => {
          onAdded(
            `Added "${product.name}" (${selectedVariant.color.name}, ${selectedVariant.size.name}) to your bag.`,
          );
          openCartDrawer();
        },
        onError: (err) => {
          setErrorMsg(getApiErrorMessage(err, "Could not add item to bag."));
        },
      },
    );
  };

  if (isSoldOut) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-stone-500">Currently unavailable across all sizes.</p>
        <Link
          to={`/products/${product.slug}`}
          className="inline-flex w-full items-center justify-center border border-stone-300 bg-stone-50 px-3 py-2.5 text-[11px] uppercase tracking-widest text-stone-600 transition-colors hover:border-ink hover:text-ink"
        >
          View Details
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {colors.length > 0 && (
        <div className="space-y-1">
          <span className="block text-[10px] uppercase tracking-widest text-stone-500">
            Color
            {selectedColorId &&
              `: ${colors.find((c) => c.id === selectedColorId)?.name ?? ""}`}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {colors.map((c) => {
              const hasStock = variants.some(
                (v) => v.color.id === c.id && v.stock > 0,
              );
              const active = selectedColorId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  disabled={!hasStock}
                  onClick={() => handleSelectColor(c.id)}
                  aria-label={`Select color ${c.name}${hasStock ? "" : " (sold out)"}`}
                  aria-pressed={active}
                  title={`${c.name}${hasStock ? "" : " — Sold out"}`}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border transition-all",
                    active
                      ? "border-ink ring-1 ring-ink ring-offset-1"
                      : "border-stone-300 hover:border-stone-500",
                    !hasStock && "opacity-35 cursor-not-allowed",
                  )}
                  style={{ backgroundColor: c.hex }}
                >
                  {active && (
                    <Check
                      size={10}
                      strokeWidth={2.5}
                      className="text-white drop-shadow"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {visibleSizes.length > 0 && (
        <div className="space-y-1">
          <span className="block text-[10px] uppercase tracking-widest text-stone-500">
            Size
          </span>
          <div className="flex flex-wrap gap-1.5">
            {visibleSizes.map(({ size, maxStock }) => {
              const oos = maxStock <= 0;
              const active = selectedSizeId === size.id;
              return (
                <button
                  key={size.id}
                  type="button"
                  disabled={oos}
                  aria-pressed={active}
                  onClick={() => {
                    setErrorMsg(null);
                    setSelectedSizeId(size.id);
                  }}
                  className={cn(
                    "min-w-[2.15rem] border px-2 py-1 text-[11px] font-mono uppercase transition-colors",
                    active
                      ? "border-ink bg-ink text-paper"
                      : oos
                        ? "border-stone-200 bg-stone-50 text-stone-300 line-through cursor-not-allowed"
                        : "border-stone-300 text-ink hover:border-ink",
                  )}
                >
                  {size.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selectedVariant && selectedVariant.stock > 0 && (
        <p className="text-[11px] font-mono text-stone-500">
          {selectedVariant.stock <= 3
            ? `Only ${selectedVariant.stock} left in ${selectedVariant.size.name}`
            : `${selectedVariant.stock} available`}
        </p>
      )}

      {errorMsg && (
        <p role="alert" className="text-xs text-red-700 leading-snug">
          {errorMsg}
        </p>
      )}

      <Button
        variant="primary"
        size="sm"
        className="w-full"
        loading={addToCart.isPending}
        onClick={handleAddToBag}
      >
        <ShoppingBag size={13} strokeWidth={1.6} />
        Add to Bag
      </Button>
    </div>
  );
}

export function ComparePage() {
  const {
    entries,
    products,
    failedEntries,
    isLoading,
    isFetching,
    isAllError,
    refetchAll,
    removeItem,
    clearItems,
  } = useComparison();
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const lowestEffectivePrice = useMemo(() => {
    if (products.length < 2) return null;
    const vals = products.map((p) => Number.parseFloat(p.price_effective));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    return min < max ? min : null;
  }, [products]);

  const rows: CompareRowDef[] = useMemo(() => {
    if (!products.length) return [];

    return [
      {
        key: "price",
        label: "Price",
        values: products.map((p) => `${p.price_effective}|${p.sale_price ?? ""}`),
        renderCell: (p) => {
          const onSale = p.sale_price !== null;
          const isLowest =
            lowestEffectivePrice !== null &&
            Number.parseFloat(p.price_effective) === lowestEffectivePrice;
          return (
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-2 font-mono">
                <span
                  className={cn(
                    "text-sm",
                    onSale ? "text-accent font-semibold" : "text-ink font-medium",
                  )}
                >
                  {formatMoney(p.price_effective)}
                </span>
                {onSale && (
                  <span className="text-xs text-stone-400 line-through">
                    {formatMoney(p.base_price)}
                  </span>
                )}
              </div>
              {isLowest && (
                <span className="inline-block rounded bg-stone-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-ink font-medium">
                  Lowest price
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "category",
        label: "Category",
        values: products.map((p) => p.category_name || "—"),
        renderCell: (p) => (
          <Link
            to={`/category/${p.category_slug}`}
            className="text-xs uppercase tracking-wider text-stone-700 hover:text-ink hover:underline"
          >
            {p.category_name || "—"}
          </Link>
        ),
      },
      {
        key: "rating",
        label: "Customer Rating",
        values: products.map((p) =>
          p.average_rating !== null && p.review_count > 0
            ? `${p.average_rating.toFixed(1)} (${p.review_count})`
            : "none",
        ),
        renderCell: (p) =>
          p.average_rating !== null && p.review_count > 0 ? (
            <div className="flex flex-col gap-1">
              <Stars value={p.average_rating} size={13} />
              <span className="text-xs text-stone-600 font-mono">
                {p.average_rating.toFixed(1)} ({p.review_count}{" "}
                {p.review_count === 1 ? "review" : "reviews"})
              </span>
            </div>
          ) : (
            <span className="text-xs text-stone-400">No reviews yet</span>
          ),
      },
      {
        key: "availability",
        label: "Availability",
        values: products.map((p) => {
          const total = p.variants.reduce((s, v) => s + Math.max(0, v.stock), 0);
          return total <= 0 ? "sold-out" : total <= 3 ? "low" : "in-stock";
        }),
        renderCell: (p) => {
          const variants = p.variants ?? [];
          const total = variants.reduce((s, v) => s + Math.max(0, v.stock), 0);
          const availableVariants = variants.filter((v) => v.stock > 0).length;
          if (variants.length > 0 ? total <= 0 : p.in_stock === false) {
            return (
              <span className="inline-block bg-stone-800 px-2 py-0.5 text-[10px] uppercase tracking-widest text-paper">
                Sold Out
              </span>
            );
          }
          if (total > 0 && total <= 3) {
            return (
              <span className="text-xs font-medium text-accent">
                Low Stock ({total} left)
              </span>
            );
          }
          return (
            <span className="text-xs text-stone-700">
              In Stock{" "}
              {variants.length > 0 && (
                <span className="text-stone-400 font-mono">
                  ({total} units, {availableVariants} variants)
                </span>
              )}
            </span>
          );
        },
      },
      {
        key: "colors",
        label: "Available Colors",
        values: products.map((p) =>
          (p.colors ?? [])
            .map((c) => c.name)
            .sort()
            .join("|"),
        ),
        renderCell: (p) =>
          p.colors.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {p.colors.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-1.5 text-xs text-stone-700"
                >
                  <span
                    className="size-3 rounded-full border border-stone-300 shrink-0"
                    style={{ backgroundColor: c.hex }}
                  />
                  {c.name}
                </span>
              ))}
            </div>
          ) : (
            <span className="text-xs text-stone-400">—</span>
          ),
      },
      {
        key: "sizes",
        label: "Available Sizes",
        values: products.map((p) =>
          (p.sizes ?? [])
            .map((s) => {
              const hasStock = p.variants.some(
                (v) => v.size.id === s.id && v.stock > 0,
              );
              return `${s.name}:${hasStock ? "1" : "0"}`;
            })
            .join("|"),
        ),
        renderCell: (p) =>
          p.sizes.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {p.sizes.map((s) => {
                const hasStock = p.variants.some(
                  (v) => v.size.id === s.id && v.stock > 0,
                );
                return (
                  <span
                    key={s.id}
                    className={cn(
                      "border px-1.5 py-0.5 text-[10px] font-mono uppercase",
                      hasStock
                        ? "border-stone-300 text-ink"
                        : "border-stone-200 text-stone-300 line-through",
                    )}
                  >
                    {s.name}
                  </span>
                );
              })}
            </div>
          ) : (
            <span className="text-xs text-stone-400">—</span>
          ),
      },
      {
        key: "fit",
        label: "Fit Guidance",
        values: products.map((p) => (p.fit ?? "").trim() || "—"),
        renderCell: (p) => (
          <p className="text-xs leading-relaxed text-stone-700">
            {p.fit?.trim() || "—"}
          </p>
        ),
      },
      {
        key: "care",
        label: "Care Instructions",
        values: products.map((p) => (p.care ?? "").trim() || "—"),
        renderCell: (p) => (
          <p className="text-xs leading-relaxed text-stone-700">
            {p.care?.trim() || "—"}
          </p>
        ),
      },
      {
        key: "description",
        label: "Description",
        values: products.map(
          (p) => (p.description ?? "").trim() || (p.tagline ?? "").trim() || "—",
        ),
        renderCell: (p) => (
          <p className="text-xs leading-relaxed text-stone-600 line-clamp-5">
            {p.description?.trim() || p.tagline?.trim() || "—"}
          </p>
        ),
      },
    ];
  }, [products, lowestEffectivePrice]);

  const rowsWithDiff = useMemo(
    () =>
      rows.map((row) => {
        const hasDiff =
          products.length >= 2 && new Set(row.values).size > 1;
        return { ...row, hasDiff };
      }),
    [rows, products.length],
  );

  const visibleRows = useMemo(
    () =>
      onlyDifferences && products.length >= 2
        ? rowsWithDiff.filter((r) => r.hasDiff)
        : rowsWithDiff,
    [onlyDifferences, products.length, rowsWithDiff],
  );

  const diffCount = rowsWithDiff.filter((r) => r.hasDiff).length;

  return (
    <section className="container-editorial py-12 sm:py-16">
      <header className="mb-8 border-b border-stone-200 pb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-stone-500 font-medium">
            Side-by-Side Atelier Edit
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl text-ink">
            Compare Pieces
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-stone-600">
            {entries.length > 0
              ? `Comparing ${entries.length} of ${MAX_COMPARE_ITEMS} maximum pieces`
              : `Select up to ${MAX_COMPARE_ITEMS} garments to compare side by side`}
            {" — saved in this browser session."}
          </p>
        </div>

        {entries.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            {products.length >= 2 && (
              <button
                type="button"
                role="switch"
                aria-checked={onlyDifferences}
                onClick={() => setOnlyDifferences((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-2 border px-3.5 py-2 text-xs uppercase tracking-wider transition-colors",
                  onlyDifferences
                    ? "border-ink bg-ink text-paper"
                    : "border-stone-300 bg-paper text-ink hover:border-ink",
                )}
              >
                <Sparkles size={13} strokeWidth={1.6} />
                <span>
                  Differences Only {diffCount > 0 ? `(${diffCount})` : ""}
                </span>
              </button>
            )}
            <Button variant="outline" size="sm" onClick={clearItems}>
              Clear All
            </Button>
          </div>
        )}
      </header>

      {banner && (
        <div className="mb-6">
          <Notice tone="success">{banner}</Notice>
        </div>
      )}

      {failedEntries.length > 0 && !isAllError && (
        <div className="mb-6">
          <Notice tone="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                Could not load {failedEntries.map((f) => f.entry.name).join(", ")}.
              </span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={refetchAll}>
                  Retry
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    failedEntries.forEach((f) => removeItem(f.entry.id))
                  }
                >
                  Remove Unavailable
                </Button>
              </div>
            </div>
          </Notice>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {Array.from({ length: Math.min(entries.length || 2, 4) }).map((_, i) => (
            <div
              key={i}
              className="aspect-[3/4] animate-pulse border border-stone-200 bg-stone-100"
            />
          ))}
        </div>
      ) : isAllError ? (
        <ErrorState
          title="Comparison unavailable"
          message="We could not retrieve product details for your comparison list right now."
          onRetry={refetchAll}
          isRetrying={isFetching}
          secondaryAction={{ label: "Browse New Arrivals", href: "/new" }}
        />
      ) : products.length === 0 ? (
        <div className="py-16 text-center border border-stone-200/80 bg-paper p-10 sm:p-14">
          <div className="flex size-12 items-center justify-center rounded-full bg-stone-100 mx-auto mb-4 text-stone-400">
            <ArrowLeftRight size={20} strokeWidth={1.5} />
          </div>
          <h2 className="font-display text-2xl text-ink">
            No garments selected for comparison
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-stone-500 max-w-md mx-auto leading-relaxed">
            Tap the compare icon on up to {MAX_COMPARE_ITEMS} garments across the
            storefront to inspect pricing, fabrics, sizing, and stock side by side.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/new"
              className="inline-flex items-center gap-2 bg-ink text-paper px-6 py-3 text-xs uppercase tracking-widest font-medium hover:bg-stone-800 transition-colors"
            >
              Browse New Arrivals <ArrowRight size={13} />
            </Link>
            <Link
              to="/women"
              className="inline-flex items-center gap-2 border border-stone-300 px-5 py-3 text-xs uppercase tracking-widest text-ink hover:border-ink transition-colors"
            >
              Shop Women
            </Link>
            <Link
              to="/men"
              className="inline-flex items-center gap-2 border border-stone-300 px-5 py-3 text-xs uppercase tracking-widest text-ink hover:border-ink transition-colors"
            >
              Shop Men
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {products.length === 1 && (
            <Notice tone="info">
              Add at least one more garment (up to {MAX_COMPARE_ITEMS} total) to
              compare differences side by side.{" "}
              <Link to="/new" className="underline font-medium">
                Continue browsing
              </Link>
              .
            </Notice>
          )}

          {onlyDifferences && products.length >= 2 && visibleRows.length === 0 && (
            <Notice tone="info">
              All compared attributes share identical values across the selected
              pieces.{" "}
              <button
                type="button"
                onClick={() => setOnlyDifferences(false)}
                className="underline font-medium"
              >
                Show all attributes
              </button>
              .
            </Notice>
          )}

          <div
            className="overflow-x-auto border border-stone-200 bg-paper"
            data-testid="compare-table-wrapper"
          >
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-stone-200 align-top">
                  <th
                    scope="col"
                    className="sticky left-0 z-10 min-w-[130px] sm:min-w-[180px] border-r border-stone-200 bg-stone-50/95 p-4 sm:p-5 text-[10px] uppercase tracking-widest text-stone-500 font-medium backdrop-blur-sm"
                  >
                    Garment
                  </th>
                  {products.map((product) => {
                    const { primary } = getProductCardImages(product.images, null);
                    const src =
                      getImageUrl(primary, "card") ?? getImageUrl(primary);
                    const srcSet = getImageSrcSet(primary);
                    return (
                      <th
                        key={product.id}
                        scope="col"
                        className="min-w-[220px] sm:min-w-[250px] border-r last:border-r-0 border-stone-200 p-4 sm:p-5 font-normal"
                      >
                        <div className="space-y-3">
                          <div className="relative aspect-[3/4] overflow-hidden bg-stone-100">
                            <Link
                              to={`/products/${product.slug}`}
                              className="block h-full w-full"
                            >
                              {src ? (
                                <img
                                  src={src}
                                  srcSet={srcSet}
                                  sizes="260px"
                                  alt={primary?.alt || product.name}
                                  className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[10px] font-mono uppercase tracking-widest text-stone-400">
                                  {product.category_name}
                                </div>
                              )}
                            </Link>

                            {product.badges?.length > 0 && (
                              <div className="absolute left-2.5 top-2.5 flex flex-wrap gap-1">
                                {product.badges.slice(0, 2).map((b) => (
                                  <Badge
                                    key={b}
                                    tone={b === "SALE" ? "sale" : "neutral"}
                                  >
                                    {b}
                                  </Badge>
                                ))}
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => removeItem(product.id)}
                              aria-label={`Remove ${product.name} from comparison`}
                              title="Remove from comparison"
                              className="absolute right-2.5 top-2.5 flex size-8 items-center justify-center rounded-full bg-paper/90 text-stone-600 shadow-sm transition-colors hover:bg-paper hover:text-ink"
                            >
                              <X size={14} />
                            </button>
                          </div>

                          <div>
                            <Link
                              to={`/products/${product.slug}`}
                              className="font-display text-lg text-ink leading-snug hover:underline block"
                            >
                              {product.name}
                            </Link>
                            {product.tagline && (
                              <p className="mt-0.5 text-xs text-stone-500 line-clamp-2">
                                {product.tagline}
                              </p>
                            )}
                          </div>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {visibleRows.map((row) => (
                  <tr
                    key={row.key}
                    data-differs={row.hasDiff ? "true" : "false"}
                    className={cn(
                      "border-b border-stone-200 align-top transition-colors",
                      row.hasDiff && "bg-amber-50/35",
                    )}
                  >
                    <th
                      scope="row"
                      className={cn(
                        "sticky left-0 z-10 border-r border-stone-200 p-4 sm:p-5 text-xs font-medium text-ink backdrop-blur-sm",
                        row.hasDiff
                          ? "bg-amber-50/90 border-l-2 border-l-accent"
                          : "bg-paper/95",
                      )}
                    >
                      <div className="flex flex-col gap-1">
                        <span className="uppercase tracking-wider text-[11px]">
                          {row.label}
                        </span>
                        {products.length >= 2 && (
                          <span
                            className={cn(
                              "text-[9px] uppercase tracking-widest font-mono",
                              row.hasDiff ? "text-accent" : "text-stone-400",
                            )}
                          >
                            {row.hasDiff ? "Differs" : "Shared"}
                          </span>
                        )}
                      </div>
                    </th>
                    {products.map((product) => (
                      <td
                        key={`${row.key}-${product.id}`}
                        className="border-r last:border-r-0 border-stone-200 p-4 sm:p-5"
                      >
                        {row.renderCell(product)}
                      </td>
                    ))}
                  </tr>
                ))}

                {/* Add to Bag Row */}
                <tr className="align-top bg-stone-50/40">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-r border-stone-200 bg-stone-50/95 p-4 sm:p-5 text-[11px] font-medium uppercase tracking-wider text-ink backdrop-blur-sm"
                  >
                    Add to Bag
                  </th>
                  {products.map((product) => (
                    <td
                      key={`cart-${product.id}`}
                      className="border-r last:border-r-0 border-stone-200 p-4 sm:p-5"
                    >
                      <CompareCartCell
                        product={product}
                        onAdded={(msg) => setBanner(msg)}
                      />
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
