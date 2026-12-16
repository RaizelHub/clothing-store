import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("=== Running Studio Product Comparison Feature Tests ===");

// --- Part 1: Storefront Architecture & UI Contracts ---
const routerSrc = fs.readFileSync(path.join(__dirname, "src", "routes", "router.tsx"), "utf-8");
assert(routerSrc.includes('path: "/compare"'), "router.tsx must register /compare route");

const navbarSrc = fs.readFileSync(path.join(__dirname, "src", "components", "layout", "Navbar.tsx"), "utf-8");
assert(navbarSrc.includes('to="/compare"') && navbarSrc.includes("compareCount"), "Navbar must show /compare link with live item count badge");

const mobileNavSrc = fs.readFileSync(path.join(__dirname, "src", "components", "layout", "MobileNav.tsx"), "utf-8");
assert(mobileNavSrc.includes('to="/compare"') && mobileNavSrc.includes("compareCount"), "MobileNav must provide /compare access and count on mobile viewports");

const layoutSrc = fs.readFileSync(path.join(__dirname, "src", "components", "layout", "RootLayout.tsx"), "utf-8");
assert(layoutSrc.includes("<CompareBar />"), "RootLayout must mount floating CompareBar tray");

const cardSrc = fs.readFileSync(path.join(__dirname, "src", "components", "product", "ProductCard.tsx"), "utf-8");
assert(cardSrc.includes("toggleCompare") && cardSrc.includes("limit_reached"), "ProductCard must include compare toggle and limit feedback");

const detailSrc = fs.readFileSync(path.join(__dirname, "src", "pages", "ProductDetail.tsx"), "utf-8");
assert(detailSrc.includes("<CompareButton product={product} />"), "ProductDetail must include CompareButton");

const comparePageSrc = fs.readFileSync(path.join(__dirname, "src", "pages", "Compare.tsx"), "utf-8");
for (const token of [
  "Differences Only",
  "Lowest price",
  "No reviews yet",
  "Sold Out",
  "Add to Bag",
  "No garments selected for comparison",
  "useAddToCart",
  "overflow-x-auto",
  "sticky left-0",
]) {
  assert(comparePageSrc.includes(token), `Compare.tsx must include '${token}'`);
}
console.log("✔ UI wiring, responsive sticky-table layout, empty/error states, and cart integration verified.");

// --- Part 2: Live Runtime Execution via Vite Module Loader ---
const memStorage = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  },
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.localStorage = globalThis.window.localStorage;

const vite = await createServer({
  root: __dirname,
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "silent",
});

try {
  const { useCompareStore, MAX_COMPARE_ITEMS, COMPARE_STORAGE_KEY } = await vite.ssrLoadModule(
    "/src/store/useCompareStore.ts",
  );
  const { seedDB } = await vite.ssrLoadModule("/src/mocks/seed.ts");
  const { mockAdapter } = await vite.ssrLoadModule("/src/mocks/adapter.ts");

  const db = seedDB();
  assert(db.products.length >= 5, "Seed catalog must contain >= 5 products to test max compare limit");

  const pListRes = await mockAdapter({
    method: "get",
    url: "/products/",
    headers: {},
  });
  const summaries = pListRes.data.results;
  assert(summaries.length >= 5, "Mock GET /products/ must return seeded product summaries");

  // Clean slate check (empty list)
  useCompareStore.getState().clearItems();
  assert.strictEqual(useCompareStore.getState().items.length, 0, "Compare list starts empty after clearItems");

  // Add 4 distinct products
  for (let i = 0; i < MAX_COMPARE_ITEMS; i++) {
    const r = useCompareStore.getState().addItem(summaries[i]);
    assert.strictEqual(r.ok, true, `Adding product #${i + 1} should succeed`);
    assert.strictEqual(r.status, "added");
  }
  assert.strictEqual(useCompareStore.getState().items.length, 4);

  // Duplicate prevention
  const dupRes = useCompareStore.getState().addItem(summaries[0]);
  assert.strictEqual(dupRes.ok, false, "Duplicate product must be rejected");
  assert.strictEqual(dupRes.status, "duplicate");
  assert.strictEqual(useCompareStore.getState().items.length, 4);

  // Maximum limit enforcement + feedback
  const limitRes = useCompareStore.getState().addItem(summaries[4]);
  assert.strictEqual(limitRes.ok, false, "5th product must hit comparison limit");
  assert.strictEqual(limitRes.status, "limit_reached");
  assert(limitRes.message.includes("4"), "Limit feedback must explain max 4 limit");
  assert.strictEqual(useCompareStore.getState().items.length, 4);

  // Guest persistence check via localStorage reload simulation
  const persistedRaw = globalThis.localStorage.getItem(COMPARE_STORAGE_KEY);
  assert(persistedRaw && JSON.parse(persistedRaw).length === 4, "Guest comparison list must persist in localStorage");
  useCompareStore.setState({ items: [] });
  useCompareStore.getState().syncFromStorage();
  assert.strictEqual(useCompareStore.getState().items.length, 4, "syncFromStorage restores persisted guest items");

  // Remove one item & verify toggle adds 5th item cleanly
  useCompareStore.getState().removeItem(summaries[1].id);
  assert.strictEqual(useCompareStore.getState().items.length, 3);
  const fifthAdd = useCompareStore.getState().toggleItem(summaries[4]);
  assert.strictEqual(fifthAdd.ok, true);
  assert.strictEqual(fifthAdd.status, "added");

  // Live product detail accuracy + price & rating diff check in mock mode
  const detailA = (await mockAdapter({ method: "get", url: `/products/${summaries[0].slug}/`, headers: {} })).data;
  const detailB = (await mockAdapter({ method: "get", url: `/products/${summaries[1].slug}/`, headers: {} })).data;
  assert(Array.isArray(detailA.variants) && detailA.variants.length > 0, "ProductDetail exposes real variants");
  assert("average_rating" in detailA && "review_count" in detailA, "ProductDetail exposes actual rating metrics");
  assert(typeof detailA.description === "string" && typeof detailA.care === "string", "ProductDetail exposes description and care");
  const distinctPrices = new Set(summaries.slice(0, 4).map((p) => p.price_effective));
  assert(distinctPrices.size >= 2, "Compared seed products include distinct prices for price diff highlighting");

  // Cart integration via existing /cart/items/ endpoint (blocks sold-out, adds in-stock)
  const inStockVar = detailA.variants.find((v) => v.stock > 0) ?? detailB.variants.find((v) => v.stock > 0);
  assert(inStockVar, "Expected at least one in-stock variant on compared products");
  const cartAdd = await mockAdapter({
    method: "post",
    url: "/cart/items/",
    data: { variant_id: inStockVar.id, quantity: 1 },
    headers: { "X-Guest-Session-ID": "compare-test-guest" },
  });
  assert.strictEqual(cartAdd.status, 201);
  for (const quantity of [1.5, true]) {
    await assert.rejects(
      mockAdapter({
        method: "post",
        url: "/cart/items/",
        data: { variant_id: inStockVar.id, quantity },
        headers: { "X-Guest-Session-ID": "compare-test-guest" },
      }),
      (error) => error.response?.status === 400 && Boolean(error.response.data.quantity),
    );
  }
  assert.strictEqual(cartAdd.data.item_count, 1);

  let oosRejected = false;
  const zeroStockVar = db.products.flatMap((p) => p.variants).find((v) => v.stock === 0);
  if (zeroStockVar) {
    try {
      await mockAdapter({
        method: "post",
        url: "/cart/items/",
        data: { variant_id: zeroStockVar.id, quantity: 1 },
        headers: { "X-Guest-Session-ID": "compare-test-guest" },
      });
    } catch {
      oosRejected = true;
    }
    assert(oosRejected, "Adding an out-of-stock variant to cart must be rejected");
  }

  // Clear comparison list
  useCompareStore.getState().clearItems();
  assert.strictEqual(useCompareStore.getState().items.length, 0);

  console.log("✔ Runtime tests passed: add/remove, duplicate guard, 4-item limit, persistence, mock data parity, and cart integration.");
} finally {
  await vite.close();
}

console.log("\n🎉 All Product Comparison assertions & runtime checks passed successfully!");
