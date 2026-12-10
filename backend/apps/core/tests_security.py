from decimal import Decimal
import time
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import check_demo_token, demo_token
from apps.catalog.models import Category, Color, Product, ProductVariant, Size, StoreSettings
from apps.core.emails.mock_provider import MockEmailProvider
from apps.orders.models import Cart, CartItem, Order, WishlistItem

User = get_user_model()


class ProductionSecurityAndPortfolioTests(APITestCase):
    def setUp(self):
        MockEmailProvider.reset_outbox()
        StoreSettings.objects.update_or_create(pk=1, defaults={"store_name": "Studio Test", "currency": "PHP"})
        self.category = Category.objects.create(name="Tops", slug="tops")
        self.color = Color.objects.create(name="Black", hex="#000000")
        self.size = Size.objects.create(name="M", sort_order=1)
        self.product = Product.objects.create(
            name="Studio Shirt",
            slug="studio-shirt",
            base_price=Decimal("85.00"),
            category=self.category,
        )
        self.variant = ProductVariant.objects.create(
            product=self.product,
            sku="STU-BLK-M",
            color=self.color,
            size=self.size,
            stock=5,
        )
        self.demo_customer = User.objects.create_user(
            email="elena@example.com",
            password="password123",
            first_name="Elena",
            last_name="Marino",
            email_verified=True,
        )
        self.real_customer = User.objects.create_user(
            email="real.shopper@private.com",
            password="password123",
            first_name="Real",
            last_name="Shopper",
            email_verified=True,
        )
        self.demo_admin = User.objects.create_superuser(
            email="admin@studio.test",
            password="admin12345",
        )

    def test_health_endpoint_reports_db_and_safe_runtime_flags(self):
        res = self.client.get("/api/health/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["status"], "ok")
        self.assertEqual(res.data["database"], "ok")
        self.assertIn("payments_provider", res.data)
        self.assertIn("media_provider", res.data)
        self.assertNotIn("SECRET_KEY", str(res.data))

    def test_contact_inquiry_escapes_html_injection(self):
        res = self.client.post(
            "/api/contact/",
            {
                "name": "<script>alert(1)</script>",
                "email": "client@example.com",
                "subject": "<b>Sizing</b>",
                "message": "Hello <img src=x onerror=alert(2)>",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(len(MockEmailProvider.outbox) >= 2)
        for msg in MockEmailProvider.outbox:
            self.assertNotIn("<script>", msg["html"])
            self.assertNotIn("<img src=x", msg["html"])
            self.assertIn("&lt;script&gt;", msg["html"])

    @override_settings(DEBUG=False)
    def test_production_mode_never_leaks_verification_or_reset_tokens(self):
        reg = self.client.post(
            "/api/auth/register/",
            {"email": "new.client@example.com", "password": "StrongPassword123!"},
            format="json",
        )
        self.assertEqual(reg.status_code, status.HTTP_201_CREATED)
        self.assertNotIn("demo_verification_token", reg.data)

        reset = self.client.post(
            "/api/auth/password/reset/",
            {"email": "new.client@example.com"},
            format="json",
        )
        self.assertEqual(reset.status_code, status.HTTP_200_OK)
        self.assertNotIn("demo_reset_token", reset.data)

    def test_signed_auth_tokens_expire_and_reject_tampering(self):
        tok = demo_token("mreset", self.real_customer.id)
        self.assertEqual(check_demo_token("mreset", tok), self.real_customer.id)
        self.assertIsNone(check_demo_token("mverify", tok))
        self.assertIsNone(check_demo_token("mreset", tok + "tamper"))
        with patch("apps.accounts.models.time.time", return_value=time.time() + 7200):
            self.assertIsNone(check_demo_token("mreset", tok, max_age_seconds=3600))

    @override_settings(PAYMENTS_PROVIDER="paymongo", PAYMONGO_SECRET_KEY="")
    def test_checkout_blocks_mock_provider_override_when_paymongo_active(self):
        cart = Cart.objects.create(user=self.real_customer)
        CartItem.objects.create(cart=cart, variant=self.variant, quantity=1)
        self.client.force_authenticate(user=self.real_customer)

        res = self.client.post(
            "/api/checkout/place-order/",
            {
                "customer_email": self.real_customer.email,
                "customer_name": "Real Shopper",
                "shipping_address": {"recipient": "Real Shopper", "line1": "123 St", "city": "Manila"},
                "payment": {"provider": "mock", "method": "card", "number": "4242424242424242"},
            },
            format="json",
        )
        # Because PAYMONGO_SECRET_KEY is unset and mock downgrade is blocked,
        # checkout tries PayMongo and rolls back cleanly rather than marking order PAID as mock.
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Order.objects.count(), 0)

    @override_settings(DEMO_MODE=True, DEMO_ADMIN_EMAIL="admin@studio.test")
    def test_demo_mode_isolates_real_users_and_blocks_destructive_deletes(self):
        # Customer cannot reach admin
        self.client.force_authenticate(user=self.demo_customer)
        self.assertEqual(self.client.get("/api/admin/stats/").status_code, status.HTTP_403_FORBIDDEN)

        # Shared demo customer cannot mutate password or email
        pw_res = self.client.post(
            "/api/auth/password/change/",
            {"current_password": "password123", "new_password": "NewPassword123!"},
            format="json",
        )
        self.assertEqual(pw_res.status_code, status.HTTP_403_FORBIDDEN)

        # Shared demo admin cannot delete catalog products or read real non-demo customer PII
        Order.objects.create(
            order_number="ST-9991",
            user=self.real_customer,
            customer_email=self.real_customer.email,
            customer_name="Real Shopper",
            status=Order.STATUS_PAID,
            subtotal=Decimal("85.00"),
            shipping=Decimal("0.00"),
            discount=Decimal("0.00"),
            tax=Decimal("6.80"),
            total=Decimal("91.80"),
            shipping_address={},
            billing_address={},
        )
        self.client.force_authenticate(user=self.demo_admin)
        del_res = self.client.delete(f"/api/admin/products/{self.product.id}/")
        self.assertEqual(del_res.status_code, status.HTTP_403_FORBIDDEN)

        cust_res = self.client.get("/api/admin/customers/")
        self.assertEqual(cust_res.status_code, status.HTTP_200_OK)
        cust_emails = {c["email"] for c in cust_res.data}
        self.assertIn("elena@example.com", cust_emails)
        self.assertNotIn("real.shopper@private.com", cust_emails)

        orders_res = self.client.get("/api/admin/orders/")
        self.assertEqual(orders_res.status_code, status.HTTP_200_OK)
        order_emails = {o["customer_email"] for o in orders_res.data}
        self.assertNotIn("real.shopper@private.com", order_emails)

    @override_settings(DEBUG=False)
    def test_seed_command_requires_force_in_non_debug_and_creates_all_statuses(self):
        with self.assertRaises(CommandError):
            call_command("seed")

        call_command("seed", force=True)
        statuses = set(Order.objects.values_list("status", flat=True))
        self.assertTrue({"pending", "processing", "shipped", "delivered"}.issubset(statuses))
        elena = User.objects.get(email="elena@example.com")
        self.assertTrue(WishlistItem.objects.filter(user=elena).exists())
