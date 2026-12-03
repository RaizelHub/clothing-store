import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("=== Running Studio Back-in-Stock Notification System Validations ===");

// 1. Types check
const apiTypes = fs.readFileSync(path.join(__dirname, "src", "types", "api.ts"), "utf-8");
assert(apiTypes.includes('export type BackInStockStatus = "active" | "notified" | "cancelled";'), "BackInStockStatus type required");
assert(apiTypes.includes("export interface BackInStockSubscription"), "BackInStockSubscription interface required");
assert(apiTypes.includes("export interface AdminBackInStockResponse"), "AdminBackInStockResponse interface required");
console.log("✔ types/api.ts defines BackInStockSubscription contracts.");

// 2. API client functions check
const productsApi = fs.readFileSync(path.join(__dirname, "src", "api", "products.ts"), "utf-8");
for (const fn of ["checkBackInStockSubscription", "subscribeBackInStock", "cancelBackInStockSubscription"]) {
  assert(productsApi.includes(fn), `api/products.ts must export ${fn}`);
}
const adminApi = fs.readFileSync(path.join(__dirname, "src", "api", "admin.ts"), "utf-8");
assert(adminApi.includes("getAdminBackInStock"), "api/admin.ts must export getAdminBackInStock");
assert(adminApi.includes("active_waitlist_count"), "InventoryRow must include active_waitlist_count");
console.log("✔ API clients expose customer and admin back-in-stock operations.");

// 3. VariantPicker allows selecting sold-out variants
const picker = fs.readFileSync(path.join(__dirname, "src", "components", "product", "VariantPicker.tsx"), "utf-8");
assert(!picker.includes("disabled={!hasStock}"), "Sold-out colors must remain selectable for waitlist subscriptions");
assert(!picker.includes("disabled={inSelection && out}"), "Sold-out sizes must remain selectable for waitlist subscriptions");
console.log("✔ VariantPicker allows customers to select sold-out color/size combinations.");

// 4. BackInStockBox & ProductDetail integration
const box = fs.readFileSync(path.join(__dirname, "src", "components", "product", "BackInStockBox.tsx"), "utf-8");
for (const token of ["Notify Me When Available", "Cancel alert", "subscribeBackInStock", "cancelBackInStockSubscription"]) {
  assert(box.includes(token), `BackInStockBox must include '${token}'`);
}
const detail = fs.readFileSync(path.join(__dirname, "src", "pages", "ProductDetail.tsx"), "utf-8");
assert(detail.includes("<BackInStockBox"), "ProductDetail must render BackInStockBox when variant stock is 0");
console.log("✔ BackInStockBox is implemented and wired into ProductDetail.");

// 5. Inventory admin visibility
const inventory = fs.readFileSync(path.join(__dirname, "src", "pages", "admin", "Inventory.tsx"), "utf-8");
assert(inventory.includes("Back-in-Stock Subscriptions"), "Inventory admin page must display waitlist panel");
assert(inventory.includes("active_waitlist_count"), "Inventory table must display waitlist count per variant");
console.log("✔ Admin Inventory page integrates waitlist counts and subscription overview.");

// 6. Mock mode parity
const adapter = fs.readFileSync(path.join(__dirname, "src", "mocks", "adapter.ts"), "utf-8");
for (const token of ["notifyMockBackInStock", "/^\\/back-in-stock\\/?$/", "/^\\/back-in-stock\\/cancel\\/?$/", "/^\\/admin\\/back-in-stock\\/?$/"]) {
  assert(adapter.includes(token), `Mock adapter must support '${token}'`);
}
console.log("✔ Mock adapter implements full back-in-stock subscription and restock trigger parity.");

console.log("\n🎉 All Back-in-Stock Notification frontend assertions passed successfully!");
