import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addToWishlist,
  clearWishlist,
  getWishlist,
  mergeGuestWishlist,
  moveWishlistItemToCart,
  removeFromWishlist,
  type AddToWishlistPayload,
  type MoveToCartPayload,
} from "@/api/wishlist";

export function useWishlist() {
  return useQuery({
    queryKey: ["wishlist"],
    queryFn: getWishlist,
    staleTime: 30 * 1000,
  });
}

export function useWishlistActions() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["wishlist"] });

  const add = useMutation({
    mutationFn: (input: number | AddToWishlistPayload) => addToWishlist(input),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (product_id: number) => removeFromWishlist(product_id),
    onSuccess: refresh,
  });

  const clear = useMutation({
    mutationFn: clearWishlist,
    onSuccess: () => {
      queryClient.setQueryData(["wishlist"], []);
      refresh();
    },
  });

  const merge = useMutation({
    mutationFn: mergeGuestWishlist,
    onSuccess: (items) => {
      queryClient.setQueryData(["wishlist"], items);
    },
  });

  const moveToCart = useMutation({
    mutationFn: (payload: MoveToCartPayload) => moveWishlistItemToCart(payload),
    onSuccess: (data) => {
      queryClient.setQueryData(["cart"], data.cart);
      queryClient.setQueryData(["wishlist"], data.wishlist);
    },
  });

  return { add, remove, clear, merge, moveToCart };
}
