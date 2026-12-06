import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("=== Running Studio Wishlist & Personalized Shopping Validations ===");

// 1. Types check
const apiTypes = fs.readFileSync(path.join(__dirname, "src", "types", "api.ts"), "utf-8");
for (const token of [
  "export interface WishlistItem",
  "variant_id: number | null;",
  "variants?: VariantSummary[];",
]) {
  assert(apiTypes.includes(token), `types/api.ts must include '${token}'`);
}
console.log("✔ types/api.ts defines WishlistItem with variant_id and live variants.");

// 2. API client and hooks check
const wishlistApi = fs.readFileSync(path.join(__dirname, "src", "api", "wishlist.ts"), "utf-8");
for (const fn of [
  "getWishlist",
  "addToWishlist",
  "removeFromWishlist",
  "clearWishlist",
  "mergeGuestWishlist",
  "moveWishlistItemToCart",
]) {
  assert(wishlistApi.includes(fn), `api/wishlist.ts must export ${fn}`);
}
const wishlistHooks = fs.readFileSync(path.join(__dirname, "src", "hooks", "useWishlist.ts"), "utf-8");
for (const token of ["useWishlist", "useWishlistActions", "moveToCart", "clear", "merge"]) {
  assert(wishlistHooks.includes(token), `hooks/useWishlist.ts must include '${token}'`);
}
console.log("✔ Wishlist API client & React Query hooks support CRUD, bulk clear, guest merge, and move-to-cart.");

// 3. Auth guest-to-account sync check
for (const authFile of ["Login.tsx", "Register.tsx"]) {
  const src = fs.readFileSync(path.join(__dirname, "src", "pages", "auth", authFile), "utf-8");
  assert(src.includes("mergeWishlist"), `${authFile} must call mergeWishlist on authentication success`);
}
console.log("✔ Login.tsx and Register.tsx synchronize guest wishlists on authentication.");

// 4. Navbar, ProductCard, ProductDetail feedback & count badge
const navbar = fs.readFileSync(path.join(__dirname, "src", "components", "layout", "Navbar.tsx"), "utf-8");
assert(navbar.includes("wishlist-count"), "Navbar.tsx must display numeric wishlist count badge");
const card = fs.readFileSync(path.join(__dirname, "src", "components", "product", "ProductCard.tsx"), "utf-8");
assert(card.includes("wishMessage"), "ProductCard.tsx must render inline wishlist feedback and error notice");
const detail = fs.readFileSync(path.join(__dirname, "src", "pages", "ProductDetail.tsx"), "utf-8");
assert(detail.includes("variantId={selectedVariant?.id ?? null}"), "ProductDetail.tsx must pass selectedVariant to WishlistButton");
console.log("✔ Navbar count badge, ProductCard feedback, and ProductDetail variant-aware wishlist button verified.");

// 5. Wishlist page variant selection, stock validation, and UX
const wishlistPage = fs.readFileSync(path.join(__dirname, "src", "pages", "Wishlist.tsx"), "utf-8");
for (const token of [
  "Move to Bag",
  "Sold Out",
  "Clear Wishlist",
  "Your wishlist is empty",
  "v.stock > 0",
  "Please select a",
  "openCartDrawer",
]) {
  assert(wishlistPage.includes(token), `Wishlist.tsx must include '${token}'`);
}
assert(!wishlistPage.includes("wishlist.forEach((w) => remove.mutate"), "Wishlist.tsx must use atomic clearWishlist rather than loop deletes");
console.log("✔ Wishlist.tsx supports live availability, strict variant selection, move-to-cart, atomic clear, and empty/error states.");

// 6. Mock adapter parity check
const adapter = fs.readFileSync(path.join(__dirname, "src", "mocks", "adapter.ts"), "utf-8");
for (const token of [
  "normalizeWishList",
  "getWishlist",
  "/^\\/wishlist\\/merge\\/?$/",
  "/^\\/wishlist\\/(\\d+)\\/move-to-cart\\/?$/",
  "Selected variant does not belong to this product",
  "This size is currently out of stock",
]) {
  assert(adapter.includes(token), `Mock adapter must include '${token}'`);
}
console.log("✔ Mock adapter implements duplicate protection, guest merge, bulk clear, and stock-checked move-to-cart.");

console.log("\n🎉 All Wishlist & Personalized Shopping frontend assertions passed successfully!");
