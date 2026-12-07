import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeftRight, ArrowRight, X } from "lucide-react";
import { MAX_COMPARE_ITEMS, useCompareStore } from "@/store/useCompareStore";
import { Button } from "@/components/ui/Button";

export function CompareBar() {
  const { pathname } = useLocation();
  const items = useCompareStore((s) => s.items);
  const removeItem = useCompareStore((s) => s.removeItem);
  const clearItems = useCompareStore((s) => s.clearItems);
  const [collapsed, setCollapsed] = useState(false);

  // Re-expand automatically when a user adds an item
  useEffect(() => {
    if (items.length > 0) {
      setCollapsed(false);
    }
  }, [items.length]);

  const hiddenRoute =
    pathname.startsWith("/compare") ||
    pathname.startsWith("/checkout") ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register");

  if (items.length === 0 || hiddenRoute) return null;

  if (collapsed) {
    return (
      <div className="fixed bottom-4 right-4 z-30">
        <Link
          to="/compare"
          className="inline-flex items-center gap-2 rounded-full border border-stone-300 bg-ink px-4 py-2.5 text-xs uppercase tracking-widest text-paper shadow-lg transition-transform hover:-translate-y-0.5"
        >
          <ArrowLeftRight size={14} strokeWidth={1.6} />
          <span>Compare ({items.length})</span>
        </Link>
      </div>
    );
  }

  return (
    <aside
      aria-label="Product comparison bar"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-paper/95 backdrop-blur-md shadow-editorial"
    >
      <div className="container-editorial flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 overflow-x-auto pb-1 sm:pb-0">
          <div className="shrink-0">
            <p className="text-[10px] uppercase tracking-widest text-stone-500 font-medium">
              Compare ({items.length}/{MAX_COMPARE_ITEMS})
            </p>
            <p className="text-[11px] text-stone-400 hidden sm:block">
              {items.length < 2
                ? "Select 1 more piece to compare"
                : "Ready for side-by-side view"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {items.map((item) => (
              <div
                key={item.id}
                className="group relative flex items-center gap-2 border border-stone-200 bg-stone-50 pr-6 pl-1.5 py-1 shrink-0"
              >
                {item.image ? (
                  <img
                    src={item.image}
                    alt={item.name}
                    className="size-8 object-cover bg-stone-100"
                  />
                ) : (
                  <div className="size-8 bg-stone-200 flex items-center justify-center text-[8px] font-mono text-stone-500">
                    STU
                  </div>
                )}
                <Link
                  to={`/products/${item.slug}`}
                  className="max-w-[110px] truncate text-[11px] font-medium text-ink hover:underline"
                >
                  {item.name}
                </Link>
                <button
                  type="button"
                  onClick={() => removeItem(item.id)}
                  aria-label={`Remove ${item.name} from comparison`}
                  className="absolute right-1 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-ink"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={clearItems}
            className="text-[11px] uppercase tracking-widest text-stone-500 hover:text-ink px-2 py-1.5"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Minimize comparison bar"
            className="text-[11px] uppercase tracking-widest text-stone-400 hover:text-ink px-2 py-1.5 hidden sm:inline-block"
          >
            Hide
          </button>
          <Link to="/compare">
            <Button size="sm" variant="primary">
              <span>Compare ({items.length})</span>
              <ArrowRight size={13} />
            </Button>
          </Link>
        </div>
      </div>
    </aside>
  );
}
