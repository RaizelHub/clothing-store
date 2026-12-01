from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import Category, Color, Product, ProductVariant, Size, StoreSettings
from apps.orders.models import Order, OrderItem

User = get_user_model()


class AdminDashboardAnalyticsTests(APITestCase):
    def setUp(self):
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={
                "store_name": "Studio",
                "currency": "PHP",
                "tax_rate": Decimal("0.08"),
                "low_stock_threshold": 5,
            },
        )
        self.category = Category.objects.create(name="Outerwear", slug="outerwear")
        self.color = Color.objects.create(name="Onyx", hex="#111111")
        self.size_s = Size.objects.create(name="S", sort_order=1)
        self.size_m = Size.objects.create(name="M", sort_order=2)

        self.customer = User.objects.create_user(
            email="client@studio.test",
            password="password123",
            first_name="Elena",
            last_name="Marino",
        )
        self.staff = User.objects.create_user(
            email="admin@studio.test",
            password="password123",
            first_name="Studio",
            last_name="Admin",
            is_staff=True,
        )

    def _create_order(
        self,
        order_number: str,
        order_status: str,
        total: str,
        days_ago: int = 1,
        payment_status: str = "paid",
        product: Product | None = None,
        qty: int = 1,
        unit_price: str = "100.00",
    ) -> Order:
        order = Order.objects.create(
            order_number=order_number,
            user=self.customer,
            customer_email=self.customer.email,
            customer_name="Elena Marino",
            status=order_status,
            payment_status=payment_status,
            subtotal=Decimal(total),
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
            total=Decimal(total),
            shipping_address={"recipient": "Elena Marino"},
        )
        Order.objects.filter(pk=order.pk).update(created_at=timezone.now() - timedelta(days=days_ago))
        order.refresh_from_db()
        if product:
            OrderItem.objects.create(
                order=order,
                product=product,
                product_name=product.name,
                sku=f"{product.slug.upper()}-M",
                color_name="Onyx",
                size_name="M",
                unit_price=Decimal(unit_price),
                quantity=qty,
            )
        return order

    def test_admin_stats_requires_staff(self):
        """Unauthenticated and non-staff requests are rejected cleanly."""
        res_anon = self.client.get("/api/admin/stats/")
        self.assertEqual(res_anon.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.customer)
        res_cust = self.client.get("/api/admin/stats/")
        self.assertEqual(res_cust.status_code, status.HTTP_403_FORBIDDEN)

    def test_kpi_calculations_and_revenue_exclusions(self):
        """
        Revenue counts paid/processing/shipped/delivered orders only (and excludes any
        with refunded/failed/cancelled payment_status). Pending, requires_action, cancelled,
        refunded, failed, and expired orders are strictly excluded from revenue and top products.
        """
        coat = Product.objects.create(name="Wool Overcoat", slug="wool-overcoat", base_price=Decimal("1000.00"), category=self.category)
        tee = Product.objects.create(name="Heavy Tee", slug="heavy-tee", base_price=Decimal("500.00"), category=self.category)

        # Included in revenue_total & revenue_30d (3 orders, sum = 1000 + 500 + 800 = 2300.00)
        self._create_order("ST-1001", Order.STATUS_PAID, "1000.00", days_ago=5, payment_status="paid", product=coat, qty=1, unit_price="1000.00")
        self._create_order("ST-1002", Order.STATUS_PROCESSING, "500.00", days_ago=2, payment_status="paid", product=tee, qty=1, unit_price="500.00")
        self._create_order("ST-1003", Order.STATUS_SHIPPED, "800.00", days_ago=1, payment_status="paid", product=tee, qty=2, unit_price="400.00")

        # Included in revenue_total, excluded from revenue_30d (sum = 2500.00)
        self._create_order("ST-1004", Order.STATUS_DELIVERED, "2500.00", days_ago=45, payment_status="paid", product=coat, qty=2, unit_price="1250.00")

        # Excluded from revenue: pending, requires_action, cancelled, refunded, failed, expired
        self._create_order("ST-1005", Order.STATUS_PENDING, "9999.00", days_ago=1, payment_status="pending", product=coat, qty=9, unit_price="1111.00")
        self._create_order("ST-1006", Order.STATUS_REQUIRES_ACTION, "777.00", days_ago=1, payment_status="paid")
        self._create_order("ST-1007", Order.STATUS_CANCELLED, "3000.00", days_ago=3, payment_status="cancelled", product=tee, qty=6, unit_price="500.00")
        self._create_order("ST-1008", Order.STATUS_REFUNDED, "1500.00", days_ago=4, payment_status="refunded")
        self._create_order("ST-1009", Order.STATUS_FAILED, "1200.00", days_ago=2, payment_status="failed")
        self._create_order("ST-1010", Order.STATUS_EXPIRED, "600.00", days_ago=2, payment_status="expired")

        # Edge case: fulfillment status processing but payment_status explicitly marked refunded
        self._create_order("ST-1011", Order.STATUS_PROCESSING, "450.00", days_ago=1, payment_status="refunded")

        self.client.force_authenticate(user=self.staff)
        res = self.client.get("/api/admin/stats/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.data

        self.assertEqual(data["currency"], "PHP")
        self.assertEqual(data["revenue_total"], "4800.00")
        self.assertEqual(data["revenue_30d"], "2300.00")
        self.assertEqual(data["orders_30d"], 3)
        self.assertEqual(data["total_orders"], 11)
        self.assertEqual(data["pending_orders"], 2)  # pending (1) + requires_action (1)
        self.assertEqual(data["completed_orders"], 1)  # delivered (1)
        self.assertEqual(data["cancelled_orders"], 4)  # cancelled + refunded + failed + expired
        self.assertEqual(data["customer_count"], 1)

        # Verify Top Products only counts valid paid orders (Wool Overcoat: 3500.00, Heavy Tee: 1300.00)
        top_names = {item["name"]: item for item in data["top_products"]}
        self.assertEqual(top_names["Wool Overcoat"]["units"], 3)
        self.assertEqual(top_names["Wool Overcoat"]["revenue"], "3500.00")
        self.assertEqual(top_names["Heavy Tee"]["units"], 3)
        self.assertEqual(top_names["Heavy Tee"]["revenue"], "1300.00")

    def test_low_stock_and_out_of_stock_no_double_counting(self):
        """Low-stock (0 < stock <= threshold) and out-of-stock (stock == 0) are strictly disjoint."""
        # Product A: 1 out-of-stock variant + 1 healthy variant -> total stock > 0, flagged as low_stock_products_count
        p_a = Product.objects.create(name="Linen Shirt", slug="linen-shirt", base_price=Decimal("200.00"), category=self.category)
        ProductVariant.objects.create(product=p_a, sku="LS-ONX-S", color=self.color, size=self.size_s, stock=0)
        ProductVariant.objects.create(product=p_a, sku="LS-ONX-M", color=self.color, size=self.size_m, stock=10)

        # Product B: ALL variants at 0 stock -> out_of_stock_products_count = 1
        p_b = Product.objects.create(name="Merino Knit", slug="merino-knit", base_price=Decimal("300.00"), category=self.category)
        ProductVariant.objects.create(product=p_b, sku="MK-ONX-S", color=self.color, size=self.size_s, stock=0)
        ProductVariant.objects.create(product=p_b, sku="MK-ONX-M", color=self.color, size=self.size_m, stock=0)

        # Product C: variant exactly at threshold (5) + healthy variant (6)
        p_c = Product.objects.create(name="Trousers", slug="trousers", base_price=Decimal("400.00"), category=self.category)
        ProductVariant.objects.create(product=p_c, sku="TR-ONX-S", color=self.color, size=self.size_s, stock=5)
        ProductVariant.objects.create(product=p_c, sku="TR-ONX-M", color=self.color, size=self.size_m, stock=6)

        # Product D: completely healthy
        p_d = Product.objects.create(name="Cap", slug="cap", base_price=Decimal("100.00"), category=self.category)
        ProductVariant.objects.create(product=p_d, sku="CP-ONX-S", color=self.color, size=self.size_s, stock=12)

        self.client.force_authenticate(user=self.staff)
        res = self.client.get("/api/admin/stats/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.data

        self.assertEqual(data["low_stock_threshold"], 5)
        self.assertEqual(data["out_of_stock_variants_count"], 3)  # LS-S, MK-S, MK-M
        self.assertEqual(data["low_stock_variants_count"], 1)     # TR-S (stock=5)
        self.assertEqual(data["out_of_stock_products_count"], 1)  # p_b
        self.assertEqual(data["low_stock_products_count"], 2)     # p_a, p_c

        # Out of stock alerts appear before low stock items
        self.assertEqual(len(data["low_stock"]), 4)
        self.assertTrue(data["low_stock"][0]["is_out_of_stock"])
        self.assertEqual(data["low_stock"][0]["stock"], 0)
        self.assertFalse(data["low_stock"][3]["is_out_of_stock"])
        self.assertEqual(data["low_stock"][3]["sku"], "TR-ONX-S")

        # Verify parity with /api/admin/inventory/?low=true
        inv_res = self.client.get("/api/admin/inventory/?low=true")
        self.assertEqual(inv_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(inv_res.data), 4)

    def test_empty_dashboard_and_recent_orders_limit(self):
        """Empty store returns clean zeroed KPIs; recent_orders caps at 6 newest orders."""
        self.client.force_authenticate(user=self.staff)
        res_empty = self.client.get("/api/admin/stats/")
        self.assertEqual(res_empty.status_code, status.HTTP_200_OK)
        self.assertEqual(res_empty.data["revenue_total"], "0.00")
        self.assertEqual(res_empty.data["revenue_30d"], "0.00")
        self.assertEqual(res_empty.data["total_orders"], 0)
        self.assertEqual(res_empty.data["pending_orders"], 0)
        self.assertEqual(res_empty.data["completed_orders"], 0)
        self.assertEqual(res_empty.data["low_stock"], [])
        self.assertEqual(res_empty.data["recent_orders"], [])
        self.assertEqual(res_empty.data["top_products"], [])

        # Create 8 orders across different days
        for i in range(1, 9):
            self._create_order(f"ST-200{i}", Order.STATUS_PAID, "100.00", days_ago=10 - i)

        res = self.client.get("/api/admin/stats/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res.data["recent_orders"]), 6)
        self.assertEqual(res.data["recent_orders"][0]["order_number"], "ST-2008")
        self.assertIn("payment_status", res.data["recent_orders"][0])
        self.assertIn("customer_email", res.data["recent_orders"][0])
