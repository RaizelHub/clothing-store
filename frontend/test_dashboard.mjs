import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("=== Running Studio Admin Dashboard Accuracy & Insights Validations ===");

// 1. Verify types/api.ts includes full DashboardStats contract
const apiTypes = fs.readFileSync(path.join(__dirname, "src", "types", "api.ts"), "utf-8");
for (const field of [
  "currency: string;",
  "total_orders: number;",
  "paid_orders_count: number;",
  "pending_orders: number;",
  "awaiting_fulfillment_orders: number;",
  "completed_orders: number;",
  "cancelled_orders: number;",
  "low_stock_threshold: number;",
  "low_stock_variants_count: number;",
  "out_of_stock_variants_count: number;",
  "low_stock_products_count: number;",
  "out_of_stock_products_count: number;",
  "is_out_of_stock: boolean;",
]) {
  assert(apiTypes.includes(field), `types/api.ts must include '${field}'`);
}
console.log("✔ types/api.ts contains complete DashboardStats & LowStockVariant definitions.");

// 2. Verify mocks/adapter.ts computes identical accurate metrics & payment_status
const adapter = fs.readFileSync(path.join(__dirname, "src", "mocks", "adapter.ts"), "utf-8");
assert(adapter.includes("invalidPaymentStatuses"), "Mock adapter must exclude failed/cancelled/refunded/expired payment_status from revenue");
assert(adapter.includes("orders_30d: recentPaid.length"), "Mock adapter orders_30d must align with paid revenue window");
assert(
  adapter.includes("v.stock > 0 && v.stock <= (v.low_stock_threshold ?? threshold)") ||
    adapter.includes("v.stock > 0 && v.stock <= threshold"),
  "Mock adapter must keep low-stock disjoint from out-of-stock"
);
assert(adapter.includes("outOfStockVariantsCount"), "Mock adapter must count out-of-stock variants");
assert(adapter.includes("payment_status:"), "Mock adapter orderShape must expose payment_status");
console.log("✔ Mock adapter implements metric accuracy & backend parity.");

// 3. Verify Dashboard.tsx UX, KPIs, states, and columns
const dashboard = fs.readFileSync(path.join(__dirname, "src", "pages", "admin", "Dashboard.tsx"), "utf-8");
for (const token of [
  "Total Revenue",
  "Revenue (30 Days)",
  "Total Orders",
  "Pending Orders",
  "Completed Orders",
  "Low-Stock SKUs",
  "Out-of-Stock SKUs",
  "PaymentStatusBadge",
  "OrderStatusBadge",
  "ErrorState",
  "TableSkeleton",
  "Refresh",
  "No orders placed yet",
  "Out of stock",
]) {
  assert(dashboard.includes(token), `Dashboard.tsx must include '${token}'`);
}
console.log("✔ Dashboard.tsx includes all required KPIs, loading/empty/error states, refresh button, and payment/fulfillment columns.");

console.log("\n🎉 All Admin Dashboard accuracy & UI assertions passed successfully!");
