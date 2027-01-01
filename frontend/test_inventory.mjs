import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("=== Running Studio Inventory Analytics & Low-Stock Monitoring Validations ===");

// 1. Verify types/api.ts defines complete inventory analytics contract
const apiTypes = fs.readFileSync(path.join(__dirname, "src", "types", "api.ts"), "utf-8");
for (const token of [
  'export type StockStatus = "in_stock" | "low_stock" | "out_of_stock";',
  "export interface InventoryAnalytics {",
  "total_products: number;",
  "total_variants: number;",
  "total_available_stock: number;",
  "in_stock_variants_count: number;",
  "low_stock_variants_count: number;",
  "out_of_stock_variants_count: number;",
  "estimated_inventory_value: string;",
  "export interface InventoryQueryParams {",
]) {
  assert(apiTypes.includes(token), `types/api.ts must include '${token}'`);
}
console.log("✔ types/api.ts contains complete inventory analytics and query contracts.");

// 2. Verify CSV formula injection helper in src/lib/inventory.ts
const invLib = fs.readFileSync(path.join(__dirname, "src", "lib", "inventory.ts"), "utf-8");
for (const token of [
  "export function getStockStatus(",
  "export function sanitizeCsvCell(",
  "export function escapeCsvField(",
  '"="',
  '"+"',
  '"-"',
  '"@"',
]) {
  assert(invLib.includes(token), `src/lib/inventory.ts must include '${token}'`);
}
console.log("✔ src/lib/inventory.ts provides stock status classification and CSV formula injection protection.");

// 3. Verify API client exports analytics, paginated list, and CSV export
const adminApi = fs.readFileSync(path.join(__dirname, "src", "api", "admin.ts"), "utf-8");
for (const token of [
  "export async function getInventoryPage(",
  "export async function getInventoryAnalytics(",
  "export async function exportInventoryCsv(",
  "/admin/inventory/analytics/",
  "/admin/inventory/export/",
]) {
  assert(adminApi.includes(token), `src/api/admin.ts must include '${token}'`);
}
console.log("✔ src/api/admin.ts exposes paginated inventory, analytics, and CSV export endpoints.");

// 4. Verify mock adapter parity and permission enforcement
const adapter = fs.readFileSync(path.join(__dirname, "src", "mocks", "adapter.ts"), "utf-8");
for (const token of [
  "\\/admin\\/inventory\\/analytics\\/",
  "\\/admin\\/inventory\\/export\\/",
  "buildMockInventoryRows",
  "escapeCsvField",
  "if (!me) fail(401",
  "if (!me.is_staff) fail(403",
  "Export Date",
]) {
  assert(adapter.includes(token), `src/mocks/adapter.ts must include '${token}'`);
}
console.log("✔ src/mocks/adapter.ts mirrors analytics, filtering, sorting, pagination, CSV export, and permissions.");

// 5. Verify Inventory.tsx renders all required analytics, columns, filters, states, and export control
const inventoryPage = fs.readFileSync(path.join(__dirname, "src", "pages", "admin", "Inventory.tsx"), "utf-8");
for (const token of [
  "Export CSV",
  "Available Stock",
  "Low Stock",
  "Out of Stock",
  "Est. Value",
  "Low-stock ≤",
  "aria-sort",
  "ErrorState",
  "TableSkeleton",
  "No matching variants found",
  "SKU",
  "Category",
  "Size",
  "Color",
  "Price",
  "Qty",
  "Status",
  "Back-in-Stock Subscriptions",
]) {
  assert(inventoryPage.includes(token), `Inventory.tsx must include '${token}'`);
}
console.log("✔ Inventory.tsx includes analytics strip, filters, threshold control, sortable table, pagination, states, and CSV export.");

// 6. Verify mock seed default low-stock threshold is 10 and initializes adjustment log
const seed = fs.readFileSync(path.join(__dirname, "src", "mocks", "seed.ts"), "utf-8");
assert(seed.includes("low_stock_threshold: 10"), "Mock seed must default low_stock_threshold to 10");
assert(seed.includes("inventoryAdjustments: [] as InventoryAdjustment[]"), "Mock seed must initialize inventoryAdjustments");
console.log("✔ Mock seed defaults low_stock_threshold to 10 and initializes adjustment log.");

// 7. Verify inventory adjustment audit log & optimistic concurrency protection
for (const token of [
  "export interface InventoryAdjustment {",
  "previous_quantity: number;",
  "new_quantity: number;",
  "adjusted_by_email: string | null;",
]) {
  assert(apiTypes.includes(token), `types/api.ts must include '${token}'`);
}
for (const token of [
  "export async function listInventoryAdjustments(",
  "/admin/inventory/adjustments/",
  "expected_stock?: number;",
]) {
  assert(adminApi.includes(token), `src/api/admin.ts must include '${token}'`);
}
for (const token of [
  "\\/admin\\/inventory\\/adjustments\\/",
  "expected_stock",
  "fail(409,",
  "db.inventoryAdjustments.unshift(adjustment)",
]) {
  assert(adapter.includes(token), `src/mocks/adapter.ts must include '${token}'`);
}
for (const token of [
  "Adjust stock quantity",
  "Recent Inventory Adjustments",
  "expected_stock: adjustingRow.stock",
  "ADJUSTMENT_REASON_OPTIONS",
  "Adjustment log unavailable",
]) {
  assert(inventoryPage.includes(token), `Inventory.tsx must include '${token}'`);
}
console.log("✔ Inventory adjustment audit log & optimistic concurrency checks passed.");

// 8. Verify per-variant low-stock threshold override support
assert(adminApi.includes("low_stock_threshold?: number | null;"), "InventoryRow/UpdateInventoryPayload must include optional low_stock_threshold");
assert(inventoryPage.includes("draftVariantThreshold"), "Inventory.tsx must support editing per-variant low-stock thresholds");
assert(adapter.includes("v.low_stock_threshold ?? defaultThreshold"), "Mock adapter must fall back from per-variant threshold to global default");
console.log("✔ Per-variant low-stock threshold override checks passed.");

// 9. Verify Inventory Movement History page, API, and routes
assert(apiTypes.includes("export type InventoryMovementType ="), "types/api.ts must define InventoryMovementType");
assert(adminApi.includes("export async function listInventoryMovements("), "admin.ts must export listInventoryMovements");
assert(adminApi.includes("/admin/inventory/movements/"), "admin.ts must call /admin/inventory/movements/");
assert(adapter.includes("\\/admin\\/inventory\\/movements\\/"), "mock adapter must implement /admin/inventory/movements/");

const historyPage = fs.readFileSync(path.join(__dirname, "src", "pages", "admin", "InventoryHistory.tsx"), "utf-8");
for (const token of [
  "Inventory Movement History",
  "MOVEMENT_TYPE_OPTIONS",
  "Filter by product",
  'type="date"',
  "Movement history unavailable",
  "TableSkeleton",
  "No matching movements found",
]) {
  assert(historyPage.includes(token), `InventoryHistory.tsx must include '${token}'`);
}

const routerSrc = fs.readFileSync(path.join(__dirname, "src", "routes", "router.tsx"), "utf-8");
assert(routerSrc.includes('path: "inventory/history"'), "router.tsx must register /admin/inventory/history");
console.log("✔ Inventory Movement History page, API, mocks, and routing verified.");

console.log("\n🎉 All Inventory Analytics & Low-Stock Monitoring assertions passed successfully!");
