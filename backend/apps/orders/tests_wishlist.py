from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import Category, Color, Product, ProductVariant, Size
from apps.orders.models import Cart, CartItem, WishlistItem

User = get_user_model()


class WishlistSystemTests(APITestCase):
    def setUp(self):
        self.category = Category.objects.create(name="Outerwear", slug="outerwear")
        self.color_black = Color.objects.create(name="Black", hex="#000000")
        self.color_sand = Color.objects.create(name="Sand", hex="#d8cbb8")
        self.size_s = Size.objects.create(name="S", sort_order=1)
        self.size_m = Size.objects.create(name="M", sort_order=2)

        self.product_a = Product.objects.create(
            name="Wool Trench",
            slug="wool-trench",
            base_price=Decimal("220.00"),
            category=self.category,
        )
        self.var_a_in_stock = ProductVariant.objects.create(
            product=self.product_a,
            sku="WT-BLK-S",
            color=self.color_black,
            size=self.size_s,
            stock=3,
        )
        self.var_a_oos = ProductVariant.objects.create(
            product=self.product_a,
            sku="WT-SND-M",
            color=self.color_sand,
            size=self.size_m,
            stock=0,
        )

        self.product_b = Product.objects.create(
            name="Sold Out Knit",
            slug="sold-out-knit",
            base_price=Decimal("95.00"),
            category=self.category,
        )
        self.var_b_oos = ProductVariant.objects.create(
            product=self.product_b,
            sku="SK-BLK-S",
            color=self.color_black,
            size=self.size_s,
            stock=0,
        )

        self.user_a = User.objects.create_user(
            email="alice@example.com",
            password="password123",
            first_name="Alice",
            last_name="One",
        )
        self.user_b = User.objects.create_user(
            email="bob@example.com",
            password="password123",
            first_name="Bob",
            last_name="Two",
        )

    def test_guest_add_list_duplicate_prevention_and_remove(self):
        guest_headers = {"HTTP_X_GUEST_SESSION_ID": "sess-guest-1"}

        # Add product A with variant
        res = self.client.post(
            "/api/wishlist/",
            {"product_id": self.product_a.id, "variant_id": self.var_a_in_stock.id},
            format="json",
            **guest_headers,
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertTrue(res.data["created"])
        self.assertEqual(res.data["count"], 1)

        # Adding duplicate product returns 200 and does not duplicate DB row
        res_dup = self.client.post(
            "/api/wishlist/",
            {"product_id": self.product_a.id},
            format="json",
            **guest_headers,
        )
        self.assertEqual(res_dup.status_code, status.HTTP_200_OK)
        self.assertFalse(res_dup.data["created"])
        self.assertEqual(WishlistItem.objects.filter(owner_key="guest:sess-guest-1").count(), 1)

        # Listing exposes live variants and prices
        list_res = self.client.get("/api/wishlist/", **guest_headers)
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_res.data), 1)
        self.assertEqual(list_res.data[0]["variant_id"], self.var_a_in_stock.id)
        self.assertEqual(len(list_res.data[0]["variants"]), 2)

        # Separate guest session is completely isolated
        other_list = self.client.get("/api/wishlist/", HTTP_X_GUEST_SESSION_ID="sess-guest-2")
        self.assertEqual(other_list.status_code, status.HTTP_200_OK)
        self.assertEqual(len(other_list.data), 0)

        # Remove works cleanly for guest
        del_res = self.client.delete(f"/api/wishlist/{self.product_a.id}/", **guest_headers)
        self.assertEqual(del_res.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(WishlistItem.objects.filter(owner_key="guest:sess-guest-1").count(), 0)

    def test_authenticated_add_delete_and_user_isolation(self):
        # User A adds product A and product B
        self.client.force_authenticate(user=self.user_a)
        r1 = self.client.post("/api/wishlist/", {"product_id": self.product_a.id}, format="json")
        r2 = self.client.post("/api/wishlist/", {"product_id": self.product_b.id}, format="json")
        self.assertEqual(r1.status_code, status.HTTP_201_CREATED)
        self.assertEqual(r2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 2)

        # User B cannot delete or clear User A's wishlist items
        self.client.force_authenticate(user=self.user_b)
        b_list = self.client.get("/api/wishlist/")
        self.assertEqual(len(b_list.data), 0)
        b_del = self.client.delete(f"/api/wishlist/{self.product_a.id}/")
        self.assertEqual(b_del.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 2)
        b_clear = self.client.delete("/api/wishlist/")
        self.assertEqual(b_clear.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 2)

        # Authenticated delete actually removes the DB record for User A (regression test)
        self.client.force_authenticate(user=self.user_a)
        a_del = self.client.delete(f"/api/wishlist/{self.product_a.id}/")
        self.assertEqual(a_del.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 1)

        # Bulk clear removes remaining items for User A
        a_clear = self.client.delete("/api/wishlist/")
        self.assertEqual(a_clear.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 0)

    def test_rejects_mismatched_variant_on_add(self):
        self.client.force_authenticate(user=self.user_a)
        res = self.client.post(
            "/api/wishlist/",
            {"product_id": self.product_a.id, "variant_id": self.var_b_oos.id},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 0)

    def test_guest_to_account_merge_without_duplicates(self):
        guest_headers = {"HTTP_X_GUEST_SESSION_ID": "sess-merge-1"}
        self.client.post("/api/wishlist/", {"product_id": self.product_a.id}, format="json", **guest_headers)
        self.client.post("/api/wishlist/", {"product_id": self.product_b.id}, format="json", **guest_headers)

        # Account already has product_a saved without variant
        WishlistItem.objects.create(user=self.user_a, product=self.product_a)

        # Unauthenticated merge fails with 401
        unauth = self.client.post("/api/wishlist/merge/", {}, format="json", **guest_headers)
        self.assertEqual(unauth.status_code, status.HTTP_401_UNAUTHORIZED)

        # Authenticated merge adds product_b and does not duplicate product_a
        self.client.force_authenticate(user=self.user_a)
        res = self.client.post("/api/wishlist/merge/", {}, format="json", **guest_headers)
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res.data), 2)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a).count(), 2)
        self.assertEqual(WishlistItem.objects.filter(owner_key="guest:sess-merge-1").count(), 0)

    def test_move_to_cart_variant_validation_stock_checks_and_cart_dedup(self):
        self.client.force_authenticate(user=self.user_a)
        self.client.post("/api/wishlist/", {"product_id": self.product_a.id}, format="json")
        self.client.post("/api/wishlist/", {"product_id": self.product_b.id}, format="json")

        # 1. Missing variant_id is rejected rather than auto-picking an arbitrary variant
        res_no_var = self.client.post(f"/api/wishlist/{self.product_a.id}/move-to-cart/", {}, format="json")
        self.assertEqual(res_no_var.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a, product=self.product_a).count(), 1)

        # 2. Out-of-stock variant is rejected and keeps wishlist item intact
        res_oos = self.client.post(
            f"/api/wishlist/{self.product_a.id}/move-to-cart/",
            {"variant_id": self.var_a_oos.id},
            format="json",
        )
        self.assertEqual(res_oos.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a, product=self.product_a).count(), 1)

        # 3. Sold out product cannot be moved to cart
        res_sold_out = self.client.post(
            f"/api/wishlist/{self.product_b.id}/move-to-cart/",
            {"variant_id": self.var_b_oos.id},
            format="json",
        )
        self.assertEqual(res_sold_out.status_code, status.HTTP_400_BAD_REQUEST)

        # 4. Pre-existing cart line increments quantity without duplicate CartItem rows
        cart = Cart.objects.create(user=self.user_a)
        CartItem.objects.create(cart=cart, variant=self.var_a_in_stock, quantity=1)

        res_ok = self.client.post(
            f"/api/wishlist/{self.product_a.id}/move-to-cart/",
            {"variant_id": self.var_a_in_stock.id, "quantity": 1},
            format="json",
        )
        self.assertEqual(res_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(CartItem.objects.filter(cart=cart, variant=self.var_a_in_stock).count(), 1)
        self.assertEqual(CartItem.objects.get(cart=cart, variant=self.var_a_in_stock).quantity, 2)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a, product=self.product_a).count(), 0)

        # 5. Re-save & exceed remaining stock (stock=3, cart has 2 -> adding 2 more fails cleanly)
        self.client.post("/api/wishlist/", {"product_id": self.product_a.id}, format="json")
        res_over = self.client.post(
            f"/api/wishlist/{self.product_a.id}/move-to-cart/",
            {"variant_id": self.var_a_in_stock.id, "quantity": 2},
            format="json",
        )
        self.assertEqual(res_over.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(CartItem.objects.get(cart=cart, variant=self.var_a_in_stock).quantity, 2)
        self.assertEqual(WishlistItem.objects.filter(user=self.user_a, product=self.product_a).count(), 1)
