import type { InventoryAdjustmentReason, InventoryMovementType, StockStatus } from "@/types/api";

export const MOVEMENT_TYPE_LABELS: Record<InventoryMovementType, string> = {
  purchase: "Purchase",
  cancellation: "Cancellation",
  restock: "Restock",
  adjustment: "Adjustment",
};

export const MOVEMENT_TYPE_OPTIONS: { value: InventoryMovementType; label: string }[] = [
  { value: "purchase", label: "Purchase" },
  { value: "cancellation", label: "Cancellation" },
  { value: "restock", label: "Restock" },
  { value: "adjustment", label: "Adjustment" },
];

export const ADJUSTMENT_REASON_LABELS: Record<InventoryAdjustmentReason, string> = {
  restock: "Restock",
  correction: "Inventory count correction",
  damage: "Damaged / defective",
  return: "Customer return",
  shrinkage: "Shrinkage / loss",
  order_purchase: "Order purchase",
  order_cancellation: "Order cancellation",
  other: "Other",
};

export const ADJUSTMENT_REASON_OPTIONS: { value: InventoryAdjustmentReason; label: string }[] = [
  { value: "restock", label: "Restock" },
  { value: "correction", label: "Inventory count correction" },
  { value: "damage", label: "Damaged / defective" },
  { value: "return", label: "Customer return" },
  { value: "shrinkage", label: "Shrinkage / loss" },
  { value: "other", label: "Other" },
];

export const STOCK_STATUS_LABELS: Record<StockStatus, string> = {
  in_stock: "In stock",
  low_stock: "Low stock",
  out_of_stock: "Out of stock",
};

export function getStockStatus(stock: number, threshold: number): StockStatus {
  if (stock <= 0) return "out_of_stock";
  if (stock <= threshold) return "low_stock";
  return "in_stock";
}

const CSV_FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);

/**
 * Neutralize spreadsheet formula injection payloads in CSV cells.
 * Values starting with =, +, -, @, tab, or CR (even after leading spaces)
 * are prefixed with a single quote so spreadsheet software treats them as text.
 */
export function sanitizeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const stripped = text.replace(/^ +/, "");
  if (
    (stripped.length > 0 && CSV_FORMULA_PREFIXES.has(stripped[0])) ||
    (text.length > 0 && CSV_FORMULA_PREFIXES.has(text[0]))
  ) {
    return `'${text}`;
  }
  return text;
}

export function escapeCsvField(value: unknown): string {
  const safe = sanitizeCsvCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
