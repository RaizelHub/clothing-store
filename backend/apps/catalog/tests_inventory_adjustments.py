from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import (
    BackInStockSubscription,
    Category,
    Color,
    InventoryAdjustment,
    Product,
    ProductVariant,
    Size,
    StoreSettings,
)

User = get_user_model()


class InventoryAdjustmentAndConcurrencyTests(APITestCase):
    def setUp(self):
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={
                "store_name": "Studio",
                "currency": "PHP",
                "low_stock_threshold": 10,
            },
        )
        self.category = Category.objects.create(name="Outerwear", slug="outerwear")
        self.color = Color.objects.create(name="Onyx", hex="#111111")
        self.size_m = Size.objects.create(name="M", sort_order=1)
        self.size_l = Size.objects.create(name="L", sort_order=2)

        self.product = Product.objects.create(
            name="Tailored Trench",
            slug="tailored-trench",
            base_price=Decimal("4500.00"),
            category=self.category,
        )
        self.v_m = ProductVariant.objects.create(
            product=self.product,
            sku="TRENCH-ONX-M",
            color=self.color,
            size=self.size_m,
            stock=8,
        )
        self.v_l = ProductVariant.objects.create(
            product=self.product,
            sku="TRENCH-ONX-L",
            color=self.color,
            size=self.size_l,
            stock=0,
        )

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

    def test_permissions_for_adjustments_and_stock_updates(self):
        # Anonymous -> 401
        self.assertEqual(
            self.client.get("/api/admin/inventory/adjustments/").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            self.client.patch(f"/api/admin/inventory/{self.v_m.id}/", {"stock": 5}, format="json").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

        # Customer -> 403
        self.client.force_authenticate(user=self.customer)
        self.assertEqual(
            self.client.get("/api/admin/inventory/adjustments/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.patch(f"/api/admin/inventory/{self.v_m.id}/", {"stock": 5}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.v_m.refresh_from_db()
        self.assertEqual(self.v_m.stock, 8)
        self.assertEqual(InventoryAdjustment.objects.count(), 0)

        # Staff -> 200
        self.client.force_authenticate(user=self.staff)
        self.assertEqual(
            self.client.get("/api/admin/inventory/adjustments/").status_code,
            status.HTTP_200_OK,
        )

    def test_stock_adjustment_records_complete_audit_trail(self):
        self.client.force_authenticate(user=self.staff)
        res = self.client.patch(
            f"/api/admin/inventory/{self.v_m.id}/",
            {
                "stock": 14,
                "expected_stock": 8,
                "reason": InventoryAdjustment.REASON_RESTOCK,
                "note": "PO-2026-014 received at warehouse",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["stock"], 14)
        self.assertEqual(res.data["previous_stock"], 8)
        self.assertIsNotNone(res.data["adjustment"])

        adj = InventoryAdjustment.objects.get(pk=res.data["adjustment"]["id"])
        self.assertEqual(adj.variant_id, self.v_m.id)
        self.assertEqual(adj.previous_quantity, 8)
        self.assertEqual(adj.new_quantity, 14)
        self.assertEqual(adj.delta, 6)
        self.assertEqual(adj.reason, InventoryAdjustment.REASON_RESTOCK)
        self.assertEqual(adj.note, "PO-2026-014 received at warehouse")
        self.assertEqual(adj.adjusted_by_id, self.staff.id)
        self.assertIsNotNone(adj.created_at)

    def test_invalid_stock_and_reason_rejected_without_audit_entry(self):
        self.client.force_authenticate(user=self.staff)
        for bad_stock in (-1, -100, 3.5, True, False, "abc", None):
            with self.subTest(stock=bad_stock):
                res = self.client.patch(
                    f"/api/admin/inventory/{self.v_m.id}/",
                    {"stock": bad_stock},
                    format="json",
                )
                self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertIn("stock", res.data)

        # Invalid reason
        res_bad_reason = self.client.patch(
            f"/api/admin/inventory/{self.v_m.id}/",
            {"stock": 10, "reason": "made_up_reason"},
            format="json",
        )
        self.assertEqual(res_bad_reason.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("reason", res_bad_reason.data)

        self.v_m.refresh_from_db()
        self.assertEqual(self.v_m.stock, 8)
        self.assertEqual(InventoryAdjustment.objects.count(), 0)

    def test_noop_adjustment_does_not_create_audit_record(self):
        self.client.force_authenticate(user=self.staff)
        res = self.client.patch(
            f"/api/admin/inventory/{self.v_m.id}/",
            {"stock": 8, "reason": InventoryAdjustment.REASON_CORRECTION},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["stock"], 8)
        self.assertIsNone(res.data["adjustment"])
        self.assertEqual(InventoryAdjustment.objects.count(), 0)

    def test_concurrent_update_conflict_returns_409(self):
        self.client.force_authenticate(user=self.staff)
        # Simulate another admin/order reducing stock from 8 to 3 after this admin loaded the page
        ProductVariant.objects.filter(pk=self.v_m.pk).update(stock=3)

        res = self.client.patch(
            f"/api/admin/inventory/{self.v_m.id}/",
            {
                "stock": 20,
                "expected_stock": 8,
                "reason": InventoryAdjustment.REASON_RESTOCK,
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(res.data["current_stock"], 3)

        # Stock must remain 3 and no audit record written
        self.v_m.refresh_from_db()
        self.assertEqual(self.v_m.stock, 3)
        self.assertEqual(InventoryAdjustment.objects.count(), 0)

    def test_restock_adjustment_triggers_back_in_stock_notification(self):
        BackInStockSubscription.objects.create(
            email="waiter@studio.test",
            product=self.product,
            variant=self.v_l,
            status=BackInStockSubscription.STATUS_ACTIVE,
        )
        self.client.force_authenticate(user=self.staff)
        res = self.client.patch(
            f"/api/admin/inventory/{self.v_l.id}/",
            {
                "stock": 5,
                "expected_stock": 0,
                "reason": InventoryAdjustment.REASON_RESTOCK,
                "note": "Replenishment batch",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["stock"], 5)
        self.assertEqual(res.data["notified_count"], 1)
        self.assertEqual(InventoryAdjustment.objects.count(), 1)

    def test_list_adjustments_filtering_and_query_efficiency(self):
        self.client.force_authenticate(user=self.staff)
        self.client.patch(
            f"/api/admin/inventory/{self.v_m.id}/",
            {"stock": 12, "reason": InventoryAdjustment.REASON_RESTOCK, "note": "Supplier A"},
            format="json",
        )
        self.client.patch(
            f"/api/admin/inventory/{self.v_m.id}/",
            {"stock": 10, "reason": InventoryAdjustment.REASON_DAMAGE, "note": "Torn seam"},
            format="json",
        )
        self.client.patch(
            f"/api/admin/inventory/{self.v_l.id}/",
            {"stock": 4, "reason": InventoryAdjustment.REASON_RETURN, "note": "Customer exchange"},
            format="json",
        )

        # Unfiltered list is newest-first
        with self.assertNumQueries(1):
            res_all = self.client.get("/api/admin/inventory/adjustments/")
            self.assertEqual(res_all.status_code, status.HTTP_200_OK)
            self.assertEqual(len(res_all.data), 3)
            self.assertEqual(res_all.data[0]["reason"], InventoryAdjustment.REASON_RETURN)
            self.assertEqual(res_all.data[0]["adjusted_by_email"], self.staff.email)
            self.assertEqual(res_all.data[0]["sku"], "TRENCH-ONX-L")
            self.assertEqual(res_all.data[0]["delta"], 4)

        # Filter by reason
        res_dmg = self.client.get("/api/admin/inventory/adjustments/?reason=damage")
        self.assertEqual(len(res_dmg.data), 1)
        self.assertEqual(res_dmg.data[0]["note"], "Torn seam")
        self.assertEqual(res_dmg.data[0]["delta"], -2)

        # Filter by variant_id
        res_var = self.client.get(f"/api/admin/inventory/adjustments/?variant_id={self.v_m.id}")
        self.assertEqual(len(res_var.data), 2)

        # Search by note / sku / admin email
        res_q = self.client.get("/api/admin/inventory/adjustments/?q=Supplier")
        self.assertEqual(len(res_q.data), 1)
        self.assertEqual(res_q.data[0]["reason"], InventoryAdjustment.REASON_RESTOCK)
