from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.utils import timezone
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
from apps.orders.models import Order, OrderItem

User = get_user_model()


class InventoryMovementHistoryTests(APITestCase):
    def setUp(self):
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={
                "store_name": "Studio",
                "currency": "PHP",
                "tax_rate": Decimal("0.08"),
                "shipping_flat_rate": Decimal("100.00"),
                "free_shipping_threshold": Decimal("5000.00"),
                "low_stock_threshold": 10,
            },
        )
        self.cat = Category.objects.create(name="Outerwear", slug="outerwear")
        self.color = Color.objects.create(name="Onyx", hex="#111111")
        self.size_m = Size.objects.create(name="M", sort_order=1)
        self.size_l = Size.objects.create(name="L", sort_order=2)

        self.coat = Product.objects.create(
            name="Wool Coat",
            slug="wool-coat",
            base_price=Decimal("3000.00"),
            category=self.cat,
        )
        self.tee = Product.objects.create(
            name="Heavy Tee",
            slug="heavy-tee",
            base_price=Decimal("900.00"),
            category=self.cat,
        )
        self.v_coat = ProductVariant.objects.create(
            product=self.coat,
            sku="COAT-ONX-M",
            color=self.color,
            size=self.size_m,
            stock=10,
        )
        self.v_tee = ProductVariant.objects.create(
            product=self.tee,
            sku="TEE-ONX-L",
            color=self.color,
            size=self.size_l,
            stock=5,
        )

        self.customer = User.objects.create_user(
            email="buyer@studio.test",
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

    def _checkout_payload(self):
        return {
            "customer_email": self.customer.email,
            "customer_name": "Elena Marino",
            "shipping_address": {
                "recipient": "Elena Marino",
                "line1": "123 Ayala Ave",
                "city": "Makati",
                "postal_code": "1200",
                "country": "Philippines",
            },
            "shipping_method": "standard",
            "payment": {"provider": "mock", "number": "4242424242424242"},
        }

    def test_permissions_enforced_on_movements_endpoint(self):
        res_anon = self.client.get("/api/admin/inventory/movements/")
        self.assertEqual(res_anon.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.customer)
        res_cust = self.client.get("/api/admin/inventory/movements/")
        self.assertEqual(res_cust.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.staff)
        res_staff = self.client.get("/api/admin/inventory/movements/")
        self.assertEqual(res_staff.status_code, status.HTTP_200_OK)

    def test_purchase_and_cancellation_record_unique_movements(self):
        # Customer adds 3 coats and checks out
        self.client.force_authenticate(user=self.customer)
        self.client.post("/api/cart/items/", {"variant_id": self.v_coat.id, "quantity": 3}, format="json")
        res_order = self.client.post("/api/checkout/place-order/", self._checkout_payload(), format="json")
        self.assertEqual(res_order.status_code, status.HTTP_201_CREATED)
        order_number = res_order.data["order_number"]

        self.v_coat.refresh_from_db()
        self.assertEqual(self.v_coat.stock, 7)

        purchase_mov = InventoryAdjustment.objects.filter(
            variant=self.v_coat,
            movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
        ).first()
        self.assertIsNotNone(purchase_mov)
        self.assertEqual(purchase_mov.previous_quantity, 10)
        self.assertEqual(purchase_mov.new_quantity, 7)
        self.assertEqual(purchase_mov.delta, -3)
        self.assertEqual(purchase_mov.order_number, order_number)
        self.assertEqual(purchase_mov.adjusted_by_id, self.customer.id)

        # Customer cancels order -> stock restored and cancellation movement recorded
        res_cancel = self.client.post(f"/api/orders/{order_number}/cancel/", {}, format="json")
        self.assertEqual(res_cancel.status_code, status.HTTP_200_OK)
        self.v_coat.refresh_from_db()
        self.assertEqual(self.v_coat.stock, 10)

        cancel_mov = InventoryAdjustment.objects.filter(
            variant=self.v_coat,
            movement_type=InventoryAdjustment.MOVEMENT_CANCELLATION,
        ).first()
        self.assertIsNotNone(cancel_mov)
        self.assertEqual(cancel_mov.previous_quantity, 7)
        self.assertEqual(cancel_mov.new_quantity, 10)
        self.assertEqual(cancel_mov.delta, 3)
        self.assertEqual(cancel_mov.order_number, order_number)

        # Re-cancelling fails and must not create duplicate movement
        res_cancel_again = self.client.post(f"/api/orders/{order_number}/cancel/", {}, format="json")
        self.assertEqual(res_cancel_again.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(
            InventoryAdjustment.objects.filter(
                variant=self.v_coat,
                movement_type=InventoryAdjustment.MOVEMENT_CANCELLATION,
            ).count(),
            1,
        )

    def test_insufficient_inventory_creates_no_movement_record(self):
        self.client.force_authenticate(user=self.customer)
        self.client.post("/api/cart/items/", {"variant_id": self.v_tee.id, "quantity": 4}, format="json")
        ProductVariant.objects.filter(pk=self.v_tee.pk).update(stock=1)

        res = self.client.post("/api/checkout/place-order/", self._checkout_payload(), format="json")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(InventoryAdjustment.objects.count(), 0)
        self.v_tee.refresh_from_db()
        self.assertEqual(self.v_tee.stock, 1)

    def test_restock_and_manual_adjustment_movement_types(self):
        self.client.force_authenticate(user=self.staff)
        res_restock = self.client.patch(
            f"/api/admin/inventory/{self.v_coat.id}/",
            {"stock": 18, "reason": "restock", "note": "Batch #99"},
            format="json",
        )
        self.assertEqual(res_restock.status_code, status.HTTP_200_OK)
        m1 = InventoryAdjustment.objects.get(pk=res_restock.data["adjustment"]["id"])
        self.assertEqual(m1.movement_type, InventoryAdjustment.MOVEMENT_RESTOCK)

        res_adj = self.client.patch(
            f"/api/admin/inventory/{self.v_tee.id}/",
            {"stock": 3, "reason": "damage", "note": "Water stain"},
            format="json",
        )
        self.assertEqual(res_adj.status_code, status.HTTP_200_OK)
        m2 = InventoryAdjustment.objects.get(pk=res_adj.data["adjustment"]["id"])
        self.assertEqual(m2.movement_type, InventoryAdjustment.MOVEMENT_ADJUSTMENT)

    def test_duplicate_reference_key_prevented_by_service(self):
        from apps.catalog.inventory_service import record_inventory_movement

        first = record_inventory_movement(
            variant=self.v_coat,
            previous_quantity=10,
            new_quantity=8,
            movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
            reason=InventoryAdjustment.REASON_CORRECTION,
            order_number="ORD-TEST-1",
            reference_key="order:ORD-TEST-1:purchase:coat",
            actor=self.customer,
        )
        dup = record_inventory_movement(
            variant=self.v_coat,
            previous_quantity=10,
            new_quantity=8,
            movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
            reason=InventoryAdjustment.REASON_CORRECTION,
            order_number="ORD-TEST-1",
            reference_key="order:ORD-TEST-1:purchase:coat",
            actor=self.customer,
        )
        self.assertIsNotNone(first)
        self.assertIsNone(dup)
        self.assertEqual(
            InventoryAdjustment.objects.filter(reference_key="order:ORD-TEST-1:purchase:coat").count(),
            1,
        )

    def test_movements_filtering_by_product_type_date_and_pagination(self):
        now = timezone.now()
        m_old = InventoryAdjustment.objects.create(
            variant=self.v_coat,
            previous_quantity=5,
            new_quantity=10,
            movement_type=InventoryAdjustment.MOVEMENT_RESTOCK,
            reason=InventoryAdjustment.REASON_RESTOCK,
            adjusted_by=self.staff,
        )
        InventoryAdjustment.objects.filter(pk=m_old.pk).update(created_at=now - timedelta(days=15))

        InventoryAdjustment.objects.create(
            variant=self.v_coat,
            previous_quantity=10,
            new_quantity=8,
            movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
            reason=InventoryAdjustment.REASON_ORDER_PURCHASE,
            order_number="ORD-1001",
            adjusted_by=self.customer,
        )
        InventoryAdjustment.objects.create(
            variant=self.v_tee,
            previous_quantity=5,
            new_quantity=3,
            movement_type=InventoryAdjustment.MOVEMENT_ADJUSTMENT,
            reason=InventoryAdjustment.REASON_DAMAGE,
            adjusted_by=self.staff,
        )

        self.client.force_authenticate(user=self.staff)

        # Product filter
        res_prod = self.client.get(f"/api/admin/inventory/movements/?product={self.coat.id}")
        self.assertEqual(res_prod.status_code, status.HTTP_200_OK)
        self.assertEqual(res_prod.data["count"], 2)

        # Movement type filter
        res_type = self.client.get("/api/admin/inventory/movements/?movement_type=purchase")
        self.assertEqual(res_type.data["count"], 1)
        self.assertEqual(res_type.data["results"][0]["order_number"], "ORD-1001")

        # Date range filter (last 7 days excludes m_old)
        date_from = (now - timedelta(days=7)).strftime("%Y-%m-%d")
        date_to = now.strftime("%Y-%m-%d")
        res_date = self.client.get(f"/api/admin/inventory/movements/?date_from={date_from}&date_to={date_to}")
        self.assertEqual(res_date.data["count"], 2)

        # Pagination
        res_page = self.client.get("/api/admin/inventory/movements/?page=1&page_size=2")
        self.assertEqual(res_page.data["count"], 3)
        self.assertEqual(res_page.data["num_pages"], 2)
        self.assertEqual(len(res_page.data["results"]), 2)
        self.assertTrue(res_page.data["has_next"])
