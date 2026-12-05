import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, EyeOff, ShieldCheck, Trash2 } from "lucide-react";
import { deleteReview, listAdminReviews, setReviewStatus } from "@/api/admin";
import { Input } from "@/components/ui/fields";
import { Notice, Stars, Skeleton } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/StateViews";
import { getApiErrorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import type { ReviewStatus as Status } from "@/types/api";
import { cn } from "@/lib/utils";

const TABS: { key: Status | "all"; label: string }[] = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "hidden", label: "Hidden" },
  { key: "all", label: "All" },
];

export function AdminReviews() {
  const [tab, setTab] = useState<Status | "all">("pending");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const { data: reviews, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["admin", "reviews", tab, verifiedOnly],
    queryFn: () => listAdminReviews(tab, verifiedOnly),
  });

  const setStatus = useMutation({
    mutationFn: ({ id, status, moderationNote }: { id: number; status: Status; moderationNote?: string }) =>
      setReviewStatus(id, status, moderationNote),
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => setErrorMsg(getApiErrorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteReview(id),
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e) => setErrorMsg(getApiErrorMessage(e)),
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl">Reviews</h1>
          <p className="mt-1 text-sm text-stone-500">
            Moderate customer reviews, verify buyer badges, and manage publication status.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setVerifiedOnly((v) => !v)}
          className={cn(
            "inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs uppercase tracking-widest transition-colors",
            verifiedOnly ? "border-ink bg-ink text-paper" : "border-stone-300 text-stone-600 hover:border-ink"
          )}
        >
          <ShieldCheck size={13} />
          {verifiedOnly ? "Verified Buyers Only" : "Filter Verified Buyers"}
        </button>
      </header>

      {errorMsg && <Notice tone="error">{errorMsg}</Notice>}

      <div className="flex flex-wrap gap-1 border-b border-stone-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "border-b-2 px-4 py-2 text-xs uppercase tracking-widest transition-colors",
              tab === t.key ? "border-ink text-ink" : "border-transparent text-stone-400 hover:text-stone-600"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {isError ? (
          <ErrorState
            title="Reviews unavailable"
            message="Unable to load reviews for moderation."
            onRetry={() => refetch()}
            isRetrying={isFetching}
          />
        ) : isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
        ) : !reviews || reviews.length === 0 ? (
          <div className="border border-dashed border-stone-200 py-12 text-center">
            <p className="text-sm font-medium text-stone-600">No {tab === "all" ? "" : `${tab} `}reviews</p>
            <p className="mt-1 text-xs text-stone-400">
              Customer submissions will be queued here for moderation.
            </p>
          </div>
        ) : (
          reviews.map((r) => (
            <article key={r.id} className="border border-stone-200 p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Stars value={r.rating} />
                    <span className="text-sm font-medium text-ink">{r.user_name}</span>
                    {r.verified_purchase && (
                      <span className="inline-flex items-center gap-1 border border-stone-300 bg-stone-50 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-700">
                        <ShieldCheck size={11} /> Verified Buyer
                      </span>
                    )}
                    <span
                      className={cn(
                        "text-[11px] font-mono uppercase tracking-widest",
                        r.status === "pending"
                          ? "text-amber-700"
                          : r.status === "approved"
                            ? "text-emerald-700"
                            : r.status === "rejected"
                              ? "text-accent"
                              : "text-stone-400"
                      )}
                    >
                      {r.status}
                    </span>
                  </div>
                  <Link
                    to={r.product_slug ? `/products/${r.product_slug}` : "/admin/products"}
                    className="mt-1 inline-block text-xs text-stone-500 hover:underline"
                  >
                    {r.product_name}
                  </Link>
                  <p className="mt-2 max-w-3xl text-sm text-stone-700 whitespace-pre-line">{r.comment}</p>
                  {r.moderation_note && (
                    <p className="mt-1.5 text-xs font-mono text-stone-500">Note: {r.moderation_note}</p>
                  )}
                  <p className="mt-1.5 text-xs font-mono text-stone-400">{formatDate(r.created_at)}</p>
                </div>

                <div className="flex flex-wrap gap-2 shrink-0">
                  {r.status !== "approved" && (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() =>
                        setStatus.mutate({ id: r.id, status: "approved", moderationNote: notes[r.id] })
                      }
                      className="flex items-center gap-1.5 border border-stone-300 px-3 py-1.5 text-xs uppercase tracking-widest hover:border-ink disabled:opacity-50"
                    >
                      <Check size={12} strokeWidth={1.5} /> Approve
                    </button>
                  )}
                  {r.status !== "rejected" && (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() =>
                        setStatus.mutate({ id: r.id, status: "rejected", moderationNote: notes[r.id] })
                      }
                      className="flex items-center gap-1.5 border border-stone-300 px-3 py-1.5 text-xs uppercase tracking-widest hover:border-accent hover:text-accent disabled:opacity-50"
                    >
                      <Ban size={12} strokeWidth={1.5} /> Reject
                    </button>
                  )}
                  {r.status !== "hidden" && (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() =>
                        setStatus.mutate({ id: r.id, status: "hidden", moderationNote: notes[r.id] })
                      }
                      className="flex items-center gap-1.5 border border-stone-300 px-3 py-1.5 text-xs uppercase tracking-widest hover:border-ink disabled:opacity-50"
                    >
                      <EyeOff size={12} strokeWidth={1.5} /> Hide
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(r.id)}
                    aria-label="Delete review"
                    className="flex items-center border border-stone-300 px-3 py-1.5 text-xs uppercase tracking-widest hover:border-accent hover:text-accent disabled:opacity-50"
                  >
                    <Trash2 size={12} strokeWidth={1.5} />
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-stone-100">
                <Input
                  value={notes[r.id] ?? r.moderation_note ?? ""}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                  placeholder="Optional moderation note (e.g. reason for rejection)"
                  className="!py-1.5 text-xs max-w-md"
                />
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
