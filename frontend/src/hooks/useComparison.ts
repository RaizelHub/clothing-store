import { useQueries } from "@tanstack/react-query";
import { getProduct } from "@/api/products";
import { useCompareStore, type CompareEntry } from "@/store/useCompareStore";
import type { ProductDetail } from "@/types/api";

export interface FailedCompareEntry {
  entry: CompareEntry;
  error: unknown;
}

export function useComparison() {
  const entries = useCompareStore((s) => s.items);
  const removeItem = useCompareStore((s) => s.removeItem);
  const clearItems = useCompareStore((s) => s.clearItems);

  const results = useQueries({
    queries: entries.map((entry) => ({
      queryKey: ["products", entry.slug],
      queryFn: () => getProduct(entry.slug),
      staleTime: 60 * 1000,
      retry: 1,
    })),
  });

  const products: ProductDetail[] = [];
  const failedEntries: FailedCompareEntry[] = [];

  results.forEach((res, idx) => {
    if (res.data) {
      products.push(res.data);
    } else if (res.isError && entries[idx]) {
      failedEntries.push({ entry: entries[idx], error: res.error });
    }
  });

  const isLoading = entries.length > 0 && results.some((r) => r.isLoading);
  const isFetching = results.some((r) => r.isFetching);
  const isAllError =
    entries.length > 0 &&
    products.length === 0 &&
    failedEntries.length === entries.length;

  const refetchAll = () => {
    results.forEach((r) => {
      void r.refetch();
    });
  };

  return {
    entries,
    products,
    failedEntries,
    isLoading,
    isFetching,
    isAllError,
    refetchAll,
    removeItem,
    clearItems,
  };
}
