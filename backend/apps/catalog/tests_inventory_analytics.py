import csv
import io
from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.inventory_service import (
    STOCK_STATUS_IN_STOCK,
    STOCK_STATUS_LOW_STOCK,
    STOCK_STATUS_OUT_OF_STOCK,
    get_stock_status,
    sanitize_csv_cell,
)
from apps.catalog.models import (
    BackInStockSubscription,
    Category,
    Color,
    Product,
    ProductVariant,
    Size,
    StoreSettings,
)

User = get_user_model()


class InventoryAnalyticsServiceAndApiTests(APITestCase):
    def setUp(self):
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={
                "store_name": "Studio",
                "currency": "PHP",
                "low_stock_threshold": 10,
            },
        )
        self.cat_outerwear = Category.objects.create(name="Outerwear", slug="outerwear")
        self.cat_knitwear = Category.objects.create(name="Knitwear", slug="knitwear")

        self.color_black = Color.objects.create(name="Black", hex="#111111")
        self.color_ivory = Color.objects.create(name="Ivory", hex="#f5f5f0")

        self.size_s = Size.objects.create(name="S", sort_order=1)
        self.size_m = Size.objects.create(name="M", sort_order=2)
        self.size_l = Size.objects.create(name="L", sort_order=3)

        # Product 1: base=2000, no sale_price
        self.coat = Product.objects.create(
            name="Wool Overcoat",
            slug="wool-overcoat",
            base_price=Decimal("2000.00"),
            category=self.cat_outerwear,
        )
        # V1: In stock (15 units), price_override=2500 -> value = 15 * 2500 = 37500
        self.v_coat_blk_m = ProductVariant.objects.create(
            product=self.coat,
            sku="COAT-BLK-M",
            color=self.color_black,
            size=self.size_m,
            price_override=Decimal("2500.00"),
            stock=15,
        )
        # V2: Low stock boundary (10 units), base=2000 -> value = 10 * 2000 = 20000
        self.v_coat_iv_s = ProductVariant.objects.create(
            product=self.coat,
            sku="COAT-IVR-S",
            color=self.color_ivory,
            size=self.size_s,
            stock=10,
        )

        # Product 2: base=1500, sale_price=1200
        self.knit = Product.objects.create(
            name="Merino Knit",
            slug="merino-knit",
            base_price=Decimal("1500.00"),
            sale_price=Decimal("1200.00"),
            category=self.cat_knitwear,
        )
        # V3: Low stock boundary (1 unit), sale_price=1200 -> value = 1 * 1200 = 1200
        self.v_knit_blk_s = ProductVariant.objects.create(
            product=self.knit,
            sku="KNIT-BLK-S",
            color=self.color_black,
            size=self.size_s,
            stock=1,
        )
        # V4: Out of stock (0 units), sale_price=1200 -> value = 0
        self.v_knit_iv_l = ProductVariant.objects.create(
            product=self.knit,
            sku="KNIT-IVR-L",
            color=self.color_ivory,
            size=self.size_l,
            stock=0,
        )

        # Product 3: all variants out of stock
        self.scarf = Product.objects.create(
            name="=HYPERLINK(\"https://evil.test\",\"Silk Scarf\")",
            slug="silk-scarf",
            base_price=Decimal("800.00"),
            category=self.cat_knitwear,
        )
        # V5: Out of stock (0 units), malicious SKU/name for CSV injection test
        self.v_scarf_blk_m = ProductVariant.objects.create(
            product=self.scarf,
            sku="+CMD-SCARF-M",
            color=self.color_black,
            size=self.size_m,
            stock=0,
        )

        self.customer = User.objects.create_user(
            email="customer@studio.test",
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

    def test_stock_status_thresholds(self):
        self.assertEqual(get_stock_status(0, 10), STOCK_STATUS_OUT_OF_STOCK)
        self.assertEqual(get_stock_status(1, 10), STOCK_STATUS_LOW_STOCK)
        self.assertEqual(get_stock_status(10, 10), STOCK_STATUS_LOW_STOCK)
        self.assertEqual(get_stock_status(11, 10), STOCK_STATUS_IN_STOCK)
        # Custom threshold
        self.assertEqual(get_stock_status(5, 5), STOCK_STATUS_LOW_STOCK)
        self.assertEqual(get_stock_status(6, 5), STOCK_STATUS_IN_STOCK)
        self.assertEqual(get_stock_status(0, 0), STOCK_STATUS_OUT_OF_STOCK)
        self.assertEqual(get_stock_status(1, 0), STOCK_STATUS_IN_STOCK)

    def test_default_threshold_is_ten(self):
        StoreSettings.objects.all().delete()
        s = StoreSettings.get_solo()
        self.assertEqual(s.low_stock_threshold, 10)

    def test_permissions_enforced_across_inventory_endpoints(self):
        endpoints = [
            "/api/admin/inventory/",
            "/api/admin/inventory/analytics/",
            "/api/admin/inventory/export/",
        ]
        # Anonymous -> 401
        for url in endpoints:
            res = self.client.get(url)
            self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED, f"{url} must reject anonymous")

        # Customer (non-staff) -> 403
        self.client.force_authenticate(user=self.customer)
        for url in endpoints:
            res = self.client.get(url)
            self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN, f"{url} must reject non-staff")

        # Staff -> 200
        self.client.force_authenticate(user=self.staff)
        for url in endpoints:
            res = self.client.get(url)
            self.assertEqual(res.status_code, status.HTTP_200_OK, f"{url} must allow staff")

    def test_analytics_calculations_and_custom_threshold(self):
        self.client.force_authenticate(user=self.staff)
        res = self.client.get("/api/admin/inventory/analytics/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.data

        self.assertEqual(data["currency"], "PHP")
        self.assertEqual(data["low_stock_threshold"], 10)
        self.assertEqual(data["total_products"], 3)
        self.assertEqual(data["total_variants"], 5)
        self.assertEqual(data["total_available_stock"], 26)  # 15 + 10 + 1 + 0 + 0
        self.assertEqual(data["in_stock_variants_count"], 1)  # V1 (15)
        self.assertEqual(data["low_stock_variants_count"], 2)  # V2 (10), V3 (1)
        self.assertEqual(data["out_of_stock_variants_count"], 2)  # V4 (0), V5 (0)
        self.assertEqual(data["out_of_stock_products_count"], 1)  # scarf
        self.assertEqual(data["low_stock_products_count"], 2)  # coat (has V2=10), knit (has V3=1, V4=0)
        # 37500 + 20000 + 1200 + 0 + 0 = 58700.00
        self.assertEqual(data["estimated_inventory_value"], "58700.00")

        # Threshold override query parameter (threshold=5)
        res_override = self.client.get("/api/admin/inventory/analytics/?threshold=5")
        self.assertEqual(res_override.status_code, status.HTTP_200_OK)
        self.assertEqual(res_override.data["low_stock_threshold"], 5)
        self.assertEqual(res_override.data["in_stock_variants_count"], 2)  # V1 (15), V2 (10)
        self.assertEqual(res_override.data["low_stock_variants_count"], 1)  # V3 (1)
        self.assertEqual(res_override.data["out_of_stock_variants_count"], 2)  # V4 (0), V5 (0)

        # Invalid negative threshold returns 400
        res_bad = self.client.get("/api/admin/inventory/analytics/?threshold=-3")
        self.assertEqual(res_bad.status_code, status.HTTP_400_BAD_REQUEST)

    def test_inventory_list_enriched_filtering_sorting_and_pagination(self):
        self.client.force_authenticate(user=self.staff)

        # Backward-compatible unpaginated list still returns array with enriched fields
        res_all = self.client.get("/api/admin/inventory/")
        self.assertEqual(res_all.status_code, status.HTTP_200_OK)
        self.assertIsInstance(res_all.data, list)
        self.assertEqual(len(res_all.data), 5)
        row_v1 = next(r for r in res_all.data if r["variant_id"] == self.v_coat_blk_m.id)
        self.assertEqual(row_v1["category_name"], "Outerwear")
        self.assertEqual(row_v1["price"], "2500.00")
        self.assertEqual(row_v1["stock_value"], "37500.00")
        self.assertEqual(row_v1["status"], STOCK_STATUS_IN_STOCK)

        # Status filter
        res_low_only = self.client.get("/api/admin/inventory/?status=low_stock")
        self.assertEqual({r["sku"] for r in res_low_only.data}, {"COAT-IVR-S", "KNIT-BLK-S"})

        res_oos = self.client.get("/api/admin/inventory/?status=out_of_stock")
        self.assertEqual({r["sku"] for r in res_oos.data}, {"KNIT-IVR-L", "+CMD-SCARF-M"})

        res_in = self.client.get("/api/admin/inventory/?status=in_stock")
        self.assertEqual({r["sku"] for r in res_in.data}, {"COAT-BLK-M"})

        # Legacy low=true still matches low_stock + out_of_stock (stock <= threshold)
        res_legacy_low = self.client.get("/api/admin/inventory/?low=true")
        self.assertEqual(len(res_legacy_low.data), 4)

        # Search by product name / SKU / color
        res_q = self.client.get("/api/admin/inventory/?q=merino")
        self.assertEqual({r["sku"] for r in res_q.data}, {"KNIT-BLK-S", "KNIT-IVR-L"})

        res_q_sku = self.client.get("/api/admin/inventory/?q=COAT-IVR")
        self.assertEqual([r["sku"] for r in res_q_sku.data], ["COAT-IVR-S"])

        # Filter by category slug, color id, size id
        res_cat = self.client.get("/api/admin/inventory/?category=outerwear")
        self.assertEqual({r["sku"] for r in res_cat.data}, {"COAT-BLK-M", "COAT-IVR-S"})

        res_col = self.client.get(f"/api/admin/inventory/?color={self.color_ivory.id}")
        self.assertEqual({r["sku"] for r in res_col.data}, {"COAT-IVR-S", "KNIT-IVR-L"})

        res_sz = self.client.get(f"/api/admin/inventory/?size={self.size_s.id}")
        self.assertEqual({r["sku"] for r in res_sz.data}, {"COAT-IVR-S", "KNIT-BLK-S"})

        # Sorting
        res_sort_stock_desc = self.client.get("/api/admin/inventory/?sort=stock_desc")
        self.assertEqual([r["stock"] for r in res_sort_stock_desc.data], [15, 10, 1, 0, 0])

        res_sort_price_asc = self.client.get("/api/admin/inventory/?sort=price_asc")
        self.assertEqual(res_sort_price_asc.data[0]["price"], "800.00")
        self.assertEqual(res_sort_price_asc.data[-1]["price"], "2500.00")

        # Pagination
        res_page = self.client.get("/api/admin/inventory/?page=1&page_size=2&sort=stock_desc")
        self.assertEqual(res_page.status_code, status.HTTP_200_OK)
        self.assertEqual(res_page.data["count"], 5)
        self.assertEqual(res_page.data["page"], 1)
        self.assertEqual(res_page.data["page_size"], 2)
        self.assertEqual(res_page.data["num_pages"], 3)
        self.assertEqual([r["stock"] for r in res_page.data["results"]], [15, 10])
        self.assertEqual(res_page.data["currency"], "PHP")
        self.assertEqual(res_page.data["threshold"], 10)

        res_page2 = self.client.get("/api/admin/inventory/?page=3&page_size=2&sort=stock_desc")
        self.assertEqual(len(res_page2.data["results"]), 1)
        self.assertEqual(res_page2.data["results"][0]["stock"], 0)

    def test_csv_formula_injection_sanitizer(self):
        self.assertEqual(sanitize_csv_cell("=SUM(A1:A2)"), "'=SUM(A1:A2)")
        self.assertEqual(sanitize_csv_cell("+1+1"), "'+1+1")
        self.assertEqual(sanitize_csv_cell("-2+3"), "'-2+3")
        self.assertEqual(sanitize_csv_cell("@cmd"), "'@cmd")
        self.assertEqual(sanitize_csv_cell("\t=1+1"), "'\t=1+1")
        self.assertEqual(sanitize_csv_cell("\r=1+1"), "'\r=1+1")
        self.assertEqual(sanitize_csv_cell("  =SUM(A1)"), "'  =SUM(A1)")
        self.assertEqual(sanitize_csv_cell("Normal Product"), "Normal Product")
        self.assertEqual(sanitize_csv_cell("2500.00"), "2500.00")

    def test_csv_export_filtered_headers_date_and_security(self):
        self.client.force_authenticate(user=self.staff)
        res = self.client.get("/api/admin/inventory/export/?status=out_of_stock")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("text/csv", res["Content-Type"])
        self.assertIn("attachment; filename=\"studio-inventory-", res["Content-Disposition"])
        self.assertEqual(res.get("X-Content-Type-Options"), "nosniff")

        body = res.content.decode("utf-8-sig")
        reader = list(csv.reader(io.StringIO(body)))
        headers = reader[0]
        self.assertEqual(
            headers,
            [
                "Product Name",
                "SKU",
                "Category",
                "Size",
                "Color",
                "Price",
                "Currency",
                "Quantity",
                "Stock Value",
                "Stock Status",
                "Low Stock Threshold",
                "Export Date",
            ],
        )
        # Only the 2 out_of_stock variants exported
        data_rows = reader[1:]
        self.assertEqual(len(data_rows), 2)

        # Verify CSV injection neutralization on product name and SKU
        scarf_row = next(r for r in data_rows if "Silk Scarf" in r[0])
        self.assertTrue(scarf_row[0].startswith("'="), f"Formula product name must be neutralized: {scarf_row[0]}")
        self.assertTrue(scarf_row[1].startswith("'+"), f"Formula SKU must be neutralized: {scarf_row[1]}")
        self.assertEqual(scarf_row[6], "PHP")
        self.assertEqual(scarf_row[7], "0")
        self.assertEqual(scarf_row[8], "0.00")
        self.assertEqual(scarf_row[9], "Out of stock")
        self.assertEqual(scarf_row[10], "10")
        self.assertTrue(len(scarf_row[11]) >= 10, "Export Date must be populated")

    def test_query_efficiency_no_n_plus_one(self):
        self.client.force_authenticate(user=self.staff)
        # Add another product with multiple variants
        extra = Product.objects.create(
            name="Linen Shirt",
            slug="linen-shirt",
            base_price=Decimal("1000.00"),
            category=self.cat_outerwear,
        )
        for sz in (self.size_s, self.size_m, self.size_l):
            ProductVariant.objects.create(
                product=extra,
                sku=f"LIN-{sz.name}",
                color=self.color_black,
                size=sz,
                stock=12,
            )

        with self.assertNumQueries(2):
            # 1 query for StoreSettings.get_solo(), 1 query for joined ProductVariant + aggregates
            res = self.client.get("/api/admin/inventory/")
            self.assertEqual(res.status_code, status.HTTP_200_OK)
            self.assertEqual(len(res.data), 8)

        with self.assertNumQueries(4):
            # StoreSettings + Product.count() + ProductVariant aggregate + Product stock rollup
            res_analytics = self.client.get("/api/admin/inventory/analytics/")
            self.assertEqual(res_analytics.status_code, status.HTTP_200_OK)

    def test_stock_update_preserves_back_in_stock_notification(self):
        BackInStockSubscription.objects.create(
            email="waiter@studio.test",
            product=self.knit,
            variant=self.v_knit_iv_l,
            status=BackInStockSubscription.STATUS_ACTIVE,
        )
        self.client.force_authenticate(user=self.staff)
        res = self.client.patch(
            f"/api/admin/inventory/{self.v_knit_iv_l.id}/",
            {"stock": 12},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["stock"], 12)
        self.assertEqual(res.data["notified_count"], 1)
