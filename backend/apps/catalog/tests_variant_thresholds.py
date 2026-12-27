from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import (
    Category,
    Color,
    InventoryAdjustment,
    Product,
    ProductVariant,
    Size,
    StoreSettings,
)

User = get_user_model()


class PerVariantThresholdAndDashboardTests(APITestCase):
    def setUp(self):
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={
                "store_name": "Studio",
                "currency": "PHP",
                "low_stock_threshold": 10,
            },
        )
        self.cat = Category.objects.create(name="Knitwear", slug="knitwear")
        self.color = Color.objects.create(name="Stone", hex="#d6d3d1")
        self.size_s = Size.objects.create(name="S", sort_order=1)
        self.size_m = Size.objects.create(name="M", sort_order=2)
        self.size_l = Size.objects.create(name="L", sort_order=3)

        self.product = Product.objects.create(
            name="Ribbed Cardigan",
            slug="ribbed-cardigan",
            base_price=Decimal("2000.00"),
            category=self.cat,
        )
        # S: stock 12, default threshold (10) -> in_stock
        self.v_s = ProductVariant.objects.create(
            product=self.product,
            sku="CARD-STN-S",
            color=self.color,
            size=self.size_s,
            stock=12,
        )
        # M: stock 12, custom threshold 15 -> low_stock (overrides global 10!)
        self.v_m = ProductVariant.objects.create(
            product=self.product,
            sku="CARD-STN-M",
            color=self.color,
            size=self.size_m,
            stock=12,
            low_stock_threshold=15,
        )
        # L: stock 3, custom threshold 2 -> in_stock (overrides global 10!)
        self.v_l = ProductVariant.objects.create(
            product=self.product,
            sku="CARD-STN-L",
            color=self.color,
            size=self.size_l,
            stock=3,
            low_stock_threshold=2,
        )

        self.staff = User.objects.create_user(
            email="admin@studio.test",
            password="password123",
            is_staff=True,
        )
        self.customer = User.objects.create_user(
            email="shopper@studio.test",
            password="password123",
        )

    def test_product_variant_indexes_exist(self):
        sku_field = ProductVariant._meta.get_field("sku")
        stock_field = ProductVariant._meta.get_field("stock")
        self.assertTrue(sku_field.db_index, "ProductVariant.sku must be indexed")
        self.assertTrue(stock_field.db_index, "ProductVariant.stock must be indexed")

    def test_per_variant_threshold_classification_and_filtering(self):
        self.client.force_authenticate(user=self.staff)
        res = self.client.get("/api/admin/inventory/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        by_sku = {r["sku"]: r for r in res.data}

        self.assertEqual(by_sku["CARD-STN-S"]["status"], "in_stock")
        self.assertIsNone(by_sku["CARD-STN-S"]["low_stock_threshold"])
        self.assertEqual(by_sku["CARD-STN-S"]["threshold"], 10)

        self.assertEqual(by_sku["CARD-STN-M"]["status"], "low_stock")
        self.assertEqual(by_sku["CARD-STN-M"]["low_stock_threshold"], 15)
        self.assertEqual(by_sku["CARD-STN-M"]["threshold"], 15)

        self.assertEqual(by_sku["CARD-STN-L"]["status"], "in_stock")
        self.assertEqual(by_sku["CARD-STN-L"]["low_stock_threshold"], 2)
        self.assertEqual(by_sku["CARD-STN-L"]["threshold"], 2)

        # Filtering by status honors per-variant thresholds
        res_low = self.client.get("/api/admin/inventory/?status=low_stock")
        self.assertEqual([r["sku"] for r in res_low.data], ["CARD-STN-M"])

        res_in = self.client.get("/api/admin/inventory/?status=in_stock")
        self.assertEqual({r["sku"] for r in res_in.data}, {"CARD-STN-S", "CARD-STN-L"})

    def test_analytics_and_dashboard_stats_honor_per_variant_thresholds(self):
        self.client.force_authenticate(user=self.staff)

        res_analytics = self.client.get("/api/admin/inventory/analytics/")
        self.assertEqual(res_analytics.status_code, status.HTTP_200_OK)
        self.assertEqual(res_analytics.data["total_products"], 1)
        self.assertEqual(res_analytics.data["total_variants"], 3)
        self.assertEqual(res_analytics.data["total_available_stock"], 27)
        self.assertEqual(res_analytics.data["in_stock_variants_count"], 2)  # S, L
        self.assertEqual(res_analytics.data["low_stock_variants_count"], 1)  # M
        self.assertEqual(res_analytics.data["out_of_stock_variants_count"], 0)
        self.assertEqual(res_analytics.data["estimated_inventory_value"], "54000.00")

        # Dashboard stats endpoint reflects identical summary & alert variants
        res_stats = self.client.get("/api/admin/stats/")
        self.assertEqual(res_stats.status_code, status.HTTP_200_OK)
        self.assertEqual(res_stats.data["total_products"], 1)
        self.assertEqual(res_stats.data["total_variants"], 3)
        self.assertEqual(res_stats.data["total_available_stock"], 27)
        self.assertEqual(res_stats.data["in_stock_variants_count"], 2)
        self.assertEqual(res_stats.data["low_stock_variants_count"], 1)
        self.assertEqual(res_stats.data["out_of_stock_variants_count"], 0)
        self.assertEqual(res_stats.data["estimated_inventory_value"], "54000.00")
        self.assertEqual([v["sku"] for v in res_stats.data["low_stock"]], ["CARD-STN-M"])
        self.assertEqual(res_stats.data["low_stock"][0]["threshold"], 15)

    def test_update_variant_threshold_only_and_clear_to_default(self):
        self.client.force_authenticate(user=self.staff)

        # Update threshold only on S (12 stock): set threshold=20 -> now low_stock, no adjustment log
        res = self.client.patch(
            f"/api/admin/inventory/{self.v_s.id}/",
            {"low_stock_threshold": 20},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["low_stock_threshold"], 20)
        self.assertEqual(res.data["threshold"], 20)
        self.assertEqual(res.data["stock"], 12)
        self.assertIsNone(res.data["adjustment"])
        self.assertEqual(InventoryAdjustment.objects.count(), 0)

        # Clear custom threshold back to null -> reverts to global default (10)
        res_clear = self.client.patch(
            f"/api/admin/inventory/{self.v_s.id}/",
            {"low_stock_threshold": None},
            format="json",
        )
        self.assertEqual(res_clear.status_code, status.HTTP_200_OK)
        self.assertIsNone(res_clear.data["low_stock_threshold"])
        self.assertEqual(res_clear.data["threshold"], 10)

        # Negative threshold rejected with 400
        res_bad = self.client.patch(
            f"/api/admin/inventory/{self.v_s.id}/",
            {"low_stock_threshold": -5},
            format="json",
        )
        self.assertEqual(res_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("low_stock_threshold", res_bad.data)
