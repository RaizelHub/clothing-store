import { apiClient } from "./client";
import type { Cart, WishlistItem } from "@/types/api";

export interface AddToWishlistPayload {
  product_id: number;
  variant_id?: number | null;
}

export interface AddToWishlistResponse {
  id?: number;
  product_id: number;
  variant_id?: number | null;
  created?: boolean;
  count?: number;
}

export interface MoveToCartPayload {
  product_id: number;
  variant_id?: number | null;
  quantity?: number;
  keep_in_wishlist?: boolean;
}

export interface MoveToCartResponse {
  cart: Cart;
  wishlist: WishlistItem[];
}

export async function getWishlist(): Promise<WishlistItem[]> {
  const { data } = await apiClient.get<WishlistItem[]>("/wishlist/");
  return data;
}

export async function addToWishlist(
  input: number | AddToWishlistPayload,
): Promise<AddToWishlistResponse> {
  const payload = typeof input === "number" ? { product_id: input } : input;
  const { data } = await apiClient.post<AddToWishlistResponse>("/wishlist/", payload);
  return data;
}

export async function removeFromWishlist(product_id: number): Promise<void> {
  await apiClient.delete(`/wishlist/${product_id}/`);
}

export async function clearWishlist(): Promise<void> {
  await apiClient.delete("/wishlist/");
}

export async function mergeGuestWishlist(): Promise<WishlistItem[]> {
  const { data } = await apiClient.post<WishlistItem[]>("/wishlist/merge/");
  return data;
}

export async function moveWishlistItemToCart({
  product_id,
  ...body
}: MoveToCartPayload): Promise<MoveToCartResponse> {
  const { data } = await apiClient.post<MoveToCartResponse>(
    `/wishlist/${product_id}/move-to-cart/`,
    body,
  );
  return data;
}
