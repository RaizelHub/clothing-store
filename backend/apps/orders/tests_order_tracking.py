from decimal import Decimal
from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import Category, Color, Product, ProductVariant, Size, StoreSettings
from apps.orders.models import Order, OrderItem

User = get_user_model()


class OrderTrackingAndStatusTimelineTests(APITestCase):
    def setUp(self):
        StoreSettings.objects.update_or_create(
            pk=1,
            defaults={"store_name": "Studio", "currency": "USD", "tax_rate": Decimal("0.08")},
        )
        self.category = Category.objects.create(name="Outerwear", slug="outerwear")
        self.color = Color.objects.create(name="Graphite", hex="#222222")
        self.size = Size.objects.create(name="L", sort_order=4)

        self.product = Product.objects.create(
            name="Tailored Trench Coat",
            slug="tailored-trench-coat",
            base_price=Decimal("350.00"),
            category=self.category,
        )
        self.variant = ProductVariant.objects.create(
            product=self.product,
            sku="TTC-GRP-L",
            color=self.color,
            size=self.size,
            stock=15,
        )

        # Users
        self.customer1 = User.objects.create_user(
            email="customer1@example.com",
            password="securepassword123",
            first_name="Alice",
            last_name="Vane",
        )
        self.customer2 = User.objects.create_user(
            email="customer2@example.com",
            password="securepassword123",
            first_name="Bob",
            last_name="Stone",
        )
        self.staff_user = User.objects.create_user(
            email="atelier.manager@studio.com",
            password="securepassword123",
            first_name="Admin",
            last_name="Studio",
            is_staff=True,
        )

        # Create Order for Customer 1
        self.order = Order.objects.create(
            order_number="ST-991001",
            user=self.customer1,
            customer_email="customer1@example.com",
            customer_name="Alice Vane",
            status=Order.STATUS_PENDING,
            payment_status="pending",
            subtotal=Decimal("350.00"),
            shipping=Decimal("0.00"),
            tax=Decimal("28.00"),
            total=Decimal("378.00"),
            shipping_address={
                "recipient": "Alice Vane",
                "line1": "10 Regent Street",
                "city": "London",
                "postal_code": "SW1Y 4PE",
                "country": "United Kingdom",
                "phone": "+442079460912",
            },
            timeline=[
                {"status": "pending", "at": "2026-11-28T09:00:00Z", "note": "Order submitted via web checkout"}
            ],
            is_stock_deducted=False,
        )
        OrderItem.objects.create(
            order=self.order,
            product=self.product,
            product_name="Tailored Trench Coat",
            sku="TTC-GRP-L",
            color_name="Graphite",
            size_name="L",
            unit_price=Decimal("350.00"),
            quantity=1,
        )

    def test_customer_order_detail_includes_timeline_and_carrier(self):
        """Customer fetching their own order receives full timeline and shipping data."""
        self.client.force_authenticate(user=self.customer1)
        res = self.client.get(f"/api/orders/{self.order.order_number}/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.data
        self.assertEqual(data["order_number"], "ST-991001")
        self.assertEqual(data["status"], "pending")
        self.assertIn("timeline", data)
        self.assertEqual(len(data["timeline"]), 1)
        self.assertEqual(data["timeline"][0]["status"], "pending")
        self.assertEqual(data["timeline"][0]["note"], "Order submitted via web checkout")
        self.assertIn("tracking_number", data)
        self.assertIn("carrier", data)

    def test_customer_cannot_access_other_customer_order(self):
        """Customer B cannot view Customer A's order (returns 404 to avoid ID disclosure)."""
        self.client.force_authenticate(user=self.customer2)
        res = self.client.get(f"/api/orders/{self.order.order_number}/")
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)

    def test_unauthenticated_order_access_rejected(self):
        """Anonymous requests to order detail are rejected with 401 Unauthorized."""
        res = self.client.get(f"/api/orders/{self.order.order_number}/")
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_valid_order_status_transitions_by_admin(self):
        """Staff can transition order along valid fulfillment path: pending -> paid -> processing -> shipped -> delivered."""
        self.client.force_authenticate(user=self.staff_user)

        # 1. Pending -> Paid (with required audit note)
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {"status": "paid", "note": "Payment verified via direct wire settlement"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["status"], "paid")
        self.assertEqual(res.data["payment_status"], "paid")
        self.assertTrue(res.data["is_stock_deducted"])

        # 2. Paid -> Processing
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {"status": "processing", "note": "Item tailored and packaged in garment bag"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["status"], "processing")

        # 3. Processing -> Shipped (with carrier and waybill)
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {
                "status": "shipped",
                "carrier": "DHL Express",
                "tracking_number": "DHL-98421448",
                "note": "Dispatched with courier van #14",
            },
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["status"], "shipped")
        self.assertEqual(res.data["carrier"], "DHL Express")
        self.assertEqual(res.data["tracking_number"], "DHL-98421448")

        # 4. Shipped -> Delivered
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {"status": "delivered", "note": "Signed by recipient at door"},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["status"], "delivered")

        # Verify full timeline progression
        self.order.refresh_from_db()
        self.assertEqual(len(self.order.timeline), 5)  # initial pending + 4 transitions
        statuses_in_timeline = [t["status"] for t in self.order.timeline]
        self.assertEqual(statuses_in_timeline, ["pending", "paid", "processing", "shipped", "delivered"])

    def test_invalid_order_status_transitions_rejected(self):
        """Invalid or backward status transitions raise 400 Bad Request."""
        self.client.force_authenticate(user=self.staff_user)

        # Pending cannot jump directly to shipped
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {"status": "shipped"},
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Cannot transition order", str(res.data))

        # Marking as paid without an auditable note is rejected
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {"status": "paid", "note": ""},
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("note", res.data)

        # Cancel the order
        self.order.status = Order.STATUS_CANCELLED
        self.order.save()

        # Terminal state: Cancelled cannot transition to shipped or delivered
        res = self.client.patch(
            f"/api/admin/orders/{self.order.order_number}/",
            {"status": "shipped"},
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_customer_cancellation_rules(self):
        """Customers can cancel pending and paid orders, but cannot cancel orders in processing, shipped, or delivered."""
        self.client.force_authenticate(user=self.customer1)

        # 1. Customer can cancel pending order
        res = self.client.post(f"/api/orders/{self.order.order_number}/cancel/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["status"], "cancelled")

        # 2. Cannot cancel already cancelled order
        res = self.client.post(f"/api/orders/{self.order.order_number}/cancel/")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

        # 3. Create shipped order and verify customer cannot cancel
        shipped_order = Order.objects.create(
            order_number="ST-991002",
            user=self.customer1,
            customer_email="customer1@example.com",
            customer_name="Alice Vane",
            status=Order.STATUS_SHIPPED,
            subtotal=Decimal("350.00"),
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
            total=Decimal("350.00"),
            shipping_address={"recipient": "Alice Vane"},
        )
        res = self.client.post(f"/api/orders/{shipped_order.order_number}/cancel/")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Only pending or paid orders can be cancelled", str(res.data))
