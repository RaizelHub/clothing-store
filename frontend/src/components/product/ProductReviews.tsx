import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, ShieldCheck, Trash2 } from "lucide-react";
import {
  deleteMyReview,
  getProductReviews,
  submitReview,
  updateMyReview,
} from "@/api/products";
import { Button } from "@/components/ui/Button";
import { Notice, Stars } from "@/components/ui/misc";
import { useSession } from "@/hooks/auth";
import { getApiErrorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { reviewSchema, type ReviewInput } from "@/lib/validation";
import type { ProductDetail, RatingDistribution, Review } from "@/types/api";
import { cn } from "@/lib/utils";

const EMPTY_DIST: RatingDistribution = { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 };

const STATUS_LABELS: Record<Review["status"], { label: string; tone: string }> = {
  pending: { label: "Pending moderation", tone: "border-amber-300 bg-amber-50 text-amber-800" },
  approved: { label: "Published", tone: "border-emerald-300 bg-emerald-50 text-emerald-800" },
  hidden: { label: "Hidden", tone: "border-stone-300 bg-stone-100 text-stone-600" },
  rejected: { label: "Rejected", tone: "border-accent/40 bg-accent-subtle text-accent" },
};

export function ProductReviews({ product }: { product: ProductDetail }) {
  const { data: me } = useSession();
  const location = useLocation();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const reviewsQuery = useQuery({
    queryKey: ["products", product.slug, "reviews", page],
    queryFn: () => getProductReviews(product.slug, page, 5),
    placeholderData: (prev) => prev,
  });

  const summary = reviewsQuery.data;
  const averageRating = summary ? summary.average_rating : product.average_rating;
  const reviewCount = summary ? summary.review_count : product.review_count;
  const distribution = summary?.rating_distribution ?? product.rating_distribution ?? EMPTY_DIST;
  const visibleReviews = summary ? summary.results : product.reviews.slice(0, 5);
  const numPages = summary?.num_pages ?? 1;
  const myReview = summary?.my_review !== undefined ? summary.my_review : product.my_review ?? null;

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ReviewInput>({
    resolver: zodResolver(reviewSchema),
    defaultValues: { rating: 5, comment: "" },
  });

  const rating = watch("rating");
  const commentValue = watch("comment") ?? "";

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["products", product.slug] });
    queryClient.invalidateQueries({ queryKey: ["products", product.slug, "reviews"] });
  };

  const createMutation = useMutation({
    mutationFn: (values: ReviewInput) => submitReview(product.slug, values),
    onSuccess: () => {
      setFeedback({ ok: true, text: "Thank you — your review has been submitted for moderation." });
      reset({ rating: 5, comment: "" });
      setPage(1);
      invalidateAll();
    },
    onError: (e) => setFeedback({ ok: false, text: getApiErrorMessage(e) }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: number; values: ReviewInput }) => updateMyReview(id, values),
    onSuccess: () => {
      setFeedback({ ok: true, text: "Your review was updated and queued for moderation." });
      setEditing(false);
      invalidateAll();
    },
    onError: (e) => setFeedback({ ok: false, text: getApiErrorMessage(e) }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteMyReview(id),
    onSuccess: () => {
      setFeedback({ ok: true, text: "Your review has been removed." });
      setEditing(false);
      reset({ rating: 5, comment: "" });
      invalidateAll();
    },
    onError: (e) => setFeedback({ ok: false, text: getApiErrorMessage(e) }),
  });

  const startEditing = (rev: Review) => {
    setFeedback(null);
    setEditing(true);
    reset({ rating: rev.rating, comment: rev.comment });
  };

  const onSubmit = (values: ReviewInput) => {
    setFeedback(null);
    if (editing && myReview) {
      updateMutation.mutate({ id: myReview.id, values });
    } else {
      createMutation.mutate(values);
    }
  };

  return (
    <div id="reviews-section" className="mt-12 border-t border-stone-200 pt-8 space-y-8">
      {/* Header & Rating Summary */}
      <div className="space-y-4">
        <h2 className="text-xs uppercase tracking-widest font-medium text-ink">Client Reviews</h2>

        {reviewCount > 0 && averageRating !== null ? (
          <div className="grid gap-6 border border-stone-200/80 bg-stone-50/40 p-5 sm:grid-cols-[auto_1fr]">
            <div className="flex flex-col justify-center sm:border-r sm:border-stone-200 sm:pr-6">
              <div className="flex items-baseline gap-2">
                <span className="font-display text-4xl text-ink">{averageRating.toFixed(1)}</span>
                <span className="font-mono text-xs text-stone-400">/ 5.0</span>
              </div>
              <div className="mt-1.5">
                <Stars value={averageRating} size={13} />
              </div>
              <p className="mt-1.5 text-[11px] font-mono text-stone-500">
                Based on {reviewCount} approved {reviewCount === 1 ? "review" : "reviews"}
              </p>
            </div>

            <div className="space-y-1.5 justify-center flex flex-col">
              {(["5", "4", "3", "2", "1"] as const).map((star) => {
                const count = distribution[star] ?? 0;
                const pct = reviewCount > 0 ? Math.round((count / reviewCount) * 100) : 0;
                return (
                  <div key={star} className="flex items-center gap-2.5 text-[11px] font-mono text-stone-600">
                    <span className="w-7 shrink-0">{star}★</span>
                    <div className="h-1.5 flex-1 bg-stone-200 overflow-hidden">
                      <div className="h-full bg-ink transition-all duration-300" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-8 text-right text-stone-400">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="border border-dashed border-stone-200 p-6 text-center">
            <p className="text-xs font-medium text-stone-600">No published reviews yet</p>
            <p className="mt-1 text-[11px] text-stone-400">
              Be the first to share your impressions on drape, cut, and material.
            </p>
          </div>
        )}
      </div>

      {/* Approved Public Reviews List */}
      {visibleReviews.length > 0 && (
        <div className="space-y-4">
          <ul className="divide-y divide-stone-100">
            {visibleReviews.map((r) => (
              <li key={r.id} className="py-5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-ink">{r.user_name}</span>
                    {r.verified_purchase && (
                      <span className="inline-flex items-center gap-1 border border-stone-300 bg-stone-50 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-700">
                        <ShieldCheck size={11} strokeWidth={1.75} /> Verified Buyer
                      </span>
                    )}
                  </div>
                  <span className="text-[10.5px] font-mono text-stone-400">{formatDate(r.created_at)}</span>
                </div>
                <div className="mt-1.5">
                  <Stars value={r.rating} size={11} />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-stone-600 whitespace-pre-line">{r.comment}</p>
              </li>
            ))}
          </ul>

          {numPages > 1 && (
            <div className="flex items-center justify-between border-t border-stone-200 pt-4 text-xs font-mono">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="border border-stone-300 px-3 py-1.5 uppercase tracking-widest text-[11px] hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Previous
              </button>
              <span className="text-stone-500">
                Page {page} of {numPages}
              </span>
              <button
                type="button"
                disabled={page >= numPages}
                onClick={() => setPage((p) => Math.min(numPages, p + 1))}
                className="border border-stone-300 px-3 py-1.5 uppercase tracking-widest text-[11px] hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {/* Authenticated Customer's Own Review Status & Actions */}
      {me && myReview && !editing && (
        <div className="border border-stone-300 bg-stone-50/60 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] uppercase tracking-widest font-mono font-medium text-ink">
                Your Review
              </span>
              <span
                className={cn(
                  "border px-2 py-0.5 text-[10px] uppercase tracking-wider font-mono",
                  STATUS_LABELS[myReview.status]?.tone ?? "border-stone-300 text-stone-600"
                )}
              >
                {STATUS_LABELS[myReview.status]?.label ?? myReview.status}
              </span>
              {myReview.verified_purchase && (
                <span className="inline-flex items-center gap-1 border border-stone-300 bg-paper px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-700">
                  <ShieldCheck size={11} /> Verified Buyer
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => startEditing(myReview)}
                className="inline-flex items-center gap-1 text-[10.5px] uppercase tracking-widest font-mono text-ink hover:underline"
              >
                <Pencil size={11} /> Edit
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(myReview.id)}
                className="inline-flex items-center gap-1 text-[10.5px] uppercase tracking-widest font-mono text-stone-500 hover:text-accent disabled:opacity-50"
              >
                <Trash2 size={11} /> Delete
              </button>
            </div>
          </div>

          <Stars value={myReview.rating} size={12} />
          <p className="text-xs leading-relaxed text-stone-700 whitespace-pre-line">{myReview.comment}</p>
          {myReview.moderation_note && (
            <p className="text-[11px] font-mono text-stone-500">Moderation note: {myReview.moderation_note}</p>
          )}
          {feedback && <Notice tone={feedback.ok ? "success" : "error"}>{feedback.text}</Notice>}
        </div>
      )}

      {/* Write / Edit Review Form */}
      {!me ? (
        <div className="border border-stone-200 bg-paper p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-xs uppercase tracking-widest font-medium text-ink">Write a Review</h3>
            <p className="mt-1 text-xs text-stone-500">
              Sign in to submit a review. Verified Buyer badges are attached automatically for confirmed purchases.
            </p>
          </div>
          <Link
            to={`/login?redirect=${encodeURIComponent(location.pathname)}`}
            className="border border-ink bg-ink px-4 py-2 text-[11px] uppercase tracking-widest text-paper hover:bg-stone-800 transition-colors"
          >
            Sign in to Review
          </Link>
        </div>
      ) : (
        (!myReview || editing) && (
          <form className="border border-stone-200 bg-paper p-5" onSubmit={handleSubmit(onSubmit)}>
            <div className="flex items-center justify-between">
              <h3 className="text-xs uppercase tracking-widest font-medium text-ink">
                {editing ? "Edit Your Review" : "Write a Review"}
              </h3>
              {editing && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setFeedback(null);
                  }}
                  className="text-[11px] uppercase tracking-widest text-stone-400 hover:text-ink"
                >
                  Cancel
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] text-stone-400">Reviewing as {me.email}</p>

            <div className="mt-3 flex items-center gap-1" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={Number(rating) === i}
                  aria-label={`${i} star${i === 1 ? "" : "s"}`}
                  onClick={() => setValue("rating", i, { shouldValidate: true })}
                  className={cn(
                    "text-xl transition-colors duration-200",
                    i <= (Number(rating) || 0) ? "text-ink" : "text-stone-300 hover:text-stone-400"
                  )}
                >
                  ★
                </button>
              ))}
              {errors.rating && <span className="ml-3 text-xs text-accent">{errors.rating.message}</span>}
            </div>

            <div className="mt-3">
              <textarea
                rows={3}
                maxLength={1000}
                placeholder="What are your impressions of the drape, material, and sizing?"
                {...register("comment")}
                className="w-full border border-stone-300 bg-transparent p-3 text-xs placeholder:text-stone-400 focus:border-ink focus:outline-none"
              />
              <div className="mt-1 flex items-center justify-between text-[10.5px] font-mono text-stone-400">
                <span className="text-accent">{errors.comment?.message ?? ""}</span>
                <span>{commentValue.length} / 1000</span>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <Button
                type="submit"
                size="sm"
                loading={isSubmitting || createMutation.isPending || updateMutation.isPending}
              >
                {editing ? "Save Changes" : "Submit Review"}
              </Button>
              {feedback && <Notice tone={feedback.ok ? "success" : "error"}>{feedback.text}</Notice>}
            </div>
          </form>
        )
      )}
    </div>
  );
}
