import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Heart, ShoppingBag, Trash2 } from "lucide-react";
import { useSession } from "@/hooks/auth";
import { useWishlist, useWishlistActions } from "@/hooks/useWishlist";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/StateViews";
import { Notice } from "@/components/ui/misc";
import { formatMoney } from "@/lib/format";
import { getApiErrorMessage } from "@/lib/errors";
import { getImageSrcSet, getImageUrl, getProductCardImages } from "@/lib/images";
import { cn } from "@/lib/utils";
import { useUIStore } from "@/store/useUIStore";
import type { VariantSummary, WishlistItem } from "@/types/api";

interface PageBanner {
  tone: "success" | "error";
  text: string;
}

function WishlistItemCard({
  item,
  onNotify,
}: {
  item: WishlistItem;
  onNotify: (banner: PageBanner) => void;
}) {
  const { remove, moveToCart } = useWishlistActions();
  const openCartDrawer = useUIStore((s) => s.openCartDrawer);
  const { product } = item;
  const variants = useMemo(() => item.variants ?? [], [item.variants]);

  const colors = useMemo(() => {
    const map = new Map<number, VariantSummary["color"]>();
    for (const v of variants) {
      if (!map.has(v.color.id)) map.set(v.color.id, v.color);
    }
    return Array.from(map.values());
  }, [variants]);

  // Only pre-select a saved or single variant if it is genuinely in stock.
  const initialVariant = useMemo(() => {
    if (item.variant_id !== null) {
      const saved = variants.find((v) => v.id === item.variant_id && v.stock > 0);
      if (saved) return saved;
    }
    if (variants.length === 1 && variants[0].stock > 0) {
      return variants[0];
    }
    return null;
  }, [item.variant_id, variants]);

  const [selectedColorId, setSelectedColorId] = useState<number | null>(
    () => initialVariant?.color.id ?? (colors.length === 1 ? colors[0].id : null),
  );
  const [selectedSizeId, setSelectedSizeId] = useState<number | null>(
    () => initialVariant?.size.id ?? null,
  );
  const [itemError, setItemError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const visibleSizes = useMemo(() => {
    const filtered = selectedColorId
      ? variants.filter((v) => v.color.id === selectedColorId)
      : variants;
    const map = new Map<number, { size: VariantSummary["size"]; maxStock: number }>();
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

  const totalStock = useMemo(
    () => variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0),
    [variants],
  );
  const isSoldOut =
    variants.length > 0 ? totalStock <= 0 : product.in_stock === false;

  const { primary: image } = getProductCardImages(product.images, selectedColorId);
  const src = getImageUrl(image, "card") ?? getImageUrl(image);
  const srcSet = getImageSrcSet(image);
  const sale = product.sale_price !== null;
  const productUrl = selectedColorId
    ? `/products/${product.slug}?color=${selectedColorId}`
    : `/products/${product.slug}`;

  const availabilityLabel = isSoldOut
    ? "Sold out"
    : selectedVariant && selectedVariant.stock > 0 && selectedVariant.stock <= 3
      ? `Only ${selectedVariant.stock} left`
      : totalStock > 0 && totalStock <= 3
        ? "Low stock"
        : "In stock";

  const handleSelectColor = (colorId: number) => {
    setItemError(null);
    setSelectedColorId(colorId);
    if (selectedSizeId) {
      const stillAvailable = variants.some(
        (v) => v.color.id === colorId && v.size.id === selectedSizeId && v.stock > 0,
      );
      if (!stillAvailable) {
        setSelectedSizeId(null);
      }
    }
  };

  const handleMoveToBag = () => {
    setItemError(null);
    if (isSoldOut) {
      setItemError("This piece is currently sold out.");
      return;
    }
    if (!selectedVariant) {
      setItemError(
        colors.length > 1 && !selectedColorId
          ? "Please select a color and size before adding to your bag."
          : "Please select a size before adding to your bag.",
      );
      return;
    }
    if (selectedVariant.stock <= 0) {
      setItemError("The selected size is currently out of stock.");
      return;
    }

    moveToCart.mutate(
      { product_id: product.id, variant_id: selectedVariant.id, quantity: 1 },
      {
        onSuccess: () => {
          onNotify({
            tone: "success",
            text: `Moved "${product.name}" (${selectedVariant.color.name}, ${selectedVariant.size.name}) to your bag.`,
          });
          openCartDrawer();
        },
        onError: (err) => {
          setItemError(getApiErrorMessage(err, "Unable to move item to bag."));
        },
      },
    );
  };

  const handleRemove = () => {
    setItemError(null);
    remove.mutate(product.id, {
      onSuccess: () => {
        onNotify({ tone: "success", text: `Removed "${product.name}" from your wishlist.` });
      },
      onError: (err) => {
        setItemError(getApiErrorMessage(err, "Unable to remove item from wishlist."));
      },
    });
  };

  const isBusy = remove.isPending || moveToCart.isPending;

  return (
    <article
      className="flex flex-col border border-stone-200/80 bg-paper transition-shadow hover:shadow-sm"
      data-testid={`wishlist-item-${product.id}`}
    >
      <div className="relative aspect-[3/4] overflow-hidden bg-stone-100">
        <Link to={productUrl} className="block h-full w-full">
          {src && !imgFailed ? (
            <img
              src={src}
              srcSet={srcSet}
              sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
              alt={image?.alt || product.name}
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-stone-100 to-stone-200 text-[10px] font-mono uppercase tracking-[0.2em] text-stone-400">
              {product.category_name}
            </div>
          )}
        </Link>

        <div className="absolute left-3 top-3">
          <span
            className={cn(
              "inline-flex items-center px-2.5 py-1 text-[10px] font-medium uppercase tracking-widest",
              isSoldOut
                ? "bg-stone-800/85 text-paper"
                : availabilityLabel !== "In stock"
                  ? "bg-accent text-paper"
                  : "bg-paper/90 text-ink border border-stone-200",
            )}
          >
            {availabilityLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={handleRemove}
          disabled={isBusy}
          aria-label={`Remove ${product.name} from wishlist`}
          title="Remove from wishlist"
          className="absolute right-3 top-3 flex size-9 items-center justify-center rounded-full bg-paper/90 text-stone-600 shadow-sm transition-colors hover:bg-paper hover:text-ink disabled:opacity-50"
        >
          <Trash2 size={14} strokeWidth={1.6} />
        </button>
      </div>

      <div className="flex flex-1 flex-col justify-between p-4 sm:p-5 space-y-4">
        <div>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-stone-500">
                {product.category_name}
              </p>
              <Link
                to={productUrl}
                className="mt-1 block font-display text-lg leading-snug text-ink hover:underline"
              >
                {product.name}
              </Link>
            </div>
            <div className="text-right font-mono shrink-0">
              <div
                className={cn(
                  "text-xs",
                  sale ? "text-accent font-medium" : "text-ink",
                )}
              >
                {formatMoney(product.price_effective)}
              </div>
              {sale && (
                <div className="text-[11px] text-stone-400 line-through">
                  {formatMoney(product.base_price)}
                </div>
              )}
            </div>
          </div>

          {!isSoldOut && variants.length > 0 && (
            <div className="mt-4 space-y-3 border-t border-stone-100 pt-3">
              {colors.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[10px] uppercase tracking-widest text-stone-500">
                    Color
                    {selectedColorId &&
                      `: ${colors.find((c) => c.id === selectedColorId)?.name ?? ""}`}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {colors.map((c) => {
                      const hasColorStock = variants.some(
                        (v) => v.color.id === c.id && v.stock > 0,
                      );
                      const active = selectedColorId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          disabled={!hasColorStock}
                          onClick={() => handleSelectColor(c.id)}
                          aria-label={`Select color ${c.name}${hasColorStock ? "" : " (out of stock)"}`}
                          aria-pressed={active}
                          title={`${c.name}${hasColorStock ? "" : " — Sold out"}`}
                          className={cn(
                            "flex size-6 items-center justify-center rounded-full border transition-all",
                            active
                              ? "border-ink ring-1 ring-ink ring-offset-1"
                              : "border-stone-300 hover:border-stone-500",
                            !hasColorStock && "opacity-35 cursor-not-allowed",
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

              <div className="space-y-1.5">
                <span className="block text-[10px] uppercase tracking-widest text-stone-500">
                  Size
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {visibleSizes.map(({ size, maxStock }) => {
                    const outOfStock = maxStock <= 0;
                    const active = selectedSizeId === size.id;
                    return (
                      <button
                        key={size.id}
                        type="button"
                        disabled={outOfStock}
                        aria-pressed={active}
                        onClick={() => {
                          setItemError(null);
                          setSelectedSizeId(size.id);
                        }}
                        className={cn(
                          "min-w-[2.25rem] border px-2 py-1 text-[11px] font-mono uppercase transition-colors",
                          active
                            ? "border-ink bg-ink text-paper"
                            : outOfStock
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
            </div>
          )}
        </div>

        <div className="space-y-2.5 pt-1">
          {itemError && (
            <p role="alert" className="text-xs text-red-700 leading-snug">
              {itemError}
            </p>
          )}

          {isSoldOut ? (
            <Link
              to={productUrl}
              className="flex w-full items-center justify-center gap-2 border border-stone-300 bg-stone-50 px-4 py-2.5 text-xs uppercase tracking-widest text-stone-600 transition-colors hover:border-ink hover:text-ink"
            >
              Sold Out — View Details
            </Link>
          ) : (
            <Button
              variant="primary"
              size="md"
              className="w-full"
              loading={moveToCart.isPending}
              disabled={isBusy}
              onClick={handleMoveToBag}
            >
              <ShoppingBag size={14} strokeWidth={1.6} />
              Move to Bag
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

export function WishlistPage() {
  const { data: me } = useSession();
  const { data: wishlist, isLoading, isError, refetch, isFetching } = useWishlist();
  const { clear } = useWishlistActions();
  const [banner, setBanner] = useState<PageBanner | null>(null);

  const count = wishlist?.length ?? 0;

  const handleClearAll = () => {
    setBanner(null);
    clear.mutate(undefined, {
      onSuccess: () => {
        setBanner({ tone: "success", text: "Your wishlist has been cleared." });
      },
      onError: (err) => {
        setBanner({
          tone: "error",
          text: getApiErrorMessage(err, "Unable to clear wishlist."),
        });
      },
    });
  };

  return (
    <section className="container-editorial py-12 sm:py-16">
      <header className="mb-8 border-b border-stone-200 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-stone-500 font-medium">
            Saved Pieces
          </p>
          <h1 className="mt-1 font-display text-4xl sm:text-5xl text-ink">
            Wishlist
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-stone-600">
            {count > 0
              ? `${count} ${count === 1 ? "piece" : "pieces"} saved for later consideration`
              : "No pieces currently saved"}
            {!me && " — saved in this browser session. Sign in to sync across devices."}
          </p>
        </div>

        {count > 0 && (
          <Button
            variant="outline"
            size="sm"
            loading={clear.isPending}
            onClick={handleClearAll}
          >
            Clear Wishlist
          </Button>
        )}
      </header>

      {banner && (
        <div className="mb-6">
          <Notice tone={banner.tone === "error" ? "error" : "info"}>
            {banner.text}
          </Notice>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="aspect-[3/4] animate-pulse bg-stone-100 border border-stone-200/70"
            />
          ))}
        </div>
      ) : isError ? (
        <ErrorState
          title="Wishlist unavailable"
          message="We were unable to load your saved pieces. Please check your network connection and try again."
          onRetry={() => refetch()}
          isRetrying={isFetching}
          secondaryAction={{ label: "Discover New Arrivals", href: "/new" }}
        />
      ) : wishlist && wishlist.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {wishlist.map((item) => (
            <WishlistItemCard
              key={item.product.id}
              item={item}
              onNotify={setBanner}
            />
          ))}
        </div>
      ) : (
        <div className="py-16 text-center border border-stone-200/80 bg-paper p-12">
          <div className="flex size-12 items-center justify-center rounded-full bg-stone-100 mx-auto mb-4 text-stone-400">
            <Heart size={20} strokeWidth={1.5} />
          </div>
          <h2 className="font-display text-2xl text-ink">
            Your wishlist is empty
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-stone-500 max-w-sm mx-auto leading-relaxed">
            Curate your personal wardrobe edit by tapping the heart on any garment
            across our collections.
          </p>
          <Link
            to="/new"
            className="mt-6 inline-flex items-center gap-2 bg-ink text-paper px-6 py-3 text-xs uppercase tracking-widest font-medium hover:bg-stone-800 transition-colors"
          >
            Discover New Arrivals <ArrowRight size={13} />
          </Link>
        </div>
      )}
    </section>
  );
}
