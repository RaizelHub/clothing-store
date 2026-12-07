import { create } from "zustand";
import { getImageUrl, getProductCardImages } from "@/lib/images";
import type { ProductSummary } from "@/types/api";

export const MAX_COMPARE_ITEMS = 4;
export const COMPARE_STORAGE_KEY = "studio_compare_items";

export interface CompareEntry {
  id: number;
  slug: string;
  name: string;
  image: string | null;
  price_effective: string;
  addedAt: string;
}

export type CompareActionResult = {
  ok: boolean;
  status: "added" | "removed" | "duplicate" | "limit_reached";
  message: string;
};

type CompareSource = Pick<
  ProductSummary,
  "id" | "slug" | "name" | "images" | "price_effective"
>;

function readCompareStorage(): CompareEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(COMPARE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<number>();
    const valid: CompareEntry[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof entry.id === "number" &&
        typeof entry.slug === "string" &&
        !seen.has(entry.id)
      ) {
        seen.add(entry.id);
        valid.push({
          id: entry.id,
          slug: entry.slug,
          name: typeof entry.name === "string" ? entry.name : entry.slug,
          image: typeof entry.image === "string" ? entry.image : null,
          price_effective:
            typeof entry.price_effective === "string" ? entry.price_effective : "",
          addedAt:
            typeof entry.addedAt === "string"
              ? entry.addedAt
              : new Date().toISOString(),
        });
      }
      if (valid.length >= MAX_COMPARE_ITEMS) break;
    }
    return valid;
  } catch {
    return [];
  }
}

function writeCompareStorage(items: CompareEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // private mode / storage quota exceeded — fallback gracefully to in-memory state
  }
}

function toCompareEntry(product: CompareSource): CompareEntry {
  const { primary } = getProductCardImages(product.images, null);
  const image = getImageUrl(primary, "thumbnail") ?? getImageUrl(primary);
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    image,
    price_effective: product.price_effective,
    addedAt: new Date().toISOString(),
  };
}

interface CompareState {
  items: CompareEntry[];
  addItem: (product: CompareSource) => CompareActionResult;
  removeItem: (productId: number) => void;
  toggleItem: (product: CompareSource) => CompareActionResult;
  clearItems: () => void;
  syncFromStorage: () => void;
}

export const useCompareStore = create<CompareState>((set, get) => ({
  items: readCompareStorage(),

  addItem: (product) => {
    const current = get().items;
    if (current.some((item) => item.id === product.id)) {
      return {
        ok: false,
        status: "duplicate",
        message: `${product.name} is already in your comparison list.`,
      };
    }
    if (current.length >= MAX_COMPARE_ITEMS) {
      return {
        ok: false,
        status: "limit_reached",
        message: `You can compare up to ${MAX_COMPARE_ITEMS} pieces at a time. Remove an item first.`,
      };
    }
    const next = [...current, toCompareEntry(product)];
    writeCompareStorage(next);
    set({ items: next });
    return {
      ok: true,
      status: "added",
      message: `Added ${product.name} to comparison (${next.length}/${MAX_COMPARE_ITEMS}).`,
    };
  },

  removeItem: (productId) => {
    const next = get().items.filter((item) => item.id !== productId);
    writeCompareStorage(next);
    set({ items: next });
  },

  toggleItem: (product) => {
    const current = get().items;
    if (current.some((item) => item.id === product.id)) {
      const next = current.filter((item) => item.id !== product.id);
      writeCompareStorage(next);
      set({ items: next });
      return {
        ok: true,
        status: "removed",
        message: `Removed ${product.name} from comparison.`,
      };
    }
    return get().addItem(product);
  },

  clearItems: () => {
    writeCompareStorage([]);
    set({ items: [] });
  },

  syncFromStorage: () => {
    set({ items: readCompareStorage() });
  },
}));

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === COMPARE_STORAGE_KEY) {
      useCompareStore.getState().syncFromStorage();
    }
  });
}
