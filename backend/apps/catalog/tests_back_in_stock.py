from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import (
    BackInStockSubscription,
    Category,
    Color,
    Product,
    ProductImage,
    ProductVariant,
    Size,
    StoreSettings,
)
from apps.core.emails import EmailSendResult, MockEmailProvider
from apps.orders.models import Order, OrderItem

User = get_user_model()


class BackInStockNotificationTests(APITestCase):
    def setUp(self):
        MockEmailProvider.reset_outbox()
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={"store_name": "Studio", "currency": "PHP", "low_stock_threshold": 5},
        )
        self.category = Category.objects.create(name="Knitwear", slug="knitwear")
        self.color_onyx = Color.objects.create(name="Onyx", hex="#111111")
        self.color_ivory = Color.objects.create(name="Ivory", hex="#f5f5f0")
        self.size_s = Size.objects.create(name="S", sort_order=1)
        self.size_m = Size.objects.create(name="M", sort_order=2)

        self.product = Product.objects.create(
            name="Cashmere Crewneck",
            slug="cashmere-crewneck",
            base_price=Decimal("4800.00"),
            category=self.category,
        )
        ProductImage.objects.create(
            product=self.product,
            image="https://cdn.studio.test/cashmere-onyx.jpg",
            alt="Cashmere Crewneck in Onyx",
            color=self.color_onyx,
            position=0,
            is_primary=True,
            storage_provider=ProductImage.PROVIDER_EXTERNAL,
        )

        # Sold-out variant A (Onyx / S)
        self.variant_a = ProductVariant.objects.create(
            product=self.product,
            sku="CC-ONX-S",
            color=self.color_onyx,
            size=self.size_s,
            stock=0,
        )
        # Sold-out variant B (Ivory / M)
        self.variant_b = ProductVariant.objects.create(
            product=self.product,
            sku="CC-IVR-M",
            color=self.color_ivory,
            size=self.size_m,
            stock=0,
        )
        # In-stock variant C (Onyx / M)
        self.variant_c = ProductVariant.objects.create(
            product=self.product,
            sku="CC-ONX-M",
            color=self.color_onyx,
            size=self.size_m,
            stock=6,
        )

        self.customer = User.objects.create_user(
            email="elena@example.com",
            password="password123",
            first_name="Elena",
            last_name="Marino",
        )
        self.other_customer = User.objects.create_user(
            email="jonas@example.com",
            password="password123",
            first_name="Jonas",
            last_name="Ferreira",
        )
        self.staff = User.objects.create_user(
            email="admin@studio.test",
            password="password123",
            first_name="Studio",
            last_name="Admin",
            is_staff=True,
        )

    def test_subscription_creation_guest_and_authenticated_and_instock_rejection(self):
        """Guests and authenticated customers can subscribe to unavailable variants; in-stock variants are rejected."""
        # 1. Guest subscription
        res_guest = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_a.id, "email": "  GuestBuyer@Example.com  "},
            format="json",
        )
        self.assertEqual(res_guest.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_guest.data["email"], "guestbuyer@example.com")
        self.assertEqual(res_guest.data["status"], "active")
        self.assertEqual(res_guest.data["sku"], "CC-ONX-S")

        # 2. Authenticated subscription using account email automatically
        self.client.force_authenticate(user=self.customer)
        res_auth = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_a.id},
            format="json",
        )
        self.assertEqual(res_auth.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_auth.data["email"], "elena@example.com")

        # Status check endpoint
        res_check = self.client.get(f"/api/back-in-stock/?variant_id={self.variant_a.id}")
        self.assertEqual(res_check.status_code, status.HTTP_200_OK)
        self.assertTrue(res_check.data["subscribed"])

        # 3. In-stock variant rejected
        res_instock = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_c.id},
            format="json",
        )
        self.assertEqual(res_instock.status_code, status.HTTP_400_BAD_REQUEST)

    def test_invalid_email_rejected(self):
        """Missing or malformed email addresses return 400 validation errors."""
        res_empty = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_a.id, "email": ""},
            format="json",
        )
        self.assertEqual(res_empty.status_code, status.HTTP_400_BAD_REQUEST)

        res_bad = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_a.id, "email": "not-an-email"},
            format="json",
        )
        self.assertEqual(res_bad.status_code, status.HTTP_400_BAD_REQUEST)

    def test_duplicate_active_subscription_prevented_but_different_variants_allowed(self):
        """Same email + same variant cannot create duplicate active rows; different variants succeed."""
        res1 = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_a.id, "email": "repeat@example.com"},
            format="json",
        )
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)

        # Duplicate with uppercase variation
        res_dup = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_a.id, "email": "REPEAT@example.com"},
            format="json",
        )
        self.assertEqual(res_dup.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            BackInStockSubscription.objects.filter(variant=self.variant_a, email="repeat@example.com").count(),
            1,
        )

        # Different variant B with same email succeeds
        res_other_var = self.client.post(
            "/api/back-in-stock/",
            {"variant_id": self.variant_b.id, "email": "repeat@example.com"},
            format="json",
        )
        self.assertEqual(res_other_var.status_code, status.HTTP_201_CREATED)

    def test_cancel_subscription_and_resubscribe(self):
        """Customers can cancel their subscription and re-subscribe later without constraint conflict."""
        self.client.force_authenticate(user=self.customer)
        res_sub = self.client.post("/api/back-in-stock/", {"variant_id": self.variant_a.id}, format="json")
        self.assertEqual(res_sub.status_code, status.HTTP_201_CREATED)
        sub_id = res_sub.data["id"]

        # Another customer cannot cancel Elena's subscription
        self.client.force_authenticate(user=self.other_customer)
        res_forbidden = self.client.post("/api/back-in-stock/cancel/", {"subscription_id": sub_id}, format="json")
        self.assertEqual(res_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Elena cancels cleanly
        self.client.force_authenticate(user=self.customer)
        res_cancel = self.client.post(
            "/api/back-in-stock/cancel/",
            {"variant_id": self.variant_a.id},
            format="json",
        )
        self.assertEqual(res_cancel.status_code, status.HTTP_200_OK)
        self.assertTrue(res_cancel.data["cancelled"])

        # Elena can re-subscribe cleanly
        res_resub = self.client.post("/api/back-in-stock/", {"variant_id": self.variant_a.id}, format="json")
        self.assertEqual(res_resub.status_code, status.HTTP_201_CREATED)

    def test_restock_notifies_only_exact_variant_subscribers_without_duplicates(self):
        """Restocking Variant A notifies its multiple subscribers once, ignores Variant B, and excludes stock=0 updates."""
        BackInStockSubscription.objects.create(
            email="sub1@example.com", product=self.product, variant=self.variant_a
        )
        BackInStockSubscription.objects.create(
            email="sub2@example.com", product=self.product, variant=self.variant_a
        )
        sub_b = BackInStockSubscription.objects.create(
            email="othervar@example.com", product=self.product, variant=self.variant_b
        )

        self.client.force_authenticate(user=self.staff)

        # 1. Updating stock 0 -> 0 sends zero emails
        res_zero = self.client.patch(
            f"/api/admin/inventory/{self.variant_a.id}/",
            {"stock": 0},
            format="json",
        )
        self.assertEqual(res_zero.status_code, status.HTTP_200_OK)
        self.assertEqual(res_zero.data["notified_count"], 0)
        self.assertEqual(len(MockEmailProvider.outbox), 0)

        # 2. Updating stock 0 -> 5 sends 2 emails ONLY to Variant A subscribers
        res_restock = self.client.patch(
            f"/api/admin/inventory/{self.variant_a.id}/",
            {"stock": 5},
            format="json",
        )
        self.assertEqual(res_restock.status_code, status.HTTP_200_OK)
        self.assertEqual(res_restock.data["notified_count"], 2)
        self.assertEqual(len(MockEmailProvider.outbox), 2)

        recipients = {m["to"] for m in MockEmailProvider.outbox}
        self.assertEqual(recipients, {"sub1@example.com", "sub2@example.com"})

        first_email = MockEmailProvider.outbox[0]
        self.assertIn("Cashmere Crewneck", first_email["subject"])
        self.assertIn("Onyx", first_email["html"])
        self.assertIn("https://cdn.studio.test/cashmere-onyx.jpg", first_email["html"])
        self.assertIn(f"/products/{self.product.slug}?color={self.color_onyx.id}", first_email["html"])

        # Variant B subscriber untouched
        sub_b.refresh_from_db()
        self.assertEqual(sub_b.status, BackInStockSubscription.STATUS_ACTIVE)
        self.assertIsNone(sub_b.notified_at)

        # Variant A subscribers marked notified with timestamp
        for sub in BackInStockSubscription.objects.filter(variant=self.variant_a):
            self.assertEqual(sub.status, BackInStockSubscription.STATUS_NOTIFIED)
            self.assertIsNotNone(sub.notified_at)

        # 3. Updating stock again (5 -> 0 -> 3) does NOT re-notify already-notified subscriptions
        MockEmailProvider.reset_outbox()
        self.client.patch(f"/api/admin/inventory/{self.variant_a.id}/", {"stock": 0}, format="json")
        res_again = self.client.patch(f"/api/admin/inventory/{self.variant_a.id}/", {"stock": 3}, format="json")
        self.assertEqual(res_again.data["notified_count"], 0)
        self.assertEqual(len(MockEmailProvider.outbox), 0)

    def test_email_failure_does_not_rollback_inventory_or_block_other_subscribers(self):
        """A transport failure for one subscriber never aborts stock persistence or later subscribers."""
        BackInStockSubscription.objects.create(
            email="failfirst@example.com", product=self.product, variant=self.variant_a
        )
        BackInStockSubscription.objects.create(
            email="succeedsecond@example.com", product=self.product, variant=self.variant_a
        )

        def flaky_dispatch(msg):
            if msg.to_email == "failfirst@example.com":
                raise RuntimeError("Transient SMTP failure")
            MockEmailProvider().send(msg)
            return EmailSendResult(success=True, message_id="ok", provider="mock")

        self.client.force_authenticate(user=self.staff)
        with patch("apps.catalog.restock_notifications.dispatch_email_safely", side_effect=flaky_dispatch):
            res = self.client.patch(
                f"/api/admin/inventory/{self.variant_a.id}/",
                {"stock": 4},
                format="json",
            )

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.variant_a.refresh_from_db()
        self.assertEqual(self.variant_a.stock, 4)
        self.assertEqual(len(MockEmailProvider.outbox), 1)
        self.assertEqual(MockEmailProvider.outbox[0]["to"], "succeedsecond@example.com")

    def test_product_editor_and_order_cancellation_trigger_restock_notifications(self):
        """Restocking via ProductEditor PATCH or order cancellation stock restoration notifies subscribers."""
        BackInStockSubscription.objects.create(
            email="editorwaiter@example.com", product=self.product, variant=self.variant_a
        )
        BackInStockSubscription.objects.create(
            email="cancelwaiter@example.com", product=self.product, variant=self.variant_b
        )

        # 1. Admin product PATCH updates Variant A 0 -> 2
        self.client.force_authenticate(user=self.staff)
        res_prod = self.client.patch(
            f"/api/admin/products/{self.product.id}/",
            {
                "variants": [
                    {"color_id": self.color_onyx.id, "size_id": self.size_s.id, "sku": "CC-ONX-S", "stock": 2},
                    {"color_id": self.color_ivory.id, "size_id": self.size_m.id, "sku": "CC-IVR-M", "stock": 0},
                    {"color_id": self.color_onyx.id, "size_id": self.size_m.id, "sku": "CC-ONX-M", "stock": 6},
                ]
            },
            format="json",
        )
        self.assertEqual(res_prod.status_code, status.HTTP_200_OK)
        self.assertEqual(len(MockEmailProvider.filter_by_recipient("editorwaiter@example.com")), 1)

        # 2. Order cancellation restores Variant B stock 0 -> 1
        order = Order.objects.create(
            order_number="ST-88001",
            user=self.customer,
            customer_email=self.customer.email,
            customer_name="Elena Marino",
            status=Order.STATUS_PAID,
            payment_status="paid",
            subtotal=Decimal("4800.00"),
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
            total=Decimal("4800.00"),
            is_stock_deducted=True,
            shipping_address={"recipient": "Elena Marino"},
        )
        OrderItem.objects.create(
            order=order,
            product=self.product,
            product_name=self.product.name,
            sku=self.variant_b.sku,
            color_name=self.color_ivory.name,
            size_name=self.size_m.name,
            unit_price=Decimal("4800.00"),
            quantity=1,
        )

        self.client.force_authenticate(user=self.customer)
        res_cancel = self.client.post(f"/api/orders/{order.order_number}/cancel/")
        self.assertEqual(res_cancel.status_code, status.HTTP_200_OK)
        self.variant_b.refresh_from_db()
        self.assertEqual(self.variant_b.stock, 1)
        self.assertEqual(len(MockEmailProvider.filter_by_recipient("cancelwaiter@example.com")), 1)

    def test_admin_waitlist_counts_and_permissions(self):
        """Admin inventory rows include waitlist counts and /admin/back-in-stock/ enforces staff access."""
        BackInStockSubscription.objects.create(
            email="wait1@example.com", product=self.product, variant=self.variant_a
        )
        BackInStockSubscription.objects.create(
            email="wait2@example.com", product=self.product, variant=self.variant_a
        )

        # Non-staff forbidden
        self.client.force_authenticate(user=self.customer)
        res_cust = self.client.get("/api/admin/back-in-stock/")
        self.assertEqual(res_cust.status_code, status.HTTP_403_FORBIDDEN)

        # Staff allowed
        self.client.force_authenticate(user=self.staff)
        res_inv = self.client.get("/api/admin/inventory/")
        self.assertEqual(res_inv.status_code, status.HTTP_200_OK)
        row_a = next(r for r in res_inv.data if r["variant_id"] == self.variant_a.id)
        self.assertEqual(row_a["active_waitlist_count"], 2)
        self.assertEqual(row_a["notified_waitlist_count"], 0)

        res_list = self.client.get("/api/admin/back-in-stock/?status=active")
        self.assertEqual(res_list.status_code, status.HTTP_200_OK)
        self.assertEqual(res_list.data["counts"]["active"], 2)
        self.assertEqual(len(res_list.data["subscriptions"]), 2)
