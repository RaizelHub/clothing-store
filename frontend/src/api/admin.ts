import { apiClient } from "./client";
import type {
  Address,
  AdminBackInStockResponse,
  BackInStockStatus,
  Collection,
  Coupon,
  Customer,
  DashboardStats,
  InventoryAdjustment,
  InventoryAdjustmentReason,
  InventoryAnalytics,
  InventoryMovementsQueryParams,
  InventoryQueryParams,
  MediaConfigStatus,
  Order,
  OrderStatus,
  ProductDetail,
  ProductImage,
  ProductSummary,
  Review,
  ReviewStatus,
  StockStatus,
  StoreSettings,
} from "@/types/api";

// --- Dashboard & orders ----------------------------------------------------

export async function getStats(): Promise<DashboardStats> {
  const { data } = await apiClient.get<DashboardStats>("/admin/stats/");
  return data;
}

export async function listAdminOrders(status?: OrderStatus | "all"): Promise<Order[]> {
  const params = status && status !== "all" ? { status } : {};
  const { data } = await apiClient.get<Order[]>("/admin/orders/", { params });
  return data;
}

export async function getAdminOrder(order_number: string): Promise<Order> {
  const { data } = await apiClient.get<Order>(`/admin/orders/${order_number}/`);
  return data;
}

export interface OrderUpdatePayload {
  status?: OrderStatus;
  tracking_number?: string | null;
  carrier?: string | null;
  note?: string;
}

export async function updateAdminOrder(order_number: string, payload: OrderUpdatePayload): Promise<Order> {
  const { data } = await apiClient.patch<Order>(`/admin/orders/${order_number}/`, payload);
  return data;
}

// --- Customers -------------------------------------------------------------

export async function listCustomers(): Promise<Customer[]> {
  const { data } = await apiClient.get<Customer[]>("/admin/customers/");
  return data;
}

export async function getCustomer(id: number): Promise<Customer & { addresses: Address[]; orders: Order[] }> {
  const { data } = await apiClient.get<Customer & { addresses: Address[]; orders: Order[] }>(`/admin/customers/${id}/`);
  return data;
}

// --- Products (admin) ------------------------------------------------------

export type AdminProduct = ProductDetail & { variants: ProductDetail["variants"] };

export async function listAdminProducts(q?: string): Promise<AdminProduct[]> {
  const { data } = await apiClient.get<AdminProduct[]>("/admin/products/", { params: q ? { q } : {} });
  return data;
}

export async function getAdminProduct(id: number): Promise<AdminProduct> {
  const { data } = await apiClient.get<AdminProduct>(`/admin/products/${id}/`);
  return data;
}

export interface VariantInput {
  sku: string;
  color_id: number;
  size_id: number;
  price_override_cents?: number | null;
  stock: number;
}

export interface ProductImageInput {
  id?: number;
  image?: string;
  alt?: string;
  color_id?: number | null;
  is_primary?: boolean;
}

export interface ProductInput {
  name: string;
  tagline?: string;
  description?: string;
  care?: string;
  fit?: string;
  base_price: string;
  sale_price?: string | null;
  category_id: number;
  is_featured?: boolean;
  is_new?: boolean;
  variants: VariantInput[];
  colors: { color_id: number; hex: string }[];
  images?: ProductImageInput[];
}

export async function createAdminProduct(payload: ProductInput): Promise<AdminProduct> {
  const { data } = await apiClient.post<AdminProduct>("/admin/products/", payload);
  return data;
}

export async function updateAdminProduct(id: number, payload: Partial<ProductInput>): Promise<AdminProduct> {
  const { data } = await apiClient.patch<AdminProduct>(`/admin/products/${id}/`, payload);
  return data;
}

export async function deleteAdminProduct(id: number): Promise<void> {
  await apiClient.delete(`/admin/products/${id}/`);
}

// --- Product Media & Gallery -----------------------------------------------

export async function getMediaConfig(): Promise<MediaConfigStatus> {
  const { data } = await apiClient.get<MediaConfigStatus>("/admin/media/config/");
  return data;
}

export async function uploadProductImages(
  productId: number,
  files: File[],
  options?: {
    alt?: string;
    color_id?: number | null;
    is_primary?: boolean;
    onProgress?: (percent: number) => void;
  }
): Promise<ProductImage[]> {
  const formData = new FormData();
  files.forEach((f) => formData.append("files", f));
  if (options?.alt) formData.append("alt", options.alt);
  if (options?.color_id !== undefined && options.color_id !== null) {
    formData.append("color_id", String(options.color_id));
  }
  if (options?.is_primary) formData.append("is_primary", "true");

  const { data } = await apiClient.post<ProductImage | ProductImage[]>(
    `/admin/products/${productId}/images/`,
    formData,
    {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (evt) => {
        if (options?.onProgress && evt.total) {
          options.onProgress(Math.min(100, Math.round((evt.loaded * 100) / evt.total)));
        }
      },
    }
  );
  return Array.isArray(data) ? data : [data];
}

export async function updateProductImage(
  productId: number,
  imageId: number,
  payload: {
    alt?: string;
    color_id?: number | null;
    is_primary?: boolean;
    file?: File;
  },
  onProgress?: (percent: number) => void
): Promise<ProductImage> {
  if (payload.file) {
    const formData = new FormData();
    formData.append("file", payload.file);
    if (payload.alt !== undefined) formData.append("alt", payload.alt);
    if (payload.color_id !== undefined) {
      formData.append("color_id", payload.color_id === null ? "" : String(payload.color_id));
    }
    if (payload.is_primary !== undefined) {
      formData.append("is_primary", payload.is_primary ? "true" : "false");
    }
    const { data } = await apiClient.patch<ProductImage>(
      `/admin/products/${productId}/images/${imageId}/`,
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
        onUploadProgress: (evt) => {
          if (onProgress && evt.total) {
            onProgress(Math.min(100, Math.round((evt.loaded * 100) / evt.total)));
          }
        },
      }
    );
    return data;
  }

  const { data } = await apiClient.patch<ProductImage>(
    `/admin/products/${productId}/images/${imageId}/`,
    {
      ...(payload.alt !== undefined ? { alt: payload.alt } : {}),
      ...(payload.color_id !== undefined ? { color_id: payload.color_id } : {}),
      ...(payload.is_primary !== undefined ? { is_primary: payload.is_primary } : {}),
    }
  );
  return data;
}

export async function deleteProductImage(
  productId: number,
  imageId: number
): Promise<{ deleted_id: number; images: ProductImage[] }> {
  const { data } = await apiClient.delete<{ deleted_id: number; images: ProductImage[] }>(
    `/admin/products/${productId}/images/${imageId}/`
  );
  return data;
}

export async function reorderProductImages(
  productId: number,
  imageIds: number[]
): Promise<ProductImage[]> {
  const { data } = await apiClient.post<ProductImage[]>(
    `/admin/products/${productId}/images/reorder/`,
    { image_ids: imageIds }
  );
  return data;
}

// --- Inventory -------------------------------------------------------------

export interface InventoryRow {
  variant_id: number;
  sku: string;
  product_id: number;
  product_name: string;
  category_id: number;
  category_name: string;
  category_slug: string;
  color_id: number;
  color_name: string;
  size_id: number;
  size_name: string;
  price: string;
  stock_value: string;
  stock: number;
  status: StockStatus;
  low: boolean;
  low_stock_threshold?: number | null;
  threshold: number;
  active_waitlist_count?: number;
  notified_waitlist_count?: number;
}

export interface PaginatedInventoryResponse {
  count: number;
  page: number;
  page_size: number;
  num_pages: number;
  has_next: boolean;
  has_previous: boolean;
  currency: string;
  threshold: number;
  results: InventoryRow[];
}

function buildInventoryParams(params?: InventoryQueryParams): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!params) return out;
  if (params.q?.trim()) out.q = params.q.trim();
  if (params.status && params.status !== "all") out.status = params.status;
  if (params.low) out.low = "true";
  if (params.category && params.category !== "all") out.category = params.category;
  if (params.color && params.color !== "all") out.color = params.color;
  if (params.size && params.size !== "all") out.size = params.size;
  if (params.sort && params.sort !== "default") out.sort = params.sort;
  if (params.threshold !== undefined && params.threshold !== null) out.threshold = params.threshold;
  if (params.page !== undefined) out.page = params.page;
  if (params.page_size !== undefined) out.page_size = params.page_size;
  return out;
}

export async function getInventory(lowOnly = false): Promise<InventoryRow[]> {
  const { data } = await apiClient.get<InventoryRow[]>("/admin/inventory/", {
    params: lowOnly ? { low: "true" } : {},
  });
  return data;
}

export async function getInventoryPage(params: InventoryQueryParams): Promise<PaginatedInventoryResponse> {
  const { data } = await apiClient.get<PaginatedInventoryResponse>("/admin/inventory/", {
    params: buildInventoryParams({ ...params, page: params.page ?? 1, page_size: params.page_size ?? 20 }),
  });
  return data;
}

export async function getInventoryAnalytics(threshold?: number): Promise<InventoryAnalytics> {
  const params = threshold !== undefined ? { threshold } : {};
  const { data } = await apiClient.get<InventoryAnalytics>("/admin/inventory/analytics/", { params });
  return data;
}

export async function exportInventoryCsv(params?: InventoryQueryParams): Promise<{ blob: Blob; filename: string }> {
  const queryParams = buildInventoryParams({ ...params, page: undefined, page_size: undefined });
  const res = await apiClient.get<Blob>("/admin/inventory/export/", {
    params: queryParams,
    responseType: "blob",
  });
  const disposition = String(res.headers?.["content-disposition"] ?? "");
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const fallbackName = `studio-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
  const filename = match?.[1] || fallbackName;
  const blob = res.data instanceof Blob ? res.data : new Blob([res.data], { type: "text/csv;charset=utf-8" });
  return { blob, filename };
}

export interface UpdateInventoryPayload {
  stock?: number;
  low_stock_threshold?: number | null;
  expected_stock?: number;
  reason?: InventoryAdjustmentReason;
  note?: string;
}

export interface UpdateInventoryResult {
  variant_id: number;
  previous_stock?: number;
  stock: number;
  low_stock_threshold?: number | null;
  threshold?: number;
  notified_count?: number;
  adjustment?: InventoryAdjustment | null;
}

export async function updateInventory(
  variant_id: number,
  stockOrPayload: number | UpdateInventoryPayload
): Promise<UpdateInventoryResult> {
  const payload = typeof stockOrPayload === "number" ? { stock: stockOrPayload } : stockOrPayload;
  const { data } = await apiClient.patch<UpdateInventoryResult>(
    `/admin/inventory/${variant_id}/`,
    payload
  );
  return data;
}

export interface PaginatedInventoryMovementsResponse {
  count: number;
  page: number;
  page_size: number;
  num_pages: number;
  has_next: boolean;
  has_previous: boolean;
  results: InventoryAdjustment[];
}

export async function listInventoryMovements(
  params?: InventoryMovementsQueryParams
): Promise<PaginatedInventoryMovementsResponse> {
  const query: Record<string, string | number> = {
    page: params?.page ?? 1,
    page_size: params?.page_size ?? 20,
  };
  if (params?.product && params.product !== "all") query.product = params.product;
  if (params?.variant_id !== undefined) query.variant_id = params.variant_id;
  if (params?.movement_type && params.movement_type !== "all") query.movement_type = params.movement_type;
  if (params?.date_from) query.date_from = params.date_from;
  if (params?.date_to) query.date_to = params.date_to;
  if (params?.q?.trim()) query.q = params.q.trim();
  const { data } = await apiClient.get<PaginatedInventoryMovementsResponse>("/admin/inventory/movements/", {
    params: query,
  });
  return data;
}

export async function listInventoryAdjustments(params?: {
  variant_id?: number;
  reason?: InventoryAdjustmentReason | "all";
  q?: string;
  limit?: number;
}): Promise<InventoryAdjustment[]> {
  const query: Record<string, string | number> = {};
  if (params?.variant_id !== undefined) query.variant_id = params.variant_id;
  if (params?.reason && params.reason !== "all") query.reason = params.reason;
  if (params?.q?.trim()) query.q = params.q.trim();
  if (params?.limit !== undefined) query.limit = params.limit;
  const { data } = await apiClient.get<InventoryAdjustment[]>("/admin/inventory/adjustments/", { params: query });
  return data;
}

export async function getAdminBackInStock(params?: {
  status?: BackInStockStatus | "all";
  variant_id?: number;
}): Promise<AdminBackInStockResponse> {
  const { data } = await apiClient.get<AdminBackInStockResponse>("/admin/back-in-stock/", { params });
  return data;
}

// --- Collections -----------------------------------------------------------

export async function listAdminCollections(): Promise<Collection[]> {
  const { data } = await apiClient.get<Collection[]>("/admin/collections/");
  return data;
}

export async function createAdminCollection(payload: {
  name: string;
  tagline?: string;
  description?: string;
  product_ids: number[];
}): Promise<Collection> {
  const { data } = await apiClient.post<Collection>("/admin/collections/", payload);
  return data;
}

export async function updateAdminCollection(
  id: number,
  payload: { name?: string; tagline?: string; description?: string; product_ids?: number[] }
): Promise<Collection> {
  const { data } = await apiClient.patch<Collection>(`/admin/collections/${id}/`, payload);
  return data;
}

export async function deleteAdminCollection(id: number): Promise<void> {
  await apiClient.delete(`/admin/collections/${id}/`);
}

// --- Coupons ---------------------------------------------------------------

export async function listAdminCoupons(): Promise<Coupon[]> {
  const { data } = await apiClient.get<Coupon[]>("/admin/coupons/");
  return data;
}

export interface CouponInput {
  code: string;
  type: "percent" | "fixed";
  value: number;
  min_order_value: number;
  max_uses: number | null;
  expires_at: string | null;
  is_active: boolean;
}

export async function createAdminCoupon(payload: CouponInput): Promise<Coupon> {
  const { data } = await apiClient.post<Coupon>("/admin/coupons/", payload);
  return data;
}

export async function updateAdminCoupon(id: number, payload: Partial<CouponInput>): Promise<Coupon> {
  const { data } = await apiClient.patch<Coupon>(`/admin/coupons/${id}/`, payload);
  return data;
}

export async function deleteAdminCoupon(id: number): Promise<void> {
  await apiClient.delete(`/admin/coupons/${id}/`);
}

// --- Reviews ---------------------------------------------------------------

export async function listAdminReviews(
  status?: ReviewStatus | "all",
  verifiedOnly = false
): Promise<Review[]> {
  const params: Record<string, string> = {};
  if (status && status !== "all") params.status = status;
  if (verifiedOnly) params.verified = "true";
  const { data } = await apiClient.get<Review[]>("/admin/reviews/", { params });
  return data;
}

export async function setReviewStatus(
  id: number,
  status: ReviewStatus,
  moderation_note?: string
): Promise<Review> {
  const payload: { status: ReviewStatus; moderation_note?: string } = { status };
  if (moderation_note !== undefined) payload.moderation_note = moderation_note;
  const { data } = await apiClient.patch<Review>(`/admin/reviews/${id}/`, payload);
  return data;
}

export async function deleteReview(id: number): Promise<void> {
  await apiClient.delete(`/admin/reviews/${id}/`);
}

// --- Settings --------------------------------------------------------------

export async function getStoreSettings(): Promise<StoreSettings> {
  const { data } = await apiClient.get<StoreSettings>("/admin/settings/");
  return data;
}

export async function updateStoreSettings(payload: Partial<StoreSettings>): Promise<StoreSettings> {
  const { data } = await apiClient.patch<StoreSettings>("/admin/settings/", payload);
  return data;
}

// --- Catalog (public, for admin pickers) -----------------------------------

export async function listAllProducts(): Promise<ProductSummary[]> {
  const { data } = await apiClient.get<{ results: ProductSummary[] }>("/products/");
  return data.results;
}