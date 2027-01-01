// Mock API adapter. Implements the DRF contract the real backend will serve
// (same URLs, same response shapes) so the frontend is interchangeable:
// flip VITE_USE_MOCKS=off and the same axios client hits Django.
//
// Deliberately a little rough around "real" backend concerns (no password
// hashing, tokens are tagged strings) — it exists to make the UI real, not to
// be a security reference. Emails are simulated: endpoints that would send
// email return a `demo_*` token instead, which the UI surfaces as a banner.

import type { AxiosResponse } from "axios";
import { AxiosError } from "axios";
import type { InternalAxiosRequestConfig } from "axios";
import type { DBState, DBProduct, DBVariant, DBUser, DBCartItem, DBWishItem, DBOrder, DBOutfit, DBOutfitItem, DBBackInStockSubscription, DBReview } from "./db";

import { getDB, saveDB } from "./db";
import { nextId } from "./seed";
import { placeholderImage } from "@/lib/format";
import {
  ADJUSTMENT_REASON_LABELS,
  escapeCsvField,
  getStockStatus,
  MOVEMENT_TYPE_LABELS,
  STOCK_STATUS_LABELS,
} from "@/lib/inventory";
import type {
  InventoryAdjustment,
  InventoryAdjustmentReason,
  InventoryMovementType,
} from "@/types/api";
import type {
  Address,
  BackInStockStatus,
  BackInStockSubscription,
  Cart,
  CartItem,
  Category,
  Collection,
  Coupon,
  CouponValidation,
  Customer,
  DashboardStats,
  Order,
  OrderItem,
  OrderStatus,
  Paginated,
  ProductDetail,
  ProductSummary,
  RatingDistribution,
  Review,
  ReviewStatus,
  ShippingQuote,
  StoreSettings,
  User,
  WishlistItem,
} from "@/types/api";
import { ORDER_STATUSES, VALID_ORDER_TRANSITIONS } from "@/types/api";

type MockRoute = {
  method: string;
  pattern: RegExp;
  handler: (ctx: Ctx, match: RegExpMatchArray) => unknown;
};

interface Ctx {
  db: DBState;
  me: DBUser | null;
  body: Record<string, unknown>;
  query: URLSearchParams;
  headers: Record<string, string>;
}

const ACCESS_TTL_MS = 2 * 60 * 1000;const ACCESS_PREFIX = "mock-access.";
const REFRESH_PREFIX = "mock-refresh.";

// --- auth helpers ----------------------------------------------------------

function issueAccess(userId: number): string {
  const now = Date.now();
  return `${ACCESS_PREFIX}${userId}.${now}.${now + ACCESS_TTL_MS}.${Math.random().toString(36).slice(2)}`;
}

function issueRefresh(db: DBState, userId: number): string {
  const token = `${REFRESH_PREFIX}${userId}.${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  db.refreshTokens.push({ token, user_id: userId });
  saveDB();
  return token;
}

function decodeAccess(token: string): DBUser | null {
  if (!token.startsWith(ACCESS_PREFIX)) return null;
  const [, uid, , exp] = token.split(".");
  const db = getDB();
  const user = db.users.find((u) => u.id === Number(uid));
  if (!user) return null;
  if (Date.now() > Number(exp)) return null;
  return user;
}

function decodeRefresh(db: DBState, token: string): DBUser | null {
  if (!token.startsWith(REFRESH_PREFIX)) return null;
  const [, uid] = token.split(".");
  if (!db.refreshTokens.some((t) => t.token === token)) return null;
  return db.users.find((u) => u.id === Number(uid)) ?? null;
}

// --- response helpers ------------------------------------------------------

function ok(status: number, data: unknown, headers?: Record<string, string>): AxiosResponse {
  return {
    status,
    statusText: String(status),
    data,
    headers: headers ?? { "content-type": "application/json" },
    config: {} as InternalAxiosRequestConfig,
  };
}

function fail(status: number, data: unknown): never {
  const err = new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_REQUEST,
    {} as InternalAxiosRequestConfig,
    undefined,
    ok(status, data) as never
  );
  throw err;
}

function cartQuantity(value: unknown): number {
  const qty = typeof value === "string" ? Number(value) : value;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1) {
    fail(400, errField("quantity", "Quantity must be a positive integer."));
  }
  return qty;
}

function errField(field: string, message: string): Record<string, string[]> {
  return { [field]: [message] };
}

// --- catalog helpers -------------------------------------------------------

const centsToStr = (c: number): string => (c / 100).toFixed(2);

function effectiveCents(p: DBProduct, v: DBVariant): number {
  return v.price_override_cents ?? p.sale_price_cents ?? p.base_price_cents;
}

function unitsSold(db: DBState, productId: number): number {
  return db.orders
    .filter((o) => !["pending", "cancelled", "refunded"].includes(o.status))
    .flatMap((o) => o.items.filter((i) => i.product_name))
    .filter((i) => i.product_name && db.products.find((p) => p.id === productId)?.name === i.product_name)
    .reduce((s, i) => s + i.quantity, 0);
}

const NEW_WINDOW_DAYS = 30;

function isNew(p: DBProduct): boolean {
  return p.is_new || Date.now() - new Date(p.created_at).getTime() < NEW_WINDOW_DAYS * 864e5;
}

function productSummary(db: DBState, p: DBProduct): ProductSummary {
  const sale = p.sale_price_cents !== null;
  const selling = unitsSold(db, p.id) > 0;
  const inStock = p.variants.some((v) => v.stock > 0);
  const badges: ProductSummary["badges"] = [];
  if (!inStock) {
    badges.push("SOLD OUT");
  } else {
    if (isNew(p)) badges.push("NEW");
    if (sale) badges.push("SALE");
    if (selling) badges.push("BESTSELLER");
  }
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    tagline: p.tagline,
    base_price: centsToStr(p.base_price_cents),
    sale_price: p.sale_price_cents !== null ? centsToStr(p.sale_price_cents) : null,
    price_effective: centsToStr(p.sale_price_cents ?? p.base_price_cents),
    category: p.category_id,
    category_name: db.categories.find((c) => c.id === p.category_id)?.name ?? "",
    category_slug: db.categories.find((c) => c.id === p.category_id)?.slug ?? "",
    is_featured: p.is_featured,
    is_new: isNew(p),
    in_stock: inStock,
    images: [...p.images].sort((a, b) => a.position - b.position),
    colors: db.colors.filter((c) => p.colors.includes(c.id)),
    sizes: db.sizes.filter((s) => p.variants.some((v) => v.size_id === s.id)),
    min_price: centsToStr(Math.min(...p.variants.map((v) => effectiveCents(p, v)))),
    badges,
  };
}

function variantSummary(db: DBState, p: DBProduct, v: DBVariant) {
  return {
    id: v.id,
    sku: v.sku,
    price: v.price_override_cents !== null ? centsToStr(v.price_override_cents) : null,
    price_effective: centsToStr(effectiveCents(p, v)),
    stock: v.stock,
    color: db.colors.find((c) => c.id === v.color_id)!,
    size: db.sizes.find((s) => s.id === v.size_id)!,
  };
}

function hasVerifiedPurchase(db: DBState, userId: number | null | undefined, p: DBProduct): boolean {
  if (!userId) return false;
  const validStatuses = new Set(["paid", "processing", "shipped", "delivered"]);
  const invalidPay = new Set(["failed", "cancelled", "refunded", "expired"]);
  return db.orders.some(
    (o) =>
      o.user_id === userId &&
      validStatuses.has(o.status) &&
      !invalidPay.has((o.payment_status ?? "").toLowerCase()) &&
      o.items.some((it) => it.product_name === p.name)
  );
}

function reviewShape(db: DBState, r: DBReview, me: DBUser | null): Review {
  const prod = db.products.find((p) => p.id === r.product);
  const isOwner = Boolean(me && r.user_id === me.id);
  const canSeeNote = Boolean(me?.is_staff || isOwner);
  return {
    id: r.id,
    product: r.product,
    product_name: r.product_name,
    product_slug: r.product_slug ?? prod?.slug,
    user_name: r.user_name,
    rating: r.rating,
    comment: r.comment,
    status: r.status,
    verified_purchase: Boolean(r.verified_purchase),
    moderation_note: canSeeNote ? (r.moderation_note ?? "") : "",
    is_owner: isOwner,
    created_at: r.created_at,
    updated_at: r.updated_at ?? r.created_at,
  };
}

function computeRatingSummary(db: DBState, productId: number) {
  const approved = db.reviews.filter((r) => r.product === productId && r.status === "approved");
  const dist: RatingDistribution = { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 };
  for (const r of approved) {
    const key = String(r.rating) as keyof RatingDistribution;
    if (key in dist) dist[key] += 1;
  }
  const avg = approved.length
    ? Math.round((approved.reduce((s, r) => s + r.rating, 0) / approved.length) * 10) / 10
    : null;
  return {
    approved: approved.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    average_rating: avg,
    review_count: approved.length,
    rating_distribution: dist,
  };
}

function productDetail(db: DBState, p: DBProduct, me: DBUser | null = null): ProductDetail {
  const summary = computeRatingSummary(db, p.id);
  const mine = me ? db.reviews.find((r) => r.product === p.id && r.user_id === me.id) : undefined;
  return {
    ...productSummary(db, p),
    description: p.description,
    care: p.care,
    fit: p.fit,
    variants: p.variants.map((v) => variantSummary(db, p, v)),
    collection_ids: db.collections.filter((c) => c.product_ids.includes(p.id)).map((c) => c.id),
    average_rating: summary.average_rating,
    review_count: summary.review_count,
    rating_distribution: summary.rating_distribution,
    reviews: summary.approved.slice(0, 10).map((r) => reviewShape(db, r, me)),
    my_review: mine ? reviewShape(db, mine, me) : null,
  };
}

function productBySlug(db: DBState, slug: string): DBProduct | null {
  return db.products.find((p) => p.slug === slug) ?? null;
}

function outfitPricing(db: DBState, o: DBOutfit, selectedCount?: number) {
  const items = o.items
    .map((it) => {
      const p = db.products.find((prod) => prod.id === it.product_id);
      return p ? { it, p } : null;
    })
    .filter((item): item is { it: DBOutfitItem; p: DBProduct } => Boolean(item));

  const subtotalCents = items.reduce((sum, item) => {
    return sum + (item.p.sale_price_cents ?? item.p.base_price_cents);
  }, 0);

  const count = selectedCount ?? items.length;
  const req = o.bundle_min_items > 0 ? o.bundle_min_items : items.length;
  const eligible =
    o.bundle_discount_type !== "none" &&
    Number(o.bundle_discount_value) > 0 &&
    count >= req &&
    count > 0;

  let discountCents = 0;
  let savingsLabel = "";
  if (eligible) {
    if (o.bundle_discount_type === "percent") {
      discountCents = Math.round(subtotalCents * (Number(o.bundle_discount_value) / 100));
      savingsLabel = `Bundle Savings: ${o.bundle_discount_value}% Off`;
    } else if (o.bundle_discount_type === "fixed") {
      discountCents = Math.min(Math.round(Number(o.bundle_discount_value) * 100), subtotalCents);
      savingsLabel = `Bundle Savings: ₱${o.bundle_discount_value} Off`;
    }
  }
  const finalCents = Math.max(0, subtotalCents - discountCents);

  return {
    is_eligible: eligible,
    bundle_discount_type: o.bundle_discount_type,
    bundle_discount_value: o.bundle_discount_value,
    discount_amount: centsToStr(discountCents),
    subtotal: centsToStr(subtotalCents),
    final_total: centsToStr(finalCents),
    savings_label: savingsLabel,
    required_items_count: req,
  };
}

function outfitSummary(db: DBState, o: DBOutfit) {
  const bp = outfitPricing(db, o);
  return {
    id: o.id,
    name: o.name,
    slug: o.slug,
    description: o.description,
    cover_image: o.cover_image,
    cover_image_alt: o.cover_image_alt,
    hero_image: o.hero_image,
    status: o.status,
    is_featured: o.is_featured,
    sort_order: o.sort_order,
    bundle_discount_type: o.bundle_discount_type,
    bundle_discount_value: o.bundle_discount_value,
    bundle_min_items: o.bundle_min_items,
    items_count: o.items.length,
    items: o.items.map((it) => {
      const p = db.products.find((prod) => prod.id === it.product_id);
      return {
        id: it.id,
        product_id: it.product_id,
        product_name: p?.name ?? "",
        product_slug: p?.slug ?? "",
        price: p ? centsToStr(p.sale_price_cents ?? p.base_price_cents) : "0.00",
        is_featured_item: it.is_featured_item,
        styling_note: it.styling_note,
      };
    }),
    total_price: bp.subtotal,
    bundle_pricing: bp,
    created_at: o.created_at,
    updated_at: o.updated_at,
  };
}

function outfitDetail(db: DBState, o: DBOutfit) {
  return {
    ...outfitSummary(db, o),
    gallery_images: o.gallery_images ?? [],
    items: o.items.map((it) => {
      const p = db.products.find((prod) => prod.id === it.product_id);
      return {
        id: it.id,
        product: p ? productDetail(db, p) : null,
        position: it.position,
        styling_note: it.styling_note,
        is_featured_item: it.is_featured_item,
      };
    }),
  };
}


function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

// --- cart helpers ----------------------------------------------------------

function ownerKey(me: DBUser | null, headers?: Record<string, string>): string | number {
  if (me) return me.id;
  const h = headers ?? {};
  const guestHeader = h["x-guest-session-id"] || h["X-Guest-Session-ID"];
  return guestHeader ? `guest:${guestHeader}` : "guest";
}

function joinCartItem(db: DBState, raw: DBCartItem): CartItem | null {
  const v = db.products.flatMap((p) => p.variants.map((vv) => ({ vv, p }))).find((x) => x.vv.id === raw.variant_id);
  if (!v) return null;
  return {
    id: raw.id,
    variant: variantSummary(db, v.p, v.vv),
    product_name: v.p.name,
    product_slug: v.p.slug,
    image: v.p.images.find((im) => im.color === v.vv.color_id)?.image ?? v.p.images[0]?.image ?? null,
    unit_price: centsToStr(effectiveCents(v.p, v.vv)),
    quantity: Math.min(raw.quantity, v.vv.stock),
    available_stock: v.vv.stock,
  };
}

function getCart(db: DBState, me: DBUser | null, headers?: Record<string, string>): Cart {
  const key = String(ownerKey(me, headers));
  const raw = db.carts[key] ?? [];
  const items = raw.map((r) => joinCartItem(db, r)).filter((i): i is CartItem => i !== null);
  db.carts[key] = raw.filter((r) => items.some((i) => i.id === r.id));
  saveDB();
  const subtotal = items.reduce((s, i) => s + Math.round(parseFloat(i.unit_price) * 100) * i.quantity, 0);
  return {
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal: centsToStr(subtotal),
    items,
  };
}

function normalizeWishList(db: DBState, key: string): DBWishItem[] {
  const raw = db.wishes[key] ?? [];
  const out: DBWishItem[] = [];
  const seen = new Set<number>();
  for (const entry of raw) {
    const pid = typeof entry === "number" ? entry : entry.product_id;
    if (seen.has(pid)) continue;
    if (!db.products.some((p) => p.id === pid)) continue;
    seen.add(pid);
    out.push(
      typeof entry === "number"
        ? { id: nextId(db.seq, "wish"), product_id: pid, variant_id: null, created_at: new Date().toISOString() }
        : {
            id: entry.id ?? nextId(db.seq, "wish"),
            product_id: pid,
            variant_id: entry.variant_id ?? null,
            created_at: entry.created_at || new Date().toISOString(),
          },
    );
  }
  return out;
}

function getWishlist(db: DBState, key: string): WishlistItem[] {
  const entries = normalizeWishList(db, key);
  db.wishes[key] = entries;
  return entries
    .map<WishlistItem | null>((entry, idx) => {
      const p = db.products.find((pp) => pp.id === entry.product_id);
      if (!p) return null;
      return {
        id: entry.id ?? idx + 1,
        product: productSummary(db, p),
        variant_id: entry.variant_id ?? null,
        variants: p.variants.map((v) => variantSummary(db, p, v)),
        created_at: entry.created_at,
      };
    })
    .filter((i): i is WishlistItem => i !== null);
}

function orderForUser(db: DBState, userId: number): Order[] {
  return db.orders
    .filter((o) => o.user_id === userId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(orderShape);
}

function orderShape(o: DBOrder): Order {
  return {
    id: o.id,
    order_number: o.order_number,
    status: o.status,
    items: o.items,
    subtotal: o.subtotal,
    shipping: o.shipping,
    discount: o.discount,
    tax: o.tax,
    total: o.total,
    coupon_code: o.coupon_code,
    shipping_address: o.shipping_address,
    billing_address: o.billing_address,
    billing_same_as_shipping: o.billing_same_as_shipping,
    shipping_method: o.shipping_method,
    payment_method: o.payment_method,
    payment_provider: o.payment_provider,
    payment_reference: o.payment_reference,
    payment_transaction_id: o.payment_transaction_id,
    payment_status:
      o.payment_status ??
      (["paid", "processing", "shipped", "delivered"].includes(o.status)
        ? "paid"
        : ["cancelled", "refunded", "failed", "expired"].includes(o.status)
          ? o.status
          : "pending"),
    is_stock_deducted: o.is_stock_deducted,
    tracking_number: o.tracking_number,
    carrier: o.carrier,
    timeline: o.timeline,
    created_at: o.created_at,
    customer_email: o.customer_email,
    customer_name: o.customer_name,
    idempotency_key: o.idempotency_key ?? null,
  };
}

function validateCoupon(db: DBState, code: string | null, subtotalCents: number): CouponValidation | null {
  if (!code) return null;
  const coupon = db.coupons.find((c) => c.code.toUpperCase() === code.toUpperCase());
  if (!coupon) return { valid: false, code, type: "percent", value: 0, discount: "0.00", error: "Code not recognized." };
  if (!coupon.is_active) return { valid: false, code, type: "percent", value: 0, discount: "0.00", error: "This code is no longer active." };
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now())
    return { valid: false, code, type: "percent", value: 0, discount: "0.00", error: "This code has expired." };
  if (coupon.max_uses !== null && coupon.uses >= coupon.max_uses)
    return { valid: false, code, type: "percent", value: 0, discount: "0.00", error: "This code has reached its usage limit." };
  const minCents = Math.round(parseFloat(coupon.min_order_value) * 100);
  if (subtotalCents < minCents)
    return {
      valid: false,
      code,
      type: coupon.type,
      value: coupon.value,
      discount: "0.00",
      error: `Minimum order of ${centsToStr(minCents)} required.`,
    };
  const discountCents =
    coupon.type === "percent" ? Math.round((subtotalCents * coupon.value) / 100) : Math.min(Math.round(coupon.value * 100), subtotalCents);
  return { valid: true, code: coupon.code, type: coupon.type, value: coupon.value, discount: centsToStr(discountCents), error: null };
}

// --- shipping --------------------------------------------------------------

function shippingMethods(db: DBState): ShippingQuote {
  const flat = Math.round(parseFloat(db.settings.shipping_flat_rate) * 100);
  return {
    free_shipping_threshold: db.settings.free_shipping_threshold,
    tax_rate: db.settings.tax_rate,
    currency: db.settings.currency,
    methods: [
      { id: "standard", label: "Standard", price: centsToStr(flat), eta: "3–5 business days" },
      { id: "express", label: "Express", price: centsToStr(flat * 2), eta: "1–2 business days" },
    ],
  };
}

function shippingCost(db: DBState, method: string, subtotalCents: number): number {
  const free = db.settings.free_shipping_threshold ? Math.round(parseFloat(db.settings.free_shipping_threshold) * 100) : null;
  if (free !== null && subtotalCents >= free && method === "standard") return 0;
  const flat = Math.round(parseFloat(db.settings.shipping_flat_rate) * 100);
  return method === "express" ? flat * 2 : flat;
}

// --- products query --------------------------------------------------------

function categoryWithDescendants(db: DBState, slug: string): number[] {
  const cat = db.categories.find((c) => c.slug === slug);
  if (!cat) return [];
  return [cat.id, ...db.categories.filter((c) => c.parent === cat.id).map((c) => c.id)];
}

function queryProducts(db: DBState, q: URLSearchParams): Paginated<ProductSummary> {
  let list = [...db.products];
  const idsParam = q.get("ids");
  if (idsParam) {
    const ids = idsParam.split(",").map(Number);
    list = list.filter((p) => ids.includes(p.id));
  }
  const catSlug = q.get("category");
  if (catSlug) {
    const ids = categoryWithDescendants(db, catSlug);
    list = list.filter((p) => ids.includes(p.category_id));
  }
  const collSlug = q.get("collection");
  if (collSlug) {
    const coll = db.collections.find((c) => c.slug === collSlug);
    if (coll) list = list.filter((p) => coll.product_ids.includes(p.id));
  }
  const color = q.get("color");
  if (color) {
    const ids = color.split(",").map(Number);
    list = list.filter((p) => p.variants.some((v) => ids.includes(v.color_id)));
  }
  const size = q.get("size");
  if (size) {
    const ids = size.split(",").map(Number);
    list = list.filter((p) => p.variants.some((v) => ids.includes(v.size_id)));
  }
  const minP = q.get("min_price");
  const maxP = q.get("max_price");
  if (minP || maxP) {
    list = list.filter((p) => {
      const cents = Math.min(...p.variants.map((v) => effectiveCents(p, v)));
      if (minP && cents < Math.round(parseFloat(minP) * 100)) return false;
      if (maxP && cents > Math.round(parseFloat(maxP) * 100)) return false;
      return true;
    });
  }
  if (q.get("in_stock") === "true" || q.get("in_stock") === "1") {
    list = list.filter((p) => p.variants.some((v) => v.stock > 0));
  }
  const text = q.get("q");
  if (text) {
    const needle = text.toLowerCase().trim();
    list = list.filter((p) => {
      const cat = db.categories.find((c) => c.id === p.category_id);
      const catName = cat?.name.toLowerCase() ?? "";
      const catSlug = cat?.slug.toLowerCase() ?? "";
      const colorNames = db.colors.filter((c) => p.colors.includes(c.id)).map((c) => c.name.toLowerCase());
      return (
        p.name.toLowerCase().includes(needle) ||
        p.tagline.toLowerCase().includes(needle) ||
        p.description.toLowerCase().includes(needle) ||
        catName.includes(needle) ||
        catSlug.includes(needle) ||
        colorNames.some((c) => c.includes(needle))
      );
    });
  }
  if (q.get("new")) list = list.filter((p) => isNew(p));
  if (q.get("featured")) list = list.filter((p) => p.is_featured);

  const sort = q.get("sort") ?? "featured";
  switch (sort) {
    case "newest":
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      break;
    case "price-asc":
      list.sort(
        (a, b) => Math.min(...a.variants.map((v) => effectiveCents(a, v))) - Math.min(...b.variants.map((v) => effectiveCents(b, v)))
      );
      break;
    case "price-desc":
      list.sort(
        (a, b) => Math.min(...b.variants.map((v) => effectiveCents(b, v))) - Math.min(...a.variants.map((v) => effectiveCents(a, v)))
      );
      break;
    case "bestselling":
      list.sort((a, b) => unitsSold(db, b.id) - unitsSold(db, a.id));
      break;
    default:
      list.sort((a, b) => Number(b.is_featured) - Number(a.is_featured) || b.id - a.id);
  }

  const page = Math.max(1, Number(q.get("page")) || 1);
  const pageSize = 24;
  const results = list.slice((page - 1) * pageSize, page * pageSize).map((p) => productSummary(db, p));
  return { count: list.length, next: page * pageSize < list.length ? `page=${page + 1}` : null, previous: page > 1 ? `page=${page - 1}` : null, results };
}

// --- orders creation -------------------------------------------------------

function buildOrder(
  db: DBState,
  me: DBUser | null,
  body: {
    customer_email?: string;
    customer_name?: string;
    shipping_address: Order["shipping_address"];
    billing_address: Order["billing_address"];
    billing_same_as_shipping: boolean;
    shipping_method: string;
    coupon_code: string | null;
    payment: { provider: string; method: string; last4?: string };
    idempotency_key?: string;
  },
  headers?: Record<string, string>
): Order {
  const idempotencyKey =
    headers?.["idempotency-key"] ||
    headers?.["Idempotency-Key"] ||
    headers?.["IDEMPOTENCY-KEY"] ||
    body.idempotency_key;

  if (idempotencyKey) {
    const existing = db.orders.find((o) => o.idempotency_key === idempotencyKey);
    if (existing) {
      return orderShape(existing);
    }
  }

  const owner = String(ownerKey(me, headers));
  const raw = db.carts[owner] ?? [];
  const items = raw.map((r) => joinCartItem(db, r)).filter((i): i is CartItem => i !== null);
  if (!items.length) fail(400, { detail: "Cart is empty." });

  for (const item of items) {
    const v = db.products.flatMap((p) => p.variants).find((vv) => vv.id === item.variant.id);
    if (!v) fail(400, { detail: "Variant is no longer available." });
    if (v.stock < item.quantity) {
      fail(400, { stock: [`Only ${v.stock} available for ${v.sku}.`] });
    }
  }

  const subtotalC = items.reduce((s, i) => s + Math.round(parseFloat(i.unit_price) * 100) * i.quantity, 0);
  const coupon = validateCoupon(db, body.coupon_code, subtotalC);
  if (body.coupon_code && (!coupon || !coupon.valid)) {
    fail(400, { coupon: [coupon?.error ?? "Invalid coupon."] });
  }
  const discountC = coupon && coupon.valid ? Math.round(parseFloat(coupon.discount) * 100) : 0;
  const shippingC = shippingCost(db, body.shipping_method, subtotalC - discountC);
  const taxC = Math.round((subtotalC - discountC + shippingC) * db.settings.tax_rate);
  const totalC = Math.max(0, subtotalC - discountC) + shippingC + taxC;

  const last4 = body.payment.last4 ?? "4242";
  const orderNumber = `ST-${1000 + db.seq.order * 17}`;
  db.seq.order++;
  const orderEmail = body.customer_email || me?.email || body.shipping_address.recipient || "";
  const orderName = body.customer_name || (me ? `${me.first_name} ${me.last_name}`.trim() : body.shipping_address.recipient) || "";
  const order: DBOrder = {
    id: db.seq.order,
    order_number: orderNumber,
    status: "paid",
    items: items.map(
      (i, idx): OrderItem => ({
        id: idx + 1,
        product_name: i.product_name,
        sku: i.variant.sku,
        color_name: i.variant.color.name,
        size_name: i.variant.size.name,
        unit_price: i.unit_price,
        quantity: i.quantity,
        image: i.image,
      })
    ),
    subtotal: centsToStr(subtotalC),
    shipping: centsToStr(shippingC),
    discount: centsToStr(discountC),
    tax: centsToStr(taxC),
    total: centsToStr(totalC),
    coupon_code: coupon && coupon.valid ? coupon.code : null,
    shipping_address: body.shipping_address,
    billing_address: body.billing_same_as_shipping ? body.shipping_address : body.billing_address,
    billing_same_as_shipping: body.billing_same_as_shipping,
    shipping_method: body.shipping_method,
    payment_method: `${body.payment.provider} ${body.payment.method ?? "card"} •••• ${last4}`,
    payment_provider: body.payment.provider || "mock",
    payment_reference: `mock_cs_${orderNumber}`,
    payment_status: "paid",
    is_stock_deducted: true,
    tracking_number: null,
    carrier: null,
    timeline: [
      { status: "pending", at: new Date().toISOString(), note: null },
      { status: "paid", at: new Date().toISOString(), note: "Payment confirmed" },
    ],
    created_at: new Date().toISOString(),
    customer_email: orderEmail,
    customer_name: orderName,
    user_id: me?.id ?? null,
    idempotency_key: idempotencyKey ?? null,
  };

  // deduct stock
  for (const item of items) {
    const v = db.products.flatMap((p) => p.variants).find((vv) => vv.id === item.variant.id);
    if (v) v.stock = Math.max(0, v.stock - item.quantity);
  }
  if (coupon && coupon.valid) {
    const c = db.coupons.find((c) => c.code === coupon.code);
    if (c) c.uses++;
  }
  db.orders.push(order);
  db.carts[owner] = [];
  saveDB();
  return orderShape(order);
}

// --- admin -----------------------------------------------------------------

function backInStockShape(db: DBState, sub: DBBackInStockSubscription): BackInStockSubscription {
  const product = db.products.find((p) => p.id === sub.product_id);
  const variant = product?.variants.find((v) => v.id === sub.variant_id);
  const colorName = variant ? (db.colors.find((c) => c.id === variant.color_id)?.name ?? "") : "";
  const sizeName = variant ? (db.sizes.find((s) => s.id === variant.size_id)?.name ?? "") : "";
  return {
    id: sub.id,
    email: sub.email,
    product_id: sub.product_id,
    product_name: product?.name ?? "Product",
    product_slug: product?.slug ?? "",
    variant_id: sub.variant_id,
    sku: variant?.sku ?? "",
    color_name: colorName,
    size_name: sizeName,
    variant_stock: variant?.stock ?? 0,
    status: sub.status,
    created_at: sub.created_at,
    notified_at: sub.notified_at,
  };
}

function notifyMockBackInStock(db: DBState, variantId: number, prevStock: number, newStock: number): number {
  if (prevStock > 0 || newStock <= 0) return 0;
  const now = new Date().toISOString();
  let notified = 0;
  for (const sub of db.backInStock) {
    if (sub.variant_id === variantId && sub.status === "active") {
      sub.status = "notified";
      sub.notified_at = now;
      notified += 1;
    }
  }
  return notified;
}

function dashboardStats(db: DBState): DashboardStats {
  const revenueStatuses: OrderStatus[] = ["paid", "processing", "shipped", "delivered"];
  const invalidPaymentStatuses = new Set(["failed", "cancelled", "refunded", "expired"]);
  const counted = db.orders.filter(
    (o) =>
      revenueStatuses.includes(o.status) &&
      !invalidPaymentStatuses.has((o.payment_status ?? "").toLowerCase())
  );
  const revenueTotal = counted.reduce((s, o) => s + Math.round(parseFloat(o.total) * 100), 0);
  const since30 = Date.now() - 30 * 864e5;
  const recentPaid = counted.filter((o) => new Date(o.created_at).getTime() >= since30);
  const recentRevenue = recentPaid.reduce((s, o) => s + Math.round(parseFloat(o.total) * 100), 0);
  const byStatus = Object.fromEntries(ORDER_STATUSES.map((st) => [st, db.orders.filter((o) => o.status === st).length])) as Record<
    OrderStatus,
    number
  >;

  const totalOrders = db.orders.length;
  const paidOrdersCount = revenueStatuses.reduce((sum, st) => sum + (byStatus[st] ?? 0), 0);
  const pendingOrders = (byStatus.pending ?? 0) + (byStatus.requires_action ?? 0);
  const awaitingFulfillmentOrders = (byStatus.paid ?? 0) + (byStatus.processing ?? 0);
  const completedOrders = byStatus.delivered ?? 0;
  const cancelledOrders =
    (byStatus.cancelled ?? 0) + (byStatus.refunded ?? 0) + (byStatus.failed ?? 0) + (byStatus.expired ?? 0);

  const top: Record<string, { units: number; revenue: number }> = {};
  for (const o of counted) {
    for (const it of o.items) {
      const key = it.product_name;
      top[key] = top[key] ?? { units: 0, revenue: 0 };
      top[key].units += it.quantity;
      top[key].revenue += Math.round(parseFloat(it.unit_price) * 100) * it.quantity;
    }
  }
  const threshold = db.settings.low_stock_threshold;
  const allVariants = db.products.flatMap((p) => p.variants);
  const totalAvailableStock = allVariants.reduce((sum, v) => sum + v.stock, 0);
  const outOfStockVariantsCount = allVariants.filter((v) => v.stock === 0).length;
  const lowStockVariantsCount = allVariants.filter((v) => v.stock > 0 && v.stock <= (v.low_stock_threshold ?? threshold)).length;
  const inStockVariantsCount = allVariants.filter((v) => v.stock > (v.low_stock_threshold ?? threshold)).length;
  const estimatedInventoryValueCents = db.products.reduce(
    (sum, p) =>
      sum +
      p.variants.reduce(
        (vs, v) => vs + v.stock * (v.price_override_cents ?? p.sale_price_cents ?? p.base_price_cents),
        0
      ),
    0
  );

  let outOfStockProductsCount = 0;
  let lowStockProductsCount = 0;
  for (const p of db.products) {
    const productTotalStock = p.variants.reduce((sum, v) => sum + v.stock, 0);
    if (productTotalStock === 0) {
      outOfStockProductsCount += 1;
    } else if (p.variants.some((v) => v.stock <= (v.low_stock_threshold ?? threshold))) {
      lowStockProductsCount += 1;
    }
  }

  const lowStock = db.products.flatMap((p) =>
    p.variants
      .filter((v) => v.stock <= (v.low_stock_threshold ?? threshold))
      .map((v) => ({
        variant_id: v.id,
        product_id: p.id,
        sku: v.sku,
        product_name: p.name,
        color_name: db.colors.find((c) => c.id === v.color_id)?.name ?? "",
        size_name: db.sizes.find((s) => s.id === v.size_id)?.name ?? "",
        stock: v.stock,
        threshold: v.low_stock_threshold ?? threshold,
        is_out_of_stock: v.stock === 0,
      }))
  );

  return {
    currency: db.settings.currency || "PHP",
    revenue_total: centsToStr(revenueTotal),
    revenue_30d: centsToStr(recentRevenue),
    orders_30d: recentPaid.length,
    total_orders: totalOrders,
    paid_orders_count: paidOrdersCount,
    pending_orders: pendingOrders,
    awaiting_fulfillment_orders: awaitingFulfillmentOrders,
    completed_orders: completedOrders,
    cancelled_orders: cancelledOrders,
    orders_by_status: byStatus,
    top_products: Object.entries(top)
      .sort((a, b) => b[1].revenue - a[1].revenue || b[1].units - a[1].units)
      .slice(0, 5)
      .map(([name, v]) => ({ name, units: v.units, revenue: centsToStr(v.revenue) })),
    low_stock_threshold: threshold,
    total_products: db.products.length,
    total_variants: allVariants.length,
    total_available_stock: totalAvailableStock,
    in_stock_variants_count: inStockVariantsCount,
    estimated_inventory_value: centsToStr(estimatedInventoryValueCents),
    low_stock_variants_count: lowStockVariantsCount,
    out_of_stock_variants_count: outOfStockVariantsCount,
    low_stock_products_count: lowStockProductsCount,
    out_of_stock_products_count: outOfStockProductsCount,
    low_stock: lowStock.sort((a, b) => a.stock - b.stock || a.variant_id - b.variant_id).slice(0, 50),
    recent_orders: [...db.orders].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6).map(orderShape),
    customer_count: db.users.filter((u) => !u.is_staff).length,
  };
}

function buildMockInventoryRows(db: DBState, query: URLSearchParams) {
  const rawThreshold = query.get("threshold");
  const hasOverride = rawThreshold !== null && rawThreshold.trim() !== "";
  let defaultThreshold = db.settings.low_stock_threshold;
  if (hasOverride) {
    const parsed = Number(rawThreshold);
    if (!Number.isInteger(parsed) || parsed < 0) {
      fail(400, { threshold: ["Low-stock threshold must be a non-negative integer."] });
    }
    defaultThreshold = parsed;
  }

  let rows = db.products.flatMap((p) => {
    const cat = db.categories.find((c) => c.id === p.category_id);
    return p.variants.map((v) => {
      const col = db.colors.find((c) => c.id === v.color_id);
      const sz = db.sizes.find((s) => s.id === v.size_id);
      const unitCents = v.price_override_cents ?? p.sale_price_cents ?? p.base_price_cents;
      const effThreshold = hasOverride ? defaultThreshold : (v.low_stock_threshold ?? defaultThreshold);
      const status = getStockStatus(v.stock, effThreshold);
      return {
        variant_id: v.id,
        sku: v.sku,
        product_id: p.id,
        product_name: p.name,
        category_id: p.category_id,
        category_name: cat?.name ?? "",
        category_slug: cat?.slug ?? "",
        color_id: v.color_id,
        color_name: col?.name ?? "",
        size_id: v.size_id,
        size_name: sz?.name ?? "",
        size_sort_order: sz?.sort_order ?? 0,
        price_cents: unitCents,
        price: centsToStr(unitCents),
        stock_value: centsToStr(unitCents * v.stock),
        stock: v.stock,
        status,
        status_rank: status === "out_of_stock" ? 0 : status === "low_stock" ? 1 : 2,
        low: v.stock <= effThreshold,
        low_stock_threshold: v.low_stock_threshold ?? null,
        threshold: effThreshold,
        active_waitlist_count: db.backInStock.filter((s) => s.variant_id === v.id && s.status === "active").length,
        notified_waitlist_count: db.backInStock.filter((s) => s.variant_id === v.id && s.status === "notified").length,
      };
    });
  });

  const q = (query.get("q") ?? "").trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (r) =>
        r.product_name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.category_name.toLowerCase().includes(q) ||
        r.color_name.toLowerCase().includes(q) ||
        r.size_name.toLowerCase().includes(q)
    );
  }

  const statusFilter = (query.get("status") ?? "").trim().toLowerCase();
  const lowOnly = ["true", "1"].includes((query.get("low") ?? "").trim().toLowerCase());
  if (statusFilter === "out_of_stock" || statusFilter === "low_stock" || statusFilter === "in_stock") {
    rows = rows.filter((r) => r.status === statusFilter);
  } else if (lowOnly) {
    rows = rows.filter((r) => r.low);
  }

  const category = (query.get("category") ?? "").trim();
  if (category && category !== "all") {
    rows = /^\d+$/.test(category)
      ? rows.filter((r) => r.category_id === Number(category))
      : rows.filter((r) => r.category_slug === category);
  }

  const color = (query.get("color") ?? "").trim();
  if (color && color !== "all") {
    rows = /^\d+$/.test(color)
      ? rows.filter((r) => r.color_id === Number(color))
      : rows.filter((r) => r.color_name.toLowerCase() === color.toLowerCase());
  }

  const size = (query.get("size") ?? "").trim();
  if (size && size !== "all") {
    rows = /^\d+$/.test(size)
      ? rows.filter((r) => r.size_id === Number(size))
      : rows.filter((r) => r.size_name.toLowerCase() === size.toLowerCase());
  }

  const sortKey = (query.get("sort") ?? "default").trim().toLowerCase();
  rows.sort((a, b) => {
    switch (sortKey) {
      case "product_asc":
        return a.product_name.localeCompare(b.product_name) || a.variant_id - b.variant_id;
      case "product_desc":
        return b.product_name.localeCompare(a.product_name) || a.variant_id - b.variant_id;
      case "sku_asc":
        return a.sku.localeCompare(b.sku) || a.variant_id - b.variant_id;
      case "sku_desc":
        return b.sku.localeCompare(a.sku) || a.variant_id - b.variant_id;
      case "category_asc":
        return a.category_name.localeCompare(b.category_name) || a.product_name.localeCompare(b.product_name);
      case "category_desc":
        return b.category_name.localeCompare(a.category_name) || a.product_name.localeCompare(b.product_name);
      case "size_asc":
        return a.size_sort_order - b.size_sort_order || a.size_name.localeCompare(b.size_name);
      case "size_desc":
        return b.size_sort_order - a.size_sort_order || b.size_name.localeCompare(a.size_name);
      case "color_asc":
        return a.color_name.localeCompare(b.color_name) || a.variant_id - b.variant_id;
      case "color_desc":
        return b.color_name.localeCompare(a.color_name) || a.variant_id - b.variant_id;
      case "price_asc":
        return a.price_cents - b.price_cents || a.variant_id - b.variant_id;
      case "price_desc":
        return b.price_cents - a.price_cents || a.variant_id - b.variant_id;
      case "stock_asc":
        return a.stock - b.stock || a.product_name.localeCompare(b.product_name);
      case "stock_desc":
        return b.stock - a.stock || a.product_name.localeCompare(b.product_name);
      case "status_asc":
        return a.status_rank - b.status_rank || a.stock - b.stock;
      case "status_desc":
        return b.status_rank - a.status_rank || b.stock - a.stock;
      default:
        return a.product_id - b.product_id || a.variant_id - b.variant_id;
    }
  });

  const cleanRows = rows.map(({ price_cents: _pc, size_sort_order: _ss, status_rank: _sr, ...rest }) => rest);
  return { rows: cleanRows, threshold: defaultThreshold };
}

// --- route registry --------------------------------------------------------

const routes: MockRoute[] = [
  // Health
  {
    method: "get",
    pattern: /^\/health\/?$/,
    handler: ({ db }) =>
      ok(200, {
        status: "ok",
        service: db.settings.store_name,
        database: "ok",
        payments_provider: "mock",
        media_provider: "mock",
        demo_mode: true,
      }),
  },

  // --- auth ---
  {
    method: "post",
    pattern: /^\/auth\/register\/?$/,
    handler: ({ db, body }) => {
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      if (!email || !password) fail(400, errField("email", "Email and password are required."));
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, errField("email", "Enter a valid email address."));
      if (password.length < 8) fail(400, errField("password", "At least 8 characters."));
      if (db.users.some((u) => u.email === email)) fail(400, errField("email", "An account with this email already exists."));
      const user: DBUser = {
        id: nextId(db.seq, "user"),
        email,
        password,
        first_name: String(body.first_name ?? ""),
        last_name: String(body.last_name ?? ""),
        role: "customer",
        is_staff: false,
        email_verified: false,
        created_at: new Date().toISOString(),
        addresses: [],
      };
      db.users.push(user);
      saveDB();
      const access = issueAccess(user.id);
      const refresh = issueRefresh(db, user.id);
      const demoToken = `mverify.${user.id}.${Math.random().toString(36).slice(2)}`;
      return ok(201, { access, refresh, demo_verification_token: demoToken, user: publicUser(db, user) });
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/token\/?$/,
    handler: ({ db, body }) => {
      const email = String(body.email ?? "").toLowerCase();
      const user = db.users.find((u) => u.email === email && u.password === String(body.password ?? ""));
      if (!user) fail(401, { detail: "No active account found with the given credentials." });
      return ok(200, { access: issueAccess(user.id), refresh: issueRefresh(db, user.id) });
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/token\/refresh\/?$/,
    handler: ({ db, body }) => {
      const user = decodeRefresh(db, String(body.refresh ?? ""));
      if (!user) fail(401, { code: "token_not_valid", detail: "Refresh token is invalid or expired." });
      return ok(200, { access: issueAccess(user.id) });
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/logout\/?$/,
    handler: ({ db, body }) => {
      db.refreshTokens = db.refreshTokens.filter((t) => t.token !== body.refresh);
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "get",
    pattern: /^\/auth\/me\/?$/,
    handler: ({ db, me }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      return ok(200, publicUser(db, me));
    },
  },
  {
    method: "patch",
    pattern: /^\/auth\/profile\/?$/,
    handler: ({ db, me, body }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const first = String(body.first_name ?? me.first_name);
      const last = String(body.last_name ?? me.last_name);
      const email = String(body.email ?? me.email);
      const exists = db.users.some((u) => u.email === email && u.id !== me.id);
      const changedEmail = email !== me.email;
      if (changedEmail) {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, errField("email", "Enter a valid email address."));
        if (exists) fail(400, errField("email", "An account with this email already exists."));
      }
      me.first_name = first;
      me.last_name = last;
      if (changedEmail) {
        me.email = email;
        me.email_verified = false;
      }
      saveDB();
      return ok(200, publicUser(db, me));
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/password\/change\/?$/,
    handler: ({ me, body }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (me.password !== String(body.current_password ?? "")) {
        fail(400, errField("current_password", "Current password is incorrect."));
      }
      if (String(body.new_password ?? "").length < 8) fail(400, errField("new_password", "At least 8 characters."));
      me.password = String(body.new_password);
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/password\/reset\/?$/,
    handler: ({ db, body }) => {
      const email = String(body.email ?? "").toLowerCase();
      const user = db.users.find((u) => u.email === email);
      if (!user) return ok(200, { detail: "If an account with that email exists, a reset link has been sent." });
      const demoToken = `mreset.${user.id}.${Math.random().toString(36).slice(2)}`;
      return ok(200, {
        detail: "Password reset email sent.",
        demo_reset_token: demoToken,
        demo_email: email,
      });
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/password\/reset\/confirm\/?$/,
    handler: ({ db, body }) => {
      const token = String(body.token ?? "");
      if (!token.startsWith("mreset.")) fail(400, errField("token", "Invalid token."));
      const [, uid] = token.split(".");
      const user = db.users.find((u) => u.id === Number(uid));
      if (!user) fail(400, errField("token", "Invalid token."));
      if (String(body.new_password ?? "").length < 8) fail(400, errField("new_password", "At least 8 characters."));
      user.password = String(body.new_password);
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/email\/verify\/?$/,
    handler: ({ db, body }) => {
      const token = String(body.token ?? "");
      if (!token.startsWith("mverify.")) fail(400, errField("token", "Invalid verification token."));
      const [, uid] = token.split(".");
      const user = db.users.find((u) => u.id === Number(uid));
      if (!user) fail(400, errField("token", "Invalid verification token."));
      user.email_verified = true;
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "post",
    pattern: /^\/auth\/email\/resend\/?$/,
    handler: ({ db, body }) => {
      const email = String(body.email ?? "").toLowerCase();
      const user = db.users.find((u) => u.email === email);
      if (!user) return ok(200, { detail: "If an account with that email exists, a verification email has been sent." });
      if (user.email_verified) return ok(200, { detail: "Email already verified." });
      const demoToken = `mverify.${user.id}.${Math.random().toString(36).slice(2)}`;
      return ok(200, { demo_verification_token: demoToken, demo_email: email });
    },
  },

  // --- addresses ---
  {
    method: "get",
    pattern: /^\/addresses\/?$/,
    handler: ({ me }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      return ok(200, [...me.addresses].sort((a, b) => Number(b.is_default) - Number(a.is_default)));
    },
  },
  {
    method: "post",
    pattern: /^\/addresses\/?$/,
    handler: ({ db, me, body }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const addr: Address = {
        id: nextId(db.seq, "address"),
        label: String(body.label || "Home"),
        recipient: String(body.recipient || ""),
        line1: String(body.line1 || ""),
        line2: String(body.line2 || ""),
        city: String(body.city || ""),
        state: String(body.state || ""),
        postal_code: String(body.postal_code || ""),
        country: String(body.country || "US"),
        phone: String(body.phone || ""),
        is_default: Boolean(body.is_default) || me.addresses.length === 0,
      };
      if (addr.is_default) me.addresses.forEach((a) => (a.is_default = false));
      me.addresses.push(addr);
      saveDB();
      return ok(201, addr);
    },
  },
  {
    method: "patch",
    pattern: /^\/addresses\/(\d+)\/?$/,
    handler: ({ me, body }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const addr = me.addresses.find((a) => a.id === Number(m[1]));
      if (!addr) fail(404, { detail: "Not found." });
      Object.assign(addr, body);
      if (body.is_default) me.addresses.forEach((a) => (a.is_default = a.id === addr.id));
      saveDB();
      return ok(200, addr);
    },
  },
  {
    method: "delete",
    pattern: /^\/addresses\/(\d+)\/?$/,
    handler: ({ me }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      me.addresses = me.addresses.filter((a) => a.id !== Number(m[1]));
      saveDB();
      return ok(204, null);
    },
  },

  // --- catalog ---
  {
    method: "get",
    pattern: /^\/lookups\/colors\/?$/,
    handler: ({ db }) => ok(200, db.colors),
  },
  {
    method: "get",
    pattern: /^\/lookups\/sizes\/?$/,
    handler: ({ db }) => ok(200, db.sizes),
  },
  {
    method: "get",
    pattern: /^\/categories\/?$/,
    handler: ({ db }) => {
      const byParent = (parent: number | null): Category[] =>
        db.categories
          .filter((c) => c.parent === parent)
          .map((c) => ({ ...c, children: byParent(c.id) }));
      return ok(200, byParent(null));
    },
  },
  {
    method: "get",
    pattern: /^\/collections\/?$/,
    handler: ({ db }) =>
      ok(
        200,
        db.collections.map((c) => ({ ...c, product_count: c.product_ids.length }))
      ),
  },
  {
    method: "get",
    pattern: /^\/collections\/([a-z0-9-]+)\/?$/,
    handler: ({ db }, m) => {
      const coll = db.collections.find((c) => c.slug === m[1]);
      if (!coll) fail(404, { detail: "Not found." });
      return ok(200, {
        ...coll,
        products: coll.product_ids
          .map((id) => db.products.find((p) => p.id === id))
          .filter((p): p is DBProduct => Boolean(p))
          .map((p) => productSummary(db, p)),
      });
    },
  },
  // --- public looks / outfits ---
  {
    method: "get",
    pattern: /^\/(?:looks|outfits)\/?$/,
    handler: ({ db, query }) => {
      let list = db.outfits.filter((o) => o.status === "published");
      if (query.get("featured") === "true") list = list.filter((o) => o.is_featured);
      return ok(
        200,
        list.sort((a, b) => a.sort_order - b.sort_order).map((o) => outfitSummary(db, o))
      );
    },
  },
  {
    method: "get",
    pattern: /^\/(?:looks|outfits)\/([a-z0-9-]+)\/?$/,
    handler: ({ db, me }, m) => {
      const o = db.outfits.find((look) => look.slug === m[1]);
      if (!o) fail(404, { detail: "Look not found." });
      if (o.status !== "published" && !me?.is_staff) fail(404, { detail: "Look not found." });
      return ok(200, outfitDetail(db, o));
    },
  },
  {
    method: "post",
    pattern: /^\/(?:looks|outfits)\/([a-z0-9-]+)\/add-to-cart\/?$/,
    handler: ({ db, me, headers, body }, m) => {
      const o = db.outfits.find((look) => look.slug === m[1]);
      if (!o) fail(404, { detail: "Look not found." });
      if (o.status !== "published" && !me?.is_staff) fail(404, { detail: "Look not found or unavailable." });

      const items = (body.items as { product_id: number; variant_id: number; quantity?: number }[]) ?? [];
      if (!items.length) fail(400, errField("items", "At least one item must be selected."));

      const outfitProductIds = new Set(o.items.map((it) => it.product_id));

      for (const it of items) {
        if (!outfitProductIds.has(it.product_id)) {
          fail(400, errField("items", `Product ${it.product_id} is not part of this look.`));
        }
        const p = db.products.find((prod) => prod.id === it.product_id);
        const v = p?.variants.find((v) => v.id === it.variant_id);
        if (!v) fail(400, errField("items", `Variant ${it.variant_id} does not belong to product ${it.product_id}.`));
        const qty = Math.max(1, Number(it.quantity ?? 1));
        if (v.stock < qty) {
          fail(400, {
            stock: [`${p?.name} (${v.sku}) is out of stock (${v.stock} available).`],
            unavailable_variant_id: v.id,
          });
        }
      }

      // Add to cart atomically
      const oKey = ownerKey(me, headers);
      if (!db.carts[oKey]) db.carts[oKey] = [];
      const cartItems = db.carts[oKey];

      for (const it of items) {
        const qty = Math.max(1, Number(it.quantity ?? 1));
        const v = db.products.flatMap((p) => p.variants).find((vv) => vv.id === it.variant_id);
        const existing = cartItems.find((ci) => ci.variant_id === it.variant_id);
        const curQty = existing ? existing.quantity : 0;
        if (v && curQty + qty > v.stock) {
          fail(400, { stock: [`'${v.sku}' has ${v.stock} available (${curQty} already in bag).`] });
        }
        if (existing) {
          existing.quantity += qty;
        } else {
          cartItems.push({
            id: nextId(db.seq, "cartItem"),
            variant_id: it.variant_id,
            quantity: qty,
          });
        }
      }

      saveDB();

      const pricing = outfitPricing(db, o, items.length);
      let couponCode: string | null = null;
      if (pricing.is_eligible) {
        couponCode = `BUNDLE-${o.slug.toUpperCase().slice(0, 25)}`;
        if (!db.coupons.some((c) => c.code === couponCode)) {
          db.coupons.push({
            id: nextId(db.seq, "coupon"),
            code: couponCode,
            type: o.bundle_discount_type === "percent" ? "percent" : "fixed",
            value: Number(o.bundle_discount_value),
            min_order_value: "0.00",
            max_uses: null,
            uses: 0,
            expires_at: null,
            is_active: true,
          });
          saveDB();
        }
      }

      return ok(201, {
        cart: getCart(db, me, headers),
        items_added: items.length,
        bundle_applied: pricing.is_eligible,
        bundle_discount: pricing.discount_amount,
        bundle_coupon_code: couponCode,
        savings_label: pricing.savings_label,
        message: `Added ${items.length} items from ${o.name} to your bag.`,
      });
    },
  },

  {
    method: "get",
    pattern: /^\/products\/?$/,
    handler: ({ db, query }) => ok(200, queryProducts(db, query)),
  },
  {
    method: "get",
    pattern: /^\/products\/([a-z0-9-]+)\/?$/,
    handler: ({ db, me }, m) => {
      const p = productBySlug(db, m[1]);
      if (!p) fail(404, { detail: "Not found." });
      return ok(200, productDetail(db, p, me));
    },
  },
  {
    method: "get",
    pattern: /^\/products\/([a-z0-9-]+)\/reviews\/?$/,
    handler: ({ db, me, query }, m) => {
      const p = productBySlug(db, m[1]);
      if (!p) fail(404, { detail: "Not found." });
      const page = Math.max(1, Number(query.get("page") || 1));
      const pageSize = Math.min(50, Math.max(1, Number(query.get("page_size") || 5)));
      const summary = computeRatingSummary(db, p.id);
      const numPages = Math.max(1, Math.ceil(summary.review_count / pageSize));
      const offset = (page - 1) * pageSize;
      const mine = me ? db.reviews.find((r) => r.product === p.id && r.user_id === me.id) : undefined;
      return ok(200, {
        count: summary.review_count,
        page,
        page_size: pageSize,
        num_pages: numPages,
        average_rating: summary.average_rating,
        review_count: summary.review_count,
        rating_distribution: summary.rating_distribution,
        my_review: mine ? reviewShape(db, mine, me) : null,
        results: summary.approved.slice(offset, offset + pageSize).map((r) => reviewShape(db, r, me)),
      });
    },
  },
  {
    method: "post",
    pattern: /^\/products\/([a-z0-9-]+)\/reviews\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const p = productBySlug(db, m[1]);
      if (!p) fail(404, { detail: "Not found." });
      if (db.reviews.some((r) => r.product === p.id && r.user_id === me.id)) {
        fail(400, { detail: "You have already reviewed this product. You may edit your existing review instead." });
      }
      const rating = Number(body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, errField("rating", "Rating must be an integer between 1 and 5."));
      const comment = String(body.comment ?? "").trim();
      if (!comment || comment.length < 3) fail(400, errField("comment", "Review comment must be at least 3 characters."));
      if (comment.length > 1000) fail(400, errField("comment", "Review comment cannot exceed 1000 characters."));

      const displayName = me.first_name && me.last_name
        ? `${me.first_name} ${me.last_name[0].toUpperCase()}.`
        : me.first_name || me.email.split("@")[0];

      const review: DBReview = {
        id: nextId(db.seq, "review"),
        product: p.id,
        product_name: p.name,
        product_slug: p.slug,
        user_id: me.id,
        user_name: displayName,
        rating,
        comment,
        status: "pending",
        verified_purchase: hasVerifiedPurchase(db, me.id, p),
        moderation_note: "",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.reviews.push(review);
      saveDB();
      return ok(201, reviewShape(db, review, me));
    },
  },
  {
    method: "patch",
    pattern: /^\/reviews\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const r = db.reviews.find((item) => item.id === Number(m[1]));
      if (!r) fail(404, { detail: "Review not found." });
      if (r.user_id !== me.id) fail(403, { detail: "You can only modify your own reviews." });
      if ("rating" in body) {
        const rating = Number(body.rating);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, errField("rating", "Rating must be an integer between 1 and 5."));
        r.rating = rating;
      }
      if ("comment" in body) {
        const comment = String(body.comment ?? "").trim();
        if (!comment || comment.length < 3) fail(400, errField("comment", "Review comment must be at least 3 characters."));
        if (comment.length > 1000) fail(400, errField("comment", "Review comment cannot exceed 1000 characters."));
        r.comment = comment;
      }
      const p = db.products.find((prod) => prod.id === r.product);
      if (p && !r.verified_purchase) {
        r.verified_purchase = hasVerifiedPurchase(db, me.id, p);
      }
      r.status = "pending";
      r.moderation_note = "";
      r.updated_at = new Date().toISOString();
      saveDB();
      return ok(200, reviewShape(db, r, me));
    },
  },
  {
    method: "delete",
    pattern: /^\/reviews\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const r = db.reviews.find((item) => item.id === Number(m[1]));
      if (!r) fail(404, { detail: "Review not found." });
      if (r.user_id !== me.id) fail(403, { detail: "You can only modify your own reviews." });
      db.reviews = db.reviews.filter((item) => item.id !== r.id);
      saveDB();
      return ok(204, null);
    },
  },

  // --- cart ---
  {
    method: "get",
    pattern: /^\/cart\/?$/,
    handler: ({ db, me, headers }) => ok(200, getCart(db, me, headers)),
  },
  {
    method: "post",
    pattern: /^\/cart\/items\/?$/,
    handler: ({ db, me, body, headers }) => {
      const v = db.products.flatMap((p) => p.variants).find((vv) => vv.id === Number(body.variant_id));
      if (!v) fail(400, errField("variant_id", "Variant not found."));
      if (v.stock <= 0) fail(400, errField("variant_id", "This size is currently out of stock."));
      const qty = cartQuantity(body.quantity === undefined ? 1 : body.quantity);
      const key = String(ownerKey(me, headers));
      const cart = db.carts[key] ?? [];
      const existing = cart.find((i) => i.variant_id === v.id);
      const currentQty = existing ? existing.quantity : 0;
      if (currentQty + qty > v.stock) {
        const availableMore = Math.max(0, v.stock - currentQty);
        if (availableMore === 0) {
          fail(400, errField("quantity", `You already have the maximum available quantity (${v.stock}) in your bag.`));
        } else {
          fail(400, errField("quantity", `Only ${v.stock} available in this size. You can add at most ${availableMore} more.`));
        }
      }
      if (existing) {
        existing.quantity += qty;
      } else {
        cart.push({ id: nextId(db.seq, "cartItem"), variant_id: v.id, quantity: qty });
      }
      db.carts[key] = cart;
      saveDB();
      return ok(201, getCart(db, me, headers));
    },
  },
  {
    method: "patch",
    pattern: /^\/cart\/items\/(\d+)\/?$/,
    handler: ({ db, me, body, headers }, m) => {
      const key = String(ownerKey(me, headers));
      const raw = db.carts[key] ?? [];
      const item = raw.find((i) => i.id === Number(m[1]));
      if (!item) fail(404, { detail: "Not found." });
      const v = db.products.flatMap((p) => p.variants).find((vv) => vv.id === item.variant_id);
      if (!v) fail(400, { detail: "Variant not found." });
      const qty = cartQuantity(body.quantity);
      if (qty > v.stock) {
        if (v.stock <= 0) {
          fail(400, errField("quantity", "This piece is now out of stock."));
        }
        fail(400, errField("quantity", `Only ${v.stock} available for ${v.sku}.`));
      }
      item.quantity = qty;
      db.carts[key] = db.carts[key] ?? raw;
      saveDB();
      return ok(200, { cart: getCart(db, me, headers), item: joinCartItem(db, item) });
    },
  },
  {
    method: "delete",
    pattern: /^\/cart\/items\/(\d+)\/?$/,
    handler: ({ db, me, headers }, m) => {
      const key = String(ownerKey(me, headers));
      db.carts[key] = (db.carts[key] ?? []).filter((i) => i.id !== Number(m[1]));
      saveDB();
      return ok(200, getCart(db, me, headers));
    },
  },
  {
    method: "post",
    pattern: /^\/cart\/merge\/?$/,
    handler: ({ db, me, headers }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const guestKey = String(ownerKey(null, headers));
      const guest = db.carts[guestKey] ?? db.carts["guest"] ?? [];
      const mine = db.carts[String(me.id)] ?? [];
      for (const g of guest) {
        const existing = mine.find((i) => i.variant_id === g.variant_id);
        if (existing) {
          existing.quantity = Math.min(existing.quantity + g.quantity, 99);
        } else {
          mine.push(g);
        }
      }
      db.carts[String(me.id)] = mine;
      delete db.carts[guestKey];
      delete db.carts["guest"];
      saveDB();
      return ok(200, getCart(db, me, headers));
    },
  },

  // --- wishlist ---
  {
    method: "get",
    pattern: /^\/wishlist\/?$/,
    handler: ({ db, me, headers }) => {
      const key = String(ownerKey(me, headers));
      return ok(200, getWishlist(db, key));
    },
  },
  {
    method: "post",
    pattern: /^\/wishlist\/?$/,
    handler: ({ db, me, body, headers }) => {
      const pid = Number(body.product_id);
      const p = db.products.find((pp) => pp.id === pid);
      if (!p) fail(404, { detail: "Not found." });
      const rawVid = body.variant_id;
      let vid: number | null = null;
      if (rawVid !== undefined && rawVid !== null && rawVid !== "") {
        vid = Number(rawVid);
        if (!p.variants.some((v) => v.id === vid)) {
          fail(400, errField("variant_id", "Selected variant does not belong to this product."));
        }
      }
      const key = String(ownerKey(me, headers));
      const entries = normalizeWishList(db, key);
      const existing = entries.find((e) => e.product_id === pid);
      if (existing) {
        if (vid !== null && existing.variant_id !== vid) {
          existing.variant_id = vid;
          db.wishes[key] = entries;
          saveDB();
        }
        return ok(200, {
          id: existing.id,
          product_id: pid,
          variant_id: existing.variant_id,
          created: false,
          count: entries.length,
        });
      }
      const item: DBWishItem = {
        id: nextId(db.seq, "wish"),
        product_id: pid,
        variant_id: vid,
        created_at: new Date().toISOString(),
      };
      entries.push(item);
      db.wishes[key] = entries;
      saveDB();
      return ok(201, {
        id: item.id,
        product_id: pid,
        variant_id: item.variant_id,
        created: true,
        count: entries.length,
      });
    },
  },
  {
    method: "delete",
    pattern: /^\/wishlist\/?$/,
    handler: ({ db, me, headers }) => {
      const key = String(ownerKey(me, headers));
      db.wishes[key] = [];
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "delete",
    pattern: /^\/wishlist\/(\d+)\/?$/,
    handler: ({ db, me, headers }, m) => {
      const key = String(ownerKey(me, headers));
      const pid = Number(m[1]);
      db.wishes[key] = normalizeWishList(db, key).filter((e) => e.product_id !== pid);
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "post",
    pattern: /^\/wishlist\/merge\/?$/,
    handler: ({ db, me, headers }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const userKey = String(me.id);
      const guestKey = String(ownerKey(null, headers));
      const guestEntries = [
        ...normalizeWishList(db, guestKey),
        ...(guestKey !== "guest" ? normalizeWishList(db, "guest") : []),
      ];
      const mine = normalizeWishList(db, userKey);
      for (const g of guestEntries) {
        const existing = mine.find((m) => m.product_id === g.product_id);
        if (!existing) {
          mine.push(g);
        } else if (existing.variant_id === null && g.variant_id !== null) {
          existing.variant_id = g.variant_id;
        }
      }
      db.wishes[userKey] = mine;
      delete db.wishes[guestKey];
      delete db.wishes["guest"];
      saveDB();
      return ok(200, getWishlist(db, userKey));
    },
  },
  {
    method: "post",
    pattern: /^\/wishlist\/(\d+)\/move-to-cart\/?$/,
    handler: ({ db, me, body, headers }, m) => {
      const key = String(ownerKey(me, headers));
      const pid = Number(m[1]);
      const entries = normalizeWishList(db, key);
      const wishEntry = entries.find((e) => e.product_id === pid);
      if (!wishEntry) fail(404, { detail: "Wishlist item not found." });
      const p = db.products.find((pp) => pp.id === pid);
      if (!p) fail(404, { detail: "Product not found." });

      const rawVid = body.variant_id !== undefined && body.variant_id !== null ? body.variant_id : wishEntry.variant_id;
      if (rawVid === null || rawVid === undefined || rawVid === "") {
        fail(400, errField("variant_id", "Please select a valid size and color before moving to bag."));
      }
      const v = p.variants.find((vv) => vv.id === Number(rawVid));
      if (!v) {
        fail(400, errField("variant_id", "Selected variant does not belong to this product."));
      }
      if (v.stock <= 0) {
        fail(400, errField("variant_id", "This size is currently out of stock."));
      }
      const qty = cartQuantity(body.quantity === undefined ? 1 : body.quantity);

      const cart = db.carts[key] ?? [];
      const existing = cart.find((i) => i.variant_id === v.id);
      const currentQty = existing ? existing.quantity : 0;
      if (currentQty + qty > v.stock) {
        const availableMore = Math.max(0, v.stock - currentQty);
        if (availableMore === 0) {
          fail(400, errField("quantity", `You already have the maximum available quantity (${v.stock}) in your bag.`));
        }
        fail(400, errField("quantity", `Only ${v.stock} available in this size. You can add at most ${availableMore} more.`));
      }

      if (existing) {
        existing.quantity += qty;
      } else {
        cart.push({ id: nextId(db.seq, "cartItem"), variant_id: v.id, quantity: qty });
      }
      db.carts[key] = cart;

      if (!body.keep_in_wishlist) {
        db.wishes[key] = entries.filter((e) => e.product_id !== pid);
      }
      saveDB();
      return ok(200, {
        cart: getCart(db, me, headers),
        wishlist: getWishlist(db, key),
      });
    },
  },

  // --- checkout ---
  {
    method: "get",
    pattern: /^\/checkout\/shipping-quote\/?$/,
    handler: ({ db }) => ok(200, shippingMethods(db)),
  },
  {
    method: "post",
    pattern: /^\/checkout\/validate\/?$/,
    handler: ({ db, me, body, headers }) => {
      const cart = getCart(db, me, headers);
      const errors: { sku: string; message: string }[] = [];
      for (const item of cart.items) {
        if (item.quantity > item.available_stock) {
          errors.push({ sku: item.variant.sku, message: `Only ${item.available_stock} available.` });
        }
      }
      const couponCode = (body.coupon_code as string | null) ?? null;
      const subtotalC = Math.round(parseFloat(cart.subtotal) * 100);
      return ok(200, { ok: errors.length === 0, errors, coupon: couponCode ? validateCoupon(db, couponCode, subtotalC) : null });
    },
  },
  {
    method: "post",
    pattern: /^\/checkout\/coupon\/?$/,
    handler: ({ db, me, body, headers }) => {
      const cart = getCart(db, me, headers);
      const subtotalC = Math.round(parseFloat(cart.subtotal) * 100);
      return ok(200, validateCoupon(db, String(body.code ?? ""), subtotalC));
    },
  },
  {
    method: "post",
    pattern: /^\/checkout\/place-order\/?$/,
    handler: ({ db, me, body, headers }) => {
      const card = String((body.payment as { last4?: string } | undefined)?.last4 ?? "");
      if (String((body.payment as { number?: string } | undefined)?.number ?? "").replace(/\s/g, "") === "4242424242424444") {
        fail(402, { detail: "Your card was declined. Try 4242 4242 4242 4242." });
      }
      if ([2, 3, 4, 5, 6, 7, 8, 9, 0].includes(Number(card.slice(-1)))) {
        // last digit rules are a coin flip — keeps the 402 path live in demos
        if (card.length === 4 && Number(card.slice(-1)) % 5 === 0) fail(402, { detail: "Your card was declined." });
      }
      const order = buildOrder(
        db,
        me,
        body as Parameters<typeof buildOrder>[2],
        headers
      );
      return ok(201, order);
    },
  },

  // --- orders (customer) ---
  {
    method: "get",
    pattern: /^\/orders\/?$/,
    handler: ({ db, me }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      return ok(200, orderForUser(db, me.id));
    },
  },
  {
    method: "get",
    pattern: /^\/orders\/(ST-\d+)\/status\/?$/,
    handler: ({ db }, m) => {
      const o = db.orders.find((item) => item.order_number === m[1]);
      if (!o) fail(404, { detail: "Not found." });
      return ok(200, {
        order_number: o.order_number,
        status: o.status,
        payment_status: (o as { payment_status?: string }).payment_status || o.status,
        payment_provider: (o as { payment_provider?: string }).payment_provider || "mock",
        payment_method: o.payment_method,
        total: o.total,
        created_at: o.created_at,
        items: o.items,
        timeline: o.timeline,
      });
    },
  },
  {
    method: "get",
    pattern: /^\/orders\/(ST-\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const o = db.orders.find((o) => o.order_number === m[1] && o.user_id === me.id);
      if (!o) fail(404, { detail: "Not found." });
      return ok(200, orderShape(o));
    },
  },
  {
    method: "post",
    pattern: /^\/orders\/(ST-\d+)\/cancel\/?$/,
    handler: ({ db, me }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const o = db.orders.find((o) => o.order_number === m[1] && o.user_id === me.id);
      if (!o) fail(404, { detail: "Not found." });
      if (o.status !== "pending" && o.status !== "paid") fail(400, { detail: "Only pending or paid orders can be cancelled." });
      o.status = "cancelled";
      o.timeline.push({ status: "cancelled", at: new Date().toISOString(), note: "Cancelled by customer" });
      saveDB();
      return ok(200, orderShape(o));
    },
  },

  // --- newsletter ---
  {
    method: "post",
    pattern: /^\/newsletter\/?$/,
    handler: ({ db, body }) => {
      const email = String(body.email ?? "").toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return ok(400, { ok: false, message: "Enter a valid email address." });
      if (!db.newsletter.includes(email)) db.newsletter.push(email);
      saveDB();
      return ok(200, { ok: true, message: "Welcome to the list. Consider this your confirmation email." });
    },
  },

  // --- concierge contact inquiry ---
  {
    method: "post",
    pattern: /^\/contact\/?$/,
    handler: ({ body }) => {
      const email = String(body.email ?? "").toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return ok(400, { ok: false, message: "Enter a valid email address." });
      return ok(200, {
        ok: true,
        message: "Thank you for contacting Studio Atelier. Our concierge team has received your message and will respond within 24 hours.",
      });
    },
  },

  // --- admin: stats, orders, customers ---
  {
    method: "get",
    pattern: /^\/admin\/stats\/?$/,
    handler: ({ me }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      return ok(200, dashboardStats(getDB()));
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/orders\/?$/,
    handler: ({ db, me, query }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const status = query.get("status");
      let list = [...db.orders].sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (status) list = list.filter((o) => o.status === status);
      return ok(200, list.map(orderShape));
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/orders\/(ST-\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const o = db.orders.find((o) => o.order_number === m[1]);
      if (!o) fail(404, { detail: "Not found." });
      return ok(200, orderShape(o));
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/orders\/(ST-\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const o = db.orders.find((o) => o.order_number === m[1]);
      if (!o) fail(404, { detail: "Not found." });
      const newStatus = body.status as OrderStatus | undefined;
      if (newStatus && newStatus !== o.status) {
        const allowed = VALID_ORDER_TRANSITIONS[o.status] ?? [];
        if (!allowed.includes(newStatus)) {
          fail(400, { status: [`Cannot transition order from '${o.status}' to '${newStatus}'.`] });
        }
        if (newStatus === "paid" && o.status !== "paid") {
          const note = String(body.note ?? "").trim();
          if (!note) fail(400, { note: ["An auditable note is required to manually mark an order as paid."] });
          o.payment_status = "paid";
          if (!o.is_stock_deducted) {
            for (const item of o.items) {
              const v = db.products.flatMap((p) => p.variants).find((vv) => vv.sku === item.sku);
              if (v) v.stock = Math.max(0, v.stock - item.quantity);
            }
            o.is_stock_deducted = true;
          }
        } else if (newStatus === "cancelled" && o.status !== "cancelled") {
          o.payment_status = "cancelled";
          if (o.is_stock_deducted) {
            for (const item of o.items) {
              const v = db.products.flatMap((p) => p.variants).find((vv) => vv.sku === item.sku);
              if (v) v.stock += item.quantity;
            }
            o.is_stock_deducted = false;
          }
        } else if (newStatus === "refunded" || newStatus === "failed" || newStatus === "expired") {
          o.payment_status = newStatus;
        }
        o.status = newStatus;
        o.timeline.push({ status: newStatus, at: new Date().toISOString(), note: body.note ? String(body.note) : null });
      }
      if (typeof body.tracking_number === "string") {
        o.tracking_number = body.tracking_number || null;
        o.carrier = body.carrier ? String(body.carrier) : o.carrier;
      }
      saveDB();
      return ok(200, orderShape(o));
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/customers\/?$/,
    handler: ({ db, me }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const customers: Customer[] = db.users
        .filter((u) => !u.is_staff)
        .map((u) => {
          const orders = db.orders.filter((o) => o.user_id === u.id && !["cancelled", "refunded", "pending"].includes(o.status));
          const spent = orders.reduce((s, o) => s + Math.round(parseFloat(o.total) * 100), 0);
          return {
            ...publicUser(db, u),
            order_count: db.orders.filter((o) => o.user_id === u.id).length,
            total_spent: centsToStr(spent),
          };
        });
      return ok(200, customers);
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/customers\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const u = db.users.find((x) => x.id === Number(m[1]) && !x.is_staff);
      if (!u) fail(404, { detail: "Not found." });
      return ok(200, {
        ...publicUser(db, u),
        addresses: u.addresses,
        orders: db.orders.filter((o) => o.user_id === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(orderShape),
      });
    },
  },

  // --- admin: media & product images ---
  {
    method: "get",
    pattern: /^\/admin\/media\/config\/?$/,
    handler: ({ me }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      return ok(200, {
        provider: "mock",
        configured: true,
        max_file_size_mb: 8,
        allowed_formats: ["avif", "jpeg", "png", "webp"],
        error: null,
      });
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/products\/(\d+)\/images\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((prod) => prod.id === Number(m[1]));
      if (!p) fail(404, { detail: "Product not found." });
      return ok(200, [...p.images].sort((a, b) => a.position - b.position));
    },
  },
  {
    method: "post",
    pattern: /^\/admin\/products\/(\d+)\/images\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((prod) => prod.id === Number(m[1]));
      if (!p) fail(404, { detail: "Product not found." });
      const files = (body._files as File[] | undefined) ?? [];
      if (!files.length) {
        fail(400, { file: ["An image file is required."] });
      }
      const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/avif"];
      for (const f of files) {
        if (!allowedTypes.includes(f.type)) {
          fail(400, { file: ["Unsupported image format. Only JPEG, PNG, WEBP, and AVIF are allowed."] });
        }
        if (f.size > 8 * 1024 * 1024) {
          fail(400, { file: ["File exceeds the maximum allowed size of 8 MB."] });
        }
      }
      const colorId = body.color_id ? Number(body.color_id) : null;
      const altInput = String(body.alt ?? "").trim();
      const makePrimary = String(body.is_primary ?? "").toLowerCase() === "true";
      const created = files.map((file, idx) => {
        const position = p.images.length;
        const previewUrl =
          typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : placeholderImage(`${p.slug}-${position}`, "#292524", position);
        const img = {
          id: nextId(db.seq, "image"),
          image: previewUrl,
          alt: altInput || `${p.name} — view ${position + 1}`,
          color: colorId,
          position,
          is_primary: makePrimary && idx === 0 ? true : p.images.length === 0 && idx === 0,
          public_id: `mock/products/product-${p.id}/${Date.now()}-${idx}`,
          storage_provider: "local" as const,
        };
        if (img.is_primary) {
          p.images.forEach((ex) => {
            ex.is_primary = false;
          });
        }
        p.images.push(img);
        return img;
      });
      saveDB();
      return ok(201, created);
    },
  },
  {
    method: "post",
    pattern: /^\/admin\/products\/(\d+)\/images\/reorder\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((prod) => prod.id === Number(m[1]));
      if (!p) fail(404, { detail: "Product not found." });
      const ids = Array.isArray(body.image_ids) ? (body.image_ids as number[]).map(Number) : [];
      if (!ids.length) fail(400, { image_ids: ["A non-empty list of image IDs is required."] });
      const byId = new Map(p.images.map((i) => [i.id, i]));
      const reordered = ids.map((id) => byId.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i));
      const seen = new Set(reordered.map((i) => i.id));
      p.images.forEach((i) => {
        if (!seen.has(i.id)) reordered.push(i);
      });
      reordered.forEach((i, idx) => {
        i.position = idx;
      });
      p.images = reordered;
      saveDB();
      return ok(200, p.images);
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/products\/(\d+)\/images\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((prod) => prod.id === Number(m[1]));
      if (!p) fail(404, { detail: "Product not found." });
      const img = p.images.find((i) => i.id === Number(m[2]));
      if (!img) fail(404, { detail: "Image not found for this product." });
      const files = (body._files as File[] | undefined) ?? [];
      if (files.length > 0) {
        const f = files[0];
        img.image =
          typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(f)
            : placeholderImage(`${p.slug}-replaced`, "#44403c", img.position);
      }
      if ("alt" in body) img.alt = String(body.alt ?? "");
      if ("color_id" in body) {
        img.color = body.color_id === null || body.color_id === "" ? null : Number(body.color_id);
      }
      if (body.is_primary === true || String(body.is_primary).toLowerCase() === "true") {
        p.images.forEach((other) => {
          other.is_primary = other.id === img.id;
        });
      }
      saveDB();
      return ok(200, img);
    },
  },
  {
    method: "delete",
    pattern: /^\/admin\/products\/(\d+)\/images\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((prod) => prod.id === Number(m[1]));
      if (!p) fail(404, { detail: "Product not found." });
      const idx = p.images.findIndex((i) => i.id === Number(m[2]));
      if (idx === -1) fail(404, { detail: "Image not found for this product." });
      const [removed] = p.images.splice(idx, 1);
      p.images.forEach((i, pos) => {
        i.position = pos;
      });
      if (removed.is_primary && p.images.length > 0) {
        p.images[0].is_primary = true;
      }
      saveDB();
      return ok(200, { deleted_id: Number(m[2]), images: p.images });
    },
  },

  // --- admin: products & inventory ---
  {
    method: "get",
    pattern: /^\/admin\/products\/?$/,
    handler: ({ db, me, query }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const q = query.get("q");
      let list = [...db.products].sort((a, b) => a.id - b.id);
      if (q) list = list.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
      return ok(200, list.map((p) => ({ ...productDetail(db, p), variants: p.variants.map((v) => variantSummary(db, p, v)) })));
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/products\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((p) => p.id === Number(m[1]));
      if (!p) fail(404, { detail: "Not found." });
      return ok(200, { ...productDetail(db, p), variants: p.variants.map((v) => variantSummary(db, p, v)) });
    },
  },
  {
    method: "post",
    pattern: /^\/admin\/products\/?$/,
    handler: ({ db, me, body }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      let slug = slugify(String(body.name ?? ""));
      if (!slug) fail(400, errField("name", "Name is required."));
      let suffix = 2;
      while (db.products.some((p) => p.slug === slug)) slug = `${slugify(String(body.name))}-${suffix++}`;
      const id = nextId(db.seq, "product");
      const category_id = Number(body.category_id || 1);
      const colors = body.colors as unknown as { color_id: number; hex: string }[];
      const product: DBProduct = {
        id,
        name: String(body.name),
        slug,
        tagline: String(body.tagline ?? ""),
        description: String(body.description ?? ""),
        care: String(body.care ?? ""),
        fit: String(body.fit ?? ""),
        base_price_cents: Math.round(Math.max(0, parseFloat(String(body.base_price ?? "0"))) * 100),
        sale_price_cents: body.sale_price ? Math.round(parseFloat(String(body.sale_price)) * 100) : null,
        category_id,
        is_featured: Boolean(body.is_featured),
        is_new: Boolean(body.is_new),
        created_at: new Date().toISOString(),
        variants: (body.variants as unknown as { color_id: number; size_id: number; sku?: string; price_override_cents?: number | null; stock: number }[]).map(
          (v, i) => ({
            id: nextId(db.seq, "variant"),
            sku: String(v.sku ?? `STU-${i}`),
            color_id: v.color_id,
            size_id: v.size_id,
            price_override_cents: v.price_override_cents ?? null,
            stock: Math.max(0, Number(v.stock) || 0),
          })
        ),
        colors: (colors ?? []).map((c) => c.color_id),
        images: (colors ?? []).flatMap((c, ci) => [
          { id: nextId(db.seq, "image"), image: placeholderImage(slug, c.hex, 0), alt: `${slug} in ${c.color_id}`, color: c.color_id, position: ci * 2 },
          { id: nextId(db.seq, "image"), image: placeholderImage(slug, c.hex, 1), alt: `${slug} detail`, color: c.color_id, position: ci * 2 + 1 },
        ]),
      };
      db.products.push(product);
      saveDB();
      return ok(201, { ...productDetail(db, product), variants: product.variants.map((v) => variantSummary(db, product, v)) });
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/products\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const p = db.products.find((p) => p.id === Number(m[1]));
      if (!p) fail(404, { detail: "Not found." });
      if (typeof body.name === "string") p.name = body.name;
      if (typeof body.tagline === "string") p.tagline = body.tagline;
      if (typeof body.description === "string") p.description = body.description;
      if (typeof body.care === "string") p.care = body.care;
      if (typeof body.fit === "string") p.fit = body.fit;
      if (typeof body.base_price === "string") p.base_price_cents = Math.round(parseFloat(body.base_price) * 100);
      if (body.sale_price === null || typeof body.sale_price === "string") {
        p.sale_price_cents = body.sale_price === null ? null : Math.round(parseFloat(body.sale_price) * 100);
      }
      if (typeof body.category_id === "number") p.category_id = body.category_id;
      if (typeof body.is_featured === "boolean") p.is_featured = body.is_featured;
      if (typeof body.is_new === "boolean") p.is_new = body.is_new;
      const variantRestocks: { id: number; prev: number; next: number }[] = [];
      if (Array.isArray(body.variants)) {
        const colors: { color_id: number; hex: string }[] =
          (body.colors as unknown as { color_id: number; hex: string }[]) ?? [];
        const previousById = new Map(p.variants.map((pv) => [pv.id, pv.stock]));
        p.variants = (body.variants as unknown as { color_id: number; size_id: number; sku?: string; price_override_cents?: number | null; stock: number }[]).map(
          (v) =>
            p.variants.find((old) => old.sku === v.sku && old.color_id === v.color_id && old.size_id === v.size_id) ?? {
              id: nextId(db.seq, "variant"),
              sku: String(v.sku ?? "STU-??"),
              color_id: v.color_id,
              size_id: v.size_id,
              price_override_cents: null,
              stock: 0,
            }
        );
        p.variants.forEach((pv, i) => {
          const incoming = (body.variants as unknown as { sku: string; price_override_cents?: number | null; stock: number }[])[i];
          if (incoming) {
            const prev = previousById.get(pv.id) ?? 0;
            const next = Math.max(0, Number(incoming.stock) || 0);
            pv.stock = next;
            pv.price_override_cents = incoming.price_override_cents ?? null;
            if (incoming.sku) pv.sku = String(incoming.sku);
            if (previousById.has(pv.id) && prev <= 0 && next > 0) {
              variantRestocks.push({ id: pv.id, prev, next });
            }
          }
        });
        p.colors = colors.map((c) => c.color_id);
        if (colors.length) {
          p.images = colors.flatMap((c, ci) => [
            { id: nextId(db.seq, "image"), image: placeholderImage(p.slug, c.hex, 0), alt: `${p.slug} in ${c.color_id}`, color: c.color_id, position: ci * 2 },
            { id: nextId(db.seq, "image"), image: placeholderImage(p.slug, c.hex, 1), alt: `${p.slug} detail`, color: c.color_id, position: ci * 2 + 1 },
          ]);
        }
      }
      for (const rs of variantRestocks) {
        notifyMockBackInStock(db, rs.id, rs.prev, rs.next);
      }
      saveDB();
      return ok(200, { ...productDetail(db, p), variants: p.variants.map((v) => variantSummary(db, p, v)) });
    },
  },
  {
    method: "delete",
    pattern: /^\/admin\/products\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      db.products = db.products.filter((p) => p.id !== Number(m[1]));
      saveDB();
      return ok(204, null);
    },
  },
  // --- back-in-stock notifications ---
  {
    method: "get",
    pattern: /^\/back-in-stock\/?$/,
    handler: ({ db, me, query }) => {
      const variantId = query.get("variant_id");
      if (variantId) {
        const rawEmail = query.get("email") ?? me?.email ?? "";
        const cleaned = rawEmail.trim().toLowerCase();
        if (!cleaned) return ok(200, { subscribed: false, subscription: null });
        const sub = db.backInStock.find(
          (s) => s.variant_id === Number(variantId) && s.email === cleaned && s.status === "active"
        );
        return ok(200, { subscribed: Boolean(sub), subscription: sub ? backInStockShape(db, sub) : null });
      }
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const list = db.backInStock
        .filter((s) => (s.user_id === me.id || s.email === me.email.toLowerCase()) && s.status !== "cancelled")
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((s) => backInStockShape(db, s));
      return ok(200, list);
    },
  },
  {
    method: "post",
    pattern: /^\/back-in-stock\/?$/,
    handler: ({ db, me, body }) => {
      const vid = Number(body.variant_id);
      if (!vid) fail(400, errField("variant_id", "Please select a variant."));
      let foundProduct: DBProduct | undefined;
      let foundVariant: DBVariant | undefined;
      for (const p of db.products) {
        const v = p.variants.find((vv) => vv.id === vid);
        if (v) {
          foundProduct = p;
          foundVariant = v;
          break;
        }
      }
      if (!foundProduct || !foundVariant) fail(404, { detail: "Selected variant was not found." });
      if (foundVariant.stock > 0) fail(400, errField("variant_id", "This variant is currently in stock and available to order."));

      const rawEmail = String(body.email ?? me?.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail)) {
        fail(400, errField("email", "Please enter a valid email address."));
      }
      const dup = db.backInStock.find(
        (s) => s.variant_id === foundVariant.id && s.email === rawEmail && s.status === "active"
      );
      if (dup) {
        fail(400, { detail: "You are already subscribed to back-in-stock notifications for this variant." });
      }
      const sub: DBBackInStockSubscription = {
        id: nextId(db.seq, "backInStock"),
        user_id: me?.id ?? null,
        email: rawEmail,
        product_id: foundProduct.id,
        variant_id: foundVariant.id,
        status: "active",
        created_at: new Date().toISOString(),
        notified_at: null,
      };
      db.backInStock.unshift(sub);
      saveDB();
      return ok(201, backInStockShape(db, sub));
    },
  },
  {
    method: "post",
    pattern: /^\/back-in-stock\/cancel\/?$/,
    handler: ({ db, me, body }) => {
      const subId = body.subscription_id ? Number(body.subscription_id) : null;
      const vid = body.variant_id ? Number(body.variant_id) : null;
      const rawEmail = String(body.email ?? me?.email ?? "").trim().toLowerCase();
      let sub: DBBackInStockSubscription | undefined;
      if (subId) {
        sub = db.backInStock.find((s) => s.id === subId && s.status === "active");
        if (!sub) fail(404, { detail: "Active subscription not found." });
        if (me) {
          if (sub.user_id !== me.id && sub.email !== me.email.toLowerCase() && !me.is_staff) {
            fail(403, { detail: "You cannot cancel another customer's subscription." });
          }
        } else if (sub.email !== rawEmail) {
          fail(403, { detail: "Email does not match subscription." });
        }
      } else if (vid && rawEmail) {
        sub = db.backInStock.find((s) => s.variant_id === vid && s.email === rawEmail && s.status === "active");
        if (!sub) fail(404, { detail: "No active subscription found for this variant and email." });
      } else {
        fail(400, { detail: "Provide subscription_id or variant_id." });
      }
      sub.status = "cancelled";
      saveDB();
      return ok(200, { ok: true, cancelled: true, id: sub.id });
    },
  },
  {
    method: "delete",
    pattern: /^\/back-in-stock\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      const sub = db.backInStock.find((s) => s.id === Number(m[1]));
      if (!sub) fail(404, { detail: "Subscription not found." });
      if (sub.user_id !== me.id && sub.email !== me.email.toLowerCase() && !me.is_staff) fail(403, { detail: "Not permitted." });
      if (sub.status === "active") sub.status = "cancelled";
      saveDB();
      return ok(204, null);
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/inventory\/analytics\/?$/,
    handler: ({ db, me, query }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (!me.is_staff) fail(403, { detail: "Staff only." });
      const rawThreshold = query.get("threshold");
      const hasOverride = rawThreshold !== null && rawThreshold.trim() !== "";
      let threshold = db.settings.low_stock_threshold;
      if (hasOverride) {
        const parsed = Number(rawThreshold);
        if (!Number.isInteger(parsed) || parsed < 0) {
          fail(400, { threshold: ["Low-stock threshold must be a non-negative integer."] });
        }
        threshold = parsed;
      }

      let totalVariants = 0;
      let totalAvailableStock = 0;
      let inStockVariantsCount = 0;
      let lowStockVariantsCount = 0;
      let outOfStockVariantsCount = 0;
      let estimatedInventoryValueCents = 0;
      let lowStockProductsCount = 0;
      let outOfStockProductsCount = 0;

      for (const p of db.products) {
        let productStock = 0;
        let hasAlert = false;
        for (const v of p.variants) {
          totalVariants += 1;
          totalAvailableStock += v.stock;
          productStock += v.stock;
          const unitCents = v.price_override_cents ?? p.sale_price_cents ?? p.base_price_cents;
          estimatedInventoryValueCents += v.stock * unitCents;
          const effThreshold = hasOverride ? threshold : (v.low_stock_threshold ?? threshold);
          const st = getStockStatus(v.stock, effThreshold);
          if (st === "out_of_stock") {
            outOfStockVariantsCount += 1;
            hasAlert = true;
          } else if (st === "low_stock") {
            lowStockVariantsCount += 1;
            hasAlert = true;
          } else {
            inStockVariantsCount += 1;
          }
        }
        if (productStock === 0) {
          outOfStockProductsCount += 1;
        } else if (hasAlert) {
          lowStockProductsCount += 1;
        }
      }

      return ok(200, {
        currency: db.settings.currency,
        low_stock_threshold: threshold,
        total_products: db.products.length,
        total_variants: totalVariants,
        total_available_stock: totalAvailableStock,
        in_stock_variants_count: inStockVariantsCount,
        low_stock_variants_count: lowStockVariantsCount,
        out_of_stock_variants_count: outOfStockVariantsCount,
        low_stock_products_count: lowStockProductsCount,
        out_of_stock_products_count: outOfStockProductsCount,
        estimated_inventory_value: centsToStr(estimatedInventoryValueCents),
      });
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/inventory\/export\/?$/,
    handler: ({ db, me, query }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (!me.is_staff) fail(403, { detail: "Staff only." });
      const { rows } = buildMockInventoryRows(db, query);
      const now = new Date();
      const exportDate = now.toISOString().replace("T", " ").slice(0, 19) + " UTC";
      const headers = [
        "Product Name",
        "SKU",
        "Category",
        "Size",
        "Color",
        "Price",
        "Currency",
        "Quantity",
        "Stock Value",
        "Stock Status",
        "Low Stock Threshold",
        "Export Date",
      ];
      const lines = [headers.join(",")];
      for (const r of rows) {
        lines.push(
          [
            escapeCsvField(r.product_name),
            escapeCsvField(r.sku),
            escapeCsvField(r.category_name),
            escapeCsvField(r.size_name),
            escapeCsvField(r.color_name),
            escapeCsvField(r.price),
            escapeCsvField(db.settings.currency),
            String(r.stock),
            escapeCsvField(r.stock_value),
            escapeCsvField(STOCK_STATUS_LABELS[r.status]),
            String(r.threshold),
            escapeCsvField(exportDate),
          ].join(",")
        );
      }
      const csvText = "\ufeff" + lines.join("\r\n");
      const filename = `studio-inventory-${now.toISOString().slice(0, 10)}.csv`;
      return ok(200, new Blob([csvText], { type: "text/csv;charset=utf-8" }), {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "x-content-options": "nosniff",
      });
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/inventory\/?$/,
    handler: ({ db, me, query }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (!me.is_staff) fail(403, { detail: "Staff only." });
      const { rows, threshold } = buildMockInventoryRows(db, query);

      if (query.has("page") || query.has("page_size")) {
        const rawPage = Number(query.get("page") ?? 1);
        const rawSize = Number(query.get("page_size") ?? 20);
        const pageSize = Number.isFinite(rawSize) ? Math.min(100, Math.max(1, Math.floor(rawSize))) : 20;
        const numPages = Math.max(1, Math.ceil(rows.length / pageSize));
        const page = Number.isFinite(rawPage) ? Math.min(numPages, Math.max(1, Math.floor(rawPage))) : 1;
        const start = (page - 1) * pageSize;
        return ok(200, {
          count: rows.length,
          page,
          page_size: pageSize,
          num_pages: numPages,
          has_next: page < numPages,
          has_previous: page > 1,
          currency: db.settings.currency,
          threshold,
          results: rows.slice(start, start + pageSize),
        });
      }

      return ok(200, rows);
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/inventory\/movements\/?$/,
    handler: ({ db, me, query }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (!me.is_staff) fail(403, { detail: "Staff only." });
      let list = [...(db.inventoryAdjustments ?? [])].sort(
        (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id
      );

      const product = (query.get("product") ?? "").trim();
      if (product && product !== "all") {
        if (/^\d+$/.test(product)) {
          list = list.filter((a) => a.product_id === Number(product));
        } else {
          const p = db.products.find((pp) => pp.slug === product);
          list = p ? list.filter((a) => a.product_id === p.id) : [];
        }
      }

      const variantId = (query.get("variant_id") ?? "").trim();
      if (/^\d+$/.test(variantId)) {
        list = list.filter((a) => a.variant_id === Number(variantId));
      }

      const movementType = (query.get("movement_type") ?? "").trim().toLowerCase();
      if (movementType && movementType !== "all") {
        if (!(movementType in MOVEMENT_TYPE_LABELS)) {
          fail(400, { movement_type: ["Invalid movement type."] });
        }
        list = list.filter((a) => (a.movement_type ?? "adjustment") === movementType);
      }

      const dateFrom = (query.get("date_from") ?? "").trim();
      if (dateFrom) {
        list = list.filter((a) => a.created_at.slice(0, 10) >= dateFrom);
      }

      const dateTo = (query.get("date_to") ?? "").trim();
      if (dateTo) {
        list = list.filter((a) => a.created_at.slice(0, 10) <= dateTo);
      }

      const q = (query.get("q") ?? "").trim().toLowerCase();
      if (q) {
        list = list.filter(
          (a) =>
            a.sku.toLowerCase().includes(q) ||
            a.product_name.toLowerCase().includes(q) ||
            (a.order_number ?? "").toLowerCase().includes(q) ||
            a.note.toLowerCase().includes(q) ||
            (a.adjusted_by_email ?? "").toLowerCase().includes(q)
        );
      }

      const rawPage = Number(query.get("page") ?? 1);
      const rawSize = Number(query.get("page_size") ?? 20);
      const pageSize = Number.isFinite(rawSize) ? Math.min(100, Math.max(1, Math.floor(rawSize))) : 20;
      const numPages = Math.max(1, Math.ceil(list.length / pageSize));
      const page = Number.isFinite(rawPage) ? Math.min(numPages, Math.max(1, Math.floor(rawPage))) : 1;
      const start = (page - 1) * pageSize;

      return ok(200, {
        count: list.length,
        page,
        page_size: pageSize,
        num_pages: numPages,
        has_next: page < numPages,
        has_previous: page > 1,
        results: list.slice(start, start + pageSize),
      });
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/inventory\/adjustments\/?$/,
    handler: ({ db, me, query }) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (!me.is_staff) fail(403, { detail: "Staff only." });
      let list = [...(db.inventoryAdjustments ?? [])].sort((a, b) =>
        b.created_at.localeCompare(a.created_at) || b.id - a.id
      );

      const variantId = (query.get("variant_id") ?? "").trim();
      if (/^\d+$/.test(variantId)) {
        list = list.filter((a) => a.variant_id === Number(variantId));
      }

      const reason = (query.get("reason") ?? "").trim().toLowerCase();
      if (reason && reason !== "all") {
        list = list.filter((a) => a.reason === reason);
      }

      const q = (query.get("q") ?? "").trim().toLowerCase();
      if (q) {
        list = list.filter(
          (a) =>
            a.sku.toLowerCase().includes(q) ||
            a.product_name.toLowerCase().includes(q) ||
            a.note.toLowerCase().includes(q) ||
            a.reason.toLowerCase().includes(q) ||
            (a.adjusted_by_email ?? "").toLowerCase().includes(q)
        );
      }

      const rawLimit = Number(query.get("limit") ?? 50);
      const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 50;
      return ok(200, list.slice(0, limit));
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/inventory\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me) fail(401, { detail: "Authentication credentials were not provided." });
      if (!me.is_staff) fail(403, { detail: "Staff only." });

      const hasStock = Object.prototype.hasOwnProperty.call(body, "stock");
      const hasThreshold = Object.prototype.hasOwnProperty.call(body, "low_stock_threshold");
      if (!hasStock && !hasThreshold) {
        fail(400, { detail: ["Provide stock and/or low_stock_threshold to update."] });
      }

      let nextStock: number | null = null;
      if (hasStock) {
        const rawStock = body.stock;
        if (typeof rawStock === "boolean" || rawStock === null || rawStock === undefined || !Number.isInteger(Number(rawStock)) || String(rawStock).trim() === "") {
          fail(400, { stock: ["A valid non-negative integer is required."] });
        }
        nextStock = Number(rawStock);
        if (nextStock < 0) fail(400, { stock: ["Stock cannot be negative."] });
      }

      let nextVariantThreshold: number | null = null;
      if (hasThreshold) {
        const rawVt = body.low_stock_threshold;
        if (rawVt === null || rawVt === undefined || String(rawVt).trim() === "") {
          nextVariantThreshold = null;
        } else if (typeof rawVt === "boolean" || !Number.isInteger(Number(rawVt)) || Number(rawVt) < 0) {
          fail(400, { low_stock_threshold: ["Low-stock threshold must be a non-negative integer."] });
        } else {
          nextVariantThreshold = Number(rawVt);
        }
      }

      const rawReason = String(body.reason ?? "correction").trim().toLowerCase() as InventoryAdjustmentReason;
      if (!(rawReason in ADJUSTMENT_REASON_LABELS)) {
        fail(400, { reason: ["Invalid adjustment reason."] });
      }
      const note = String(body.note ?? "").trim().slice(0, 300);

      let matchedProduct: DBProduct | undefined;
      let matchedVariant: DBVariant | undefined;
      for (const p of db.products) {
        const found = p.variants.find((vv) => vv.id === Number(m[1]));
        if (found) {
          matchedProduct = p;
          matchedVariant = found;
          break;
        }
      }
      if (!matchedProduct || !matchedVariant) fail(404, { detail: "Not found." });

      const prevStock = matchedVariant.stock;
      if (body.expected_stock !== undefined && body.expected_stock !== null && String(body.expected_stock).trim() !== "") {
        const expected = Number(body.expected_stock);
        if (!Number.isInteger(expected) || expected < 0) {
          fail(400, { expected_stock: ["A valid non-negative integer is required."] });
        }
        if (prevStock !== expected) {
          fail(409, {
            detail: `Stock was updated concurrently (expected ${expected}, found ${prevStock}). Please refresh and try again.`,
            current_stock: prevStock,
            expected_stock: expected,
          });
        }
      }

      let adjustment: InventoryAdjustment | null = null;
      let notifiedCount = 0;
      const stockChanged = hasStock && nextStock !== null && nextStock !== prevStock;
      const thresholdChanged = hasThreshold && (matchedVariant.low_stock_threshold ?? null) !== nextVariantThreshold;

      if (stockChanged && nextStock !== null) {
        matchedVariant.stock = nextStock;
        if (!db.inventoryAdjustments) db.inventoryAdjustments = [];
        if (!db.seq.inventoryAdjustment) db.seq.inventoryAdjustment = 100;
        const colorName = db.colors.find((c) => c.id === matchedVariant!.color_id)?.name ?? "";
        const sizeName = db.sizes.find((s) => s.id === matchedVariant!.size_id)?.name ?? "";
        const fullName = `${me.first_name} ${me.last_name}`.trim();
        const movementType: InventoryMovementType = rawReason === "restock" ? "restock" : "adjustment";
        adjustment = {
          id: nextId(db.seq, "inventoryAdjustment"),
          variant_id: matchedVariant.id,
          sku: matchedVariant.sku,
          product_id: matchedProduct.id,
          product_name: matchedProduct.name,
          color_name: colorName,
          size_name: sizeName,
          previous_quantity: prevStock,
          new_quantity: nextStock,
          delta: nextStock - prevStock,
          movement_type: movementType,
          movement_type_label: MOVEMENT_TYPE_LABELS[movementType],
          reason: rawReason,
          reason_label: ADJUSTMENT_REASON_LABELS[rawReason],
          note,
          order_number: "",
          adjusted_by_id: me.id,
          adjusted_by_name: fullName || me.email,
          adjusted_by_email: me.email,
          created_at: new Date().toISOString(),
        };
        db.inventoryAdjustments.unshift(adjustment);
        notifiedCount = notifyMockBackInStock(db, matchedVariant.id, prevStock, nextStock);
      }
      if (thresholdChanged) {
        matchedVariant.low_stock_threshold = nextVariantThreshold;
      }
      if (stockChanged || thresholdChanged) {
        saveDB();
      }

      return ok(200, {
        variant_id: matchedVariant.id,
        previous_stock: prevStock,
        stock: matchedVariant.stock,
        low_stock_threshold: matchedVariant.low_stock_threshold ?? null,
        threshold: matchedVariant.low_stock_threshold ?? db.settings.low_stock_threshold,
        notified_count: notifiedCount,
        adjustment,
      });
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/back-in-stock\/?$/,
    handler: ({ db, me, query }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const statusFilter = query.get("status") as BackInStockStatus | "all" | null;
      const variantId = query.get("variant_id");
      let list = [...db.backInStock];
      if (statusFilter && statusFilter !== "all") {
        list = list.filter((s) => s.status === statusFilter);
      }
      if (variantId) {
        list = list.filter((s) => s.variant_id === Number(variantId));
      }
      return ok(200, {
        counts: {
          active: db.backInStock.filter((s) => s.status === "active").length,
          notified: db.backInStock.filter((s) => s.status === "notified").length,
          cancelled: db.backInStock.filter((s) => s.status === "cancelled").length,
        },
        subscriptions: list.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100).map((s) => backInStockShape(db, s)),
      });
    },
  },

  // --- admin: collections ---
  {
    method: "get",
    pattern: /^\/admin\/collections\/?$/,
    handler: ({ db, me }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      return ok(200, db.collections);
    },
  },
  {
    method: "post",
    pattern: /^\/admin\/collections\/?$/,
    handler: ({ db, me, body }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      let slug = slugify(String(body.name ?? ""));
      if (!slug) fail(400, errField("name", "Name is required."));
      let suffix = 2;
      while (db.collections.some((c) => c.slug === slug)) slug = `${slugify(String(body.name))}-${suffix++}`;
      const coll: Collection = {
        id: nextId(db.seq, "coupon"),
        name: String(body.name),
        slug,
        tagline: String(body.tagline ?? ""),
        description: String(body.description ?? ""),
        hero_image: null,
        product_ids: (body.product_ids as number[]) ?? [],
      };
      db.collections.push(coll);
      saveDB();
      return ok(201, coll);
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/collections\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const coll = db.collections.find((c) => c.id === Number(m[1]));
      if (!coll) fail(404, { detail: "Not found." });
      if (typeof body.name === "string") coll.name = body.name;
      if (typeof body.tagline === "string") coll.tagline = body.tagline;
      if (typeof body.description === "string") coll.description = body.description;
      if (Array.isArray(body.product_ids)) coll.product_ids = body.product_ids as number[];
      saveDB();
      return ok(200, coll);
    },
  },
  {
    method: "delete",
    pattern: /^\/admin\/collections\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      db.collections = db.collections.filter((c) => c.id !== Number(m[1]));
      saveDB();
      return ok(204, null);
    },
  },

  // --- admin: looks / outfits ---
  {
    method: "get",
    pattern: /^\/admin\/(?:looks|outfits)\/?$/,
    handler: ({ db, me, query }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      let list = db.outfits;
      const statusParam = query.get("status");
      if (statusParam && statusParam !== "all") {
        list = list.filter((o) => o.status === statusParam);
      }
      return ok(
        200,
        list.sort((a, b) => a.sort_order - b.sort_order).map((o) => outfitSummary(db, o))
      );
    },
  },
  {
    method: "post",
    pattern: /^\/admin\/(?:looks|outfits)\/?$/,
    handler: ({ db, me, body }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      let slug = slugify(String(body.slug || body.name || ""));
      if (!slug) fail(400, errField("name", "Name is required."));
      let suffix = 2;
      while (db.outfits.some((o) => o.slug === slug)) {
        slug = `${slugify(String(body.name))}-${suffix++}`;
      }
      const rawItems = (body.items as { product_id: number; position?: number; styling_note?: string; is_featured_item?: boolean }[]) ?? [];
      const outfit: DBOutfit = {
        id: nextId(db.seq, "coupon"),
        name: String(body.name),
        slug,
        description: String(body.description ?? ""),
        cover_image: String(body.cover_image ?? ""),
        cover_image_alt: String(body.cover_image_alt ?? ""),
        hero_image: String(body.hero_image ?? ""),
        gallery_images: (body.gallery_images as { url: string; alt?: string }[]) ?? [],
        status: (body.status as "draft" | "published" | "archived") ?? "draft",
        is_featured: Boolean(body.is_featured),
        sort_order: Number(body.sort_order ?? 0),
        bundle_discount_type: (body.bundle_discount_type as "none" | "percent" | "fixed") ?? "none",
        bundle_discount_value: String(body.bundle_discount_value ?? "0.00"),
        bundle_min_items: Number(body.bundle_min_items ?? 0),
        items: rawItems.map((it, idx) => ({
          id: idx + 1,
          product_id: Number(it.product_id),
          position: it.position ?? idx,
          styling_note: it.styling_note ?? "",
          is_featured_item: Boolean(it.is_featured_item),
        })),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.outfits.push(outfit);
      saveDB();
      return ok(201, outfitDetail(db, outfit));
    },
  },
  {
    method: "get",
    pattern: /^\/admin\/(?:looks|outfits)\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const o = db.outfits.find((look) => look.id === Number(m[1]));
      if (!o) fail(404, { detail: "Look not found." });
      return ok(200, outfitDetail(db, o));
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/(?:looks|outfits)\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const o = db.outfits.find((look) => look.id === Number(m[1]));
      if (!o) fail(404, { detail: "Look not found." });

      if (body.name !== undefined) o.name = String(body.name);
      if (body.slug !== undefined && body.slug !== o.slug) {
        const newSlug = slugify(String(body.slug));
        if (db.outfits.some((other) => other.id !== o.id && other.slug === newSlug)) {
          fail(400, errField("slug", "An outfit with this slug already exists."));
        }
        o.slug = newSlug;
      }
      if (body.description !== undefined) o.description = String(body.description);
      if (body.cover_image !== undefined) o.cover_image = String(body.cover_image);
      if (body.cover_image_alt !== undefined) o.cover_image_alt = String(body.cover_image_alt);
      if (body.hero_image !== undefined) o.hero_image = String(body.hero_image);
      if (body.gallery_images !== undefined) o.gallery_images = body.gallery_images as { url: string; alt?: string }[];
      if (body.status !== undefined) o.status = body.status as "draft" | "published" | "archived";
      if (body.is_featured !== undefined) o.is_featured = Boolean(body.is_featured);
      if (body.sort_order !== undefined) o.sort_order = Number(body.sort_order);
      if (body.bundle_discount_type !== undefined) o.bundle_discount_type = body.bundle_discount_type as "none" | "percent" | "fixed";
      if (body.bundle_discount_value !== undefined) o.bundle_discount_value = String(body.bundle_discount_value);
      if (body.bundle_min_items !== undefined) o.bundle_min_items = Number(body.bundle_min_items);

      if (body.items !== undefined) {
        const rawItems = (body.items as { product_id: number; position?: number; styling_note?: string; is_featured_item?: boolean }[]) ?? [];
        o.items = rawItems.map((it, idx) => ({
          id: idx + 1,
          product_id: Number(it.product_id),
          position: it.position ?? idx,
          styling_note: it.styling_note ?? "",
          is_featured_item: Boolean(it.is_featured_item),
        }));
      }
      o.updated_at = new Date().toISOString();
      saveDB();
      return ok(200, outfitDetail(db, o));
    },
  },
  {
    method: "delete",
    pattern: /^\/admin\/(?:looks|outfits)\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      db.outfits = db.outfits.filter((look) => look.id !== Number(m[1]));
      saveDB();
      return ok(204, null);
    },
  },


  // --- admin: coupons ---
  {
    method: "get",
    pattern: /^\/admin\/coupons\/?$/,
    handler: ({ db, me }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      return ok(200, db.coupons);
    },
  },
  {
    method: "post",
    pattern: /^\/admin\/coupons\/?$/,
    handler: ({ db, me, body }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const code = String(body.code ?? "").toUpperCase().replace(/\s/g, "");
      if (!code) fail(400, errField("code", "Code is required."));
      if (db.coupons.some((c) => c.code === code)) fail(400, errField("code", "Code already exists."));
      const coupon: Coupon = {
        id: nextId(db.seq, "coupon"),
        code,
        type: body.type === "fixed" ? "fixed" : "percent",
        value: Math.max(0, Number(body.value) || 0),
        min_order_value: Number(body.min_order_value || 0).toFixed(2),
        max_uses: body.max_uses === null || body.max_uses === "" ? null : Math.max(0, Number(body.max_uses) || 0),
        uses: 0,
        expires_at: body.expires_at ? String(body.expires_at) : null,
        is_active: body.is_active !== false,
      };
      db.coupons.push(coupon);
      saveDB();
      return ok(201, coupon);
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/coupons\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const c = db.coupons.find((c) => c.id === Number(m[1]));
      if (!c) fail(404, { detail: "Not found." });
      if (typeof body.code === "string") c.code = String(body.code).toUpperCase().replace(/\s/g, "");
      if (typeof body.type === "string") c.type = body.type === "fixed" ? "fixed" : "percent";
      if (typeof body.value === "number") c.value = Math.max(0, body.value);
      if (typeof body.min_order_value === "string" || typeof body.min_order_value === "number") {
        c.min_order_value = Number(body.min_order_value || 0).toFixed(2);
      }
      if (body.max_uses === null || typeof body.max_uses === "number") {
        c.max_uses = body.max_uses === null ? null : Math.max(0, Number(body.max_uses) || 0);
      }
      if (body.expires_at === null || typeof body.expires_at === "string") c.expires_at = body.expires_at;
      if (typeof body.is_active === "boolean") c.is_active = body.is_active;
      saveDB();
      return ok(200, c);
    },
  },
  {
    method: "delete",
    pattern: /^\/admin\/coupons\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      db.coupons = db.coupons.filter((c) => c.id !== Number(m[1]));
      saveDB();
      return ok(204, null);
    },
  },

  // --- admin: reviews ---
  {
    method: "get",
    pattern: /^\/admin\/reviews\/?$/,
    handler: ({ db, me, query }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const status = query.get("status");
      const verified = query.get("verified");
      let list = db.reviews;
      if (status && status !== "all") list = list.filter((r) => r.status === (status as ReviewStatus));
      if (verified === "true") list = list.filter((r) => Boolean(r.verified_purchase));
      else if (verified === "false") list = list.filter((r) => !r.verified_purchase);
      return ok(200, [...list].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => reviewShape(db, r, me)));
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/reviews\/(\d+)\/?$/,
    handler: ({ db, me, body }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const r = db.reviews.find((r) => r.id === Number(m[1]));
      if (!r) fail(404, { detail: "Not found." });
      const st = String(body.status);
      if (!["pending", "approved", "hidden", "rejected"].includes(st)) {
        fail(400, errField("status", "Invalid status."));
      }
      r.status = st as ReviewStatus;
      if ("moderation_note" in body) {
        r.moderation_note = String(body.moderation_note ?? "").trim().slice(0, 300);
      }
      r.updated_at = new Date().toISOString();
      saveDB();
      return ok(200, reviewShape(db, r, me));
    },
  },
  {
    method: "delete",
    pattern: /^\/admin\/reviews\/(\d+)\/?$/,
    handler: ({ db, me }, m) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      db.reviews = db.reviews.filter((r) => r.id !== Number(m[1]));
      saveDB();
      return ok(204, null);
    },
  },

  // --- admin: settings ---
  {
    method: "get",
    pattern: /^\/admin\/settings\/?$/,
    handler: ({ me }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      return ok(200, getDB().settings);
    },
  },
  {
    method: "patch",
    pattern: /^\/admin\/settings\/?$/,
    handler: ({ db, me, body }) => {
      if (!me?.is_staff) fail(403, { detail: "Staff only." });
      const s: StoreSettings = db.settings;
      if (typeof body.store_name === "string") s.store_name = body.store_name;
      if (typeof body.tax_rate === "number") s.tax_rate = body.tax_rate;
      if (typeof body.shipping_flat_rate === "string" || typeof body.shipping_flat_rate === "number") {
        s.shipping_flat_rate = Number(body.shipping_flat_rate).toFixed(2);
      }
      if (body.free_shipping_threshold === null || typeof body.free_shipping_threshold === "string" || typeof body.free_shipping_threshold === "number") {
        s.free_shipping_threshold = body.free_shipping_threshold === null ? null : Number(body.free_shipping_threshold).toFixed(2);
      }
      if (typeof body.low_stock_threshold === "number") s.low_stock_threshold = Math.max(0, body.low_stock_threshold);
      saveDB();
      return ok(200, s);
    },
  },
];

function publicUser(_db: DBState, u: DBUser): User {
  return {
    id: u.id,
    email: u.email,
    first_name: u.first_name,
    last_name: u.last_name,
    role: u.role,
    is_staff: u.is_staff,
    email_verified: u.email_verified,
    created_at: u.created_at,
  };
}

// --- adapter entry ---

export const useMocks = (import.meta.env.VITE_USE_MOCKS ?? "true") !== "false";

export function mockAdapter(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(handle(config));
      } catch (e) {
        reject(e as AxiosError);
      }
    }, 150 + Math.random() * 250);
  });
}

function handle(config: InternalAxiosRequestConfig): AxiosResponse {
  const rawUrl = config.url ?? "";
  const url = rawUrl.replace(/^\/api/, "").split("?")[0];
  const query = new URLSearchParams((config.url ?? "").split("?")[1] ?? "");
  const method = (config.method ?? "get").toLowerCase();
  const db = getDB();

  const authHeader = String(config.headers?.Authorization ?? config.headers?.authorization ?? "");
  const me = authHeader.startsWith("Bearer ") ? decodeAccess(authHeader.slice(7)) : null;

  let body: Record<string, unknown> = {};
  if (typeof FormData !== "undefined" && config.data instanceof FormData) {
    const files: File[] = [];
    config.data.forEach((val, key) => {
      if (typeof File !== "undefined" && val instanceof File) {
        files.push(val);
      } else {
        body[key] = val;
      }
    });
    body._files = files;
  } else if (config.data && typeof config.data === "string") {
    try {
      body = JSON.parse(config.data);
    } catch {
      body = {};
    }
  } else if (config.data && typeof config.data === "object") {
    body = config.data as Record<string, unknown>;
  }

  const ctx: Ctx = {
    db,
    me,
    body,
    query,
    headers: (config.headers as Record<string, string>) ?? {},
  };

  for (const route of routes) {
    if (route.method !== method) continue;
    const match = url.match(route.pattern);
    if (!match) continue;
    return route.handler(ctx, match) as AxiosResponse;
  }

  fail(404, { detail: `No route matches ${method.toUpperCase()} ${url}` });
  throw new Error("unreachable");
}
