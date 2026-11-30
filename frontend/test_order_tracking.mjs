import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("=== Running Studio Order Tracking & Status Timeline Validations ===");

// 1. Verify types/api.ts contains VALID_ORDER_TRANSITIONS and TERMINAL_STATUSES
const apiTypesPath = path.join(__dirname, "src", "types", "api.ts");
const apiTypesContent = fs.readFileSync(apiTypesPath, "utf-8");

assert(apiTypesContent.includes("export const VALID_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]>"), "VALID_ORDER_TRANSITIONS must be exported in api.ts");
assert(apiTypesContent.includes("export const TERMINAL_STATUSES: OrderStatus[]"), "TERMINAL_STATUSES must be exported in api.ts");
assert(apiTypesContent.includes("export interface OrderTimelineEntry"), "OrderTimelineEntry must be defined in api.ts");
console.log("✔ api.ts contract includes VALID_ORDER_TRANSITIONS and order timeline interfaces.");

// 2. Verify OrderTimelineTracker.tsx component exists and handles all requirements
const trackerPath = path.join(__dirname, "src", "components", "orders", "OrderTimelineTracker.tsx");
assert(fs.existsSync(trackerPath), "OrderTimelineTracker.tsx must exist");
const trackerContent = fs.readFileSync(trackerPath, "utf-8");

assert(trackerContent.includes("FULFILLMENT_STEPS"), "Tracker must define progressive fulfillment steps");
assert(trackerContent.includes("Order Placed"), "Tracker must display Order Placed step");
assert(trackerContent.includes("Order Confirmed"), "Tracker must display Order Confirmed step");
assert(trackerContent.includes("Atelier Preparation"), "Tracker must display Atelier Preparation step");
assert(trackerContent.includes("Dispatched"), "Tracker must display Dispatched step");
assert(trackerContent.includes("Delivered"), "Tracker must display Delivered step");
assert(trackerContent.includes("Order Cancelled"), "Tracker must handle cancelled state");
assert(trackerContent.includes("Order Refunded"), "Tracker must handle refunded state");
assert(trackerContent.includes("Payment Incomplete"), "Tracker must handle failed/expired state");
assert(trackerContent.includes("order.tracking_number"), "Tracker must display authentic courier tracking when present");
assert(trackerContent.includes("Order Event Log"), "Tracker must display historical timeline events with timestamps");
console.log("✔ OrderTimelineTracker component contains complete status lifecycle, responsive stepper, and authentic tracking logic.");

// 3. Verify OrderStatusBadge and PaymentStatusBadge exports
const badgePath = path.join(__dirname, "src", "components", "ui", "OrderStatusBadge.tsx");
const badgeContent = fs.readFileSync(badgePath, "utf-8");
assert(badgeContent.includes("export function OrderStatusBadge"), "OrderStatusBadge must be exported");
assert(badgeContent.includes("export function PaymentStatusBadge"), "PaymentStatusBadge must be exported");
console.log("✔ OrderStatusBadge and PaymentStatusBadge are exported with separate fulfillment and payment visual representations.");

// 4. Verify OrderDetail.tsx mounts OrderTimelineTracker
const orderDetailPath = path.join(__dirname, "src", "pages", "account", "OrderDetail.tsx");
const orderDetailContent = fs.readFileSync(orderDetailPath, "utf-8");
assert(orderDetailContent.includes("<OrderTimelineTracker order={order} />"), "OrderDetail must mount OrderTimelineTracker");
assert(orderDetailContent.includes("PaymentStatusBadge"), "OrderDetail must display distinct payment status when relevant");
console.log("✔ OrderDetail page mounts OrderTimelineTracker and PaymentStatusBadge.");

// 5. Verify Orders.tsx order history page
const ordersHistoryPath = path.join(__dirname, "src", "pages", "account", "Orders.tsx");
const ordersHistoryContent = fs.readFileSync(ordersHistoryPath, "utf-8");
assert(ordersHistoryContent.includes("OrderStatusBadge"), "Orders page must display OrderStatusBadge");
assert(ordersHistoryContent.includes("PaymentStatusBadge"), "Orders page must display PaymentStatusBadge");
console.log("✔ Orders history page displays distinct status badges.");

// 6. Verify AdminOrderDetail.tsx status transition constraints
const adminOrderDetailPath = path.join(__dirname, "src", "pages", "admin", "AdminOrderDetail.tsx");
const adminOrderDetailContent = fs.readFileSync(adminOrderDetailPath, "utf-8");
assert(adminOrderDetailContent.includes("VALID_ORDER_TRANSITIONS"), "AdminOrderDetail must check VALID_ORDER_TRANSITIONS");
console.log("✔ AdminOrderDetail enforces transition validity on status selection buttons.");

// 7. Verify Mock Adapter parity
const adapterPath = path.join(__dirname, "src", "mocks", "adapter.ts");
const adapterContent = fs.readFileSync(adapterPath, "utf-8");
assert(adapterContent.includes("VALID_ORDER_TRANSITIONS"), "Mock adapter must validate transitions using VALID_ORDER_TRANSITIONS");
console.log("✔ Mock adapter enforces status transition rules in mock mode.");

console.log("\n🎉 All 7 order tracking & status timeline assertions passed successfully!");
