from decimal import Decimal

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.catalog.models import Category, Color, Product, ProductVariant, Review, Size
from apps.orders.models import Order, OrderItem

User = get_user_model()


class VerifiedProductReviewsTests(APITestCase):
    def setUp(self):
        self.category = Category.objects.create(name="Outerwear", slug="outerwear")
        self.color = Color.objects.create(name="Onyx", hex="#111111")
        self.size = Size.objects.create(name="M", sort_order=2)

        self.product = Product.objects.create(
            name="Cashmere Overcoat",
            slug="cashmere-overcoat",
            base_price=Decimal("9500.00"),
            category=self.category,
        )
        self.other_product = Product.objects.create(
            name="Merino Scarf",
            slug="merino-scarf",
            base_price=Decimal("2200.00"),
            category=self.category,
        )
        self.variant = ProductVariant.objects.create(
            product=self.product, sku="CO-ONX-M", color=self.color, size=self.size, stock=10
        )

        self.buyer = User.objects.create_user(
            email="elena@example.com",
            password="password123",
            first_name="Elena",
            last_name="Marino",
        )
        self.non_buyer = User.objects.create_user(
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

    def _create_order_for(self, user, product, order_status: str, payment_status: str = "paid", order_num: str = "ST-7001"):
        order = Order.objects.create(
            order_number=order_num,
            user=user,
            customer_email=user.email,
            customer_name=f"{user.first_name} {user.last_name}",
            status=order_status,
            payment_status=payment_status,
            subtotal=product.base_price,
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
            total=product.base_price,
            shipping_address={"recipient": user.first_name},
        )
        OrderItem.objects.create(
            order=order,
            product=product,
            product_name=product.name,
            sku=f"{product.slug.upper()}-M",
            color_name="Onyx",
            size_name="M",
            unit_price=product.base_price,
            quantity=1,
        )
        return order

    def test_valid_submission_privacy_and_validation_rules(self):
        """Valid submissions save as pending with privacy-safe display names; invalid ratings/comments return 400."""
        self.client.force_authenticate(user=self.non_buyer)

        # Invalid ratings
        for bad_rating in (0, 6, "five", None):
            res = self.client.post(
                f"/api/products/{self.product.slug}/reviews/",
                {"rating": bad_rating, "comment": "Valid comment text."},
                format="json",
            )
            self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

        # Empty / too short / too long comments
        for bad_comment in ("", "   ", "ok", "x" * 1001):
            res = self.client.post(
                f"/api/products/{self.product.slug}/reviews/",
                {"rating": 5, "comment": bad_comment},
                format="json",
            )
            self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

        # Valid submission
        res = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {"rating": 4, "comment": "Clean silhouette and structured shoulders."},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data["status"], "pending")
        self.assertEqual(res.data["user_name"], "Jonas F.")
        self.assertFalse(res.data["verified_purchase"])
        self.assertNotIn("jonas@example.com", str(res.data))

        # Pending review is NOT visible in public approved reviews or average_rating
        self.client.force_authenticate(user=None)
        detail = self.client.get(f"/api/products/{self.product.slug}/")
        self.assertEqual(detail.data["review_count"], 0)
        self.assertIsNone(detail.data["average_rating"])
        self.assertEqual(detail.data["reviews"], [])

    def test_duplicate_review_prevented_per_product(self):
        """Same user cannot submit two reviews for the same product, but can review different products."""
        self.client.force_authenticate(user=self.buyer)

        res1 = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {"rating": 5, "comment": "Luxurious cashmere handfeel."},
            format="json",
        )
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)

        res_dup = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {"rating": 3, "comment": "Trying to submit twice."},
            format="json",
        )
        self.assertEqual(res_dup.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Review.objects.filter(product=self.product, user=self.buyer).count(), 1)

        # Different product succeeds
        res_other = self.client.post(
            f"/api/products/{self.other_product.slug}/reviews/",
            {"rating": 5, "comment": "Soft merino weave."},
            format="json",
        )
        self.assertEqual(res_other.status_code, status.HTTP_201_CREATED)

    def test_verified_purchase_validation_and_anti_spoofing(self):
        """
        Verified badge is strictly server-derived from valid paid/fulfilled orders owned by the reviewer.
        Forged client flags and pending/cancelled/other-user orders must not grant verified_purchase.
        """
        # 1. Non-purchaser tries to spoof verified_purchase=True and status=approved
        self.client.force_authenticate(user=self.non_buyer)
        res_spoof = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {
                "rating": 5,
                "comment": "Spoofing verified status.",
                "verified_purchase": True,
                "status": "approved",
            },
            format="json",
        )
        self.assertEqual(res_spoof.status_code, status.HTTP_201_CREATED)
        self.assertFalse(res_spoof.data["verified_purchase"])
        self.assertEqual(res_spoof.data["status"], "pending")

        # 2. Buyer with only pending / cancelled orders still does NOT receive verified badge
        self._create_order_for(self.buyer, self.product, Order.STATUS_PENDING, payment_status="pending", order_num="ST-7001")
        self._create_order_for(self.buyer, self.product, Order.STATUS_CANCELLED, payment_status="cancelled", order_num="ST-7002")

        self.client.force_authenticate(user=self.buyer)
        res_unpaid = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {"rating": 5, "comment": "Ordered but unpaid/cancelled."},
            format="json",
        )
        self.assertEqual(res_unpaid.status_code, status.HTTP_201_CREATED)
        self.assertFalse(res_unpaid.data["verified_purchase"])

        # 3. Buyer now has a delivered paid order -> editing or reviewing gets verified_purchase=True
        paid_order = self._create_order_for(self.buyer, self.product, Order.STATUS_DELIVERED, payment_status="paid", order_num="ST-7003")
        res_edit = self.client.patch(
            f"/api/reviews/{res_unpaid.data['id']}/",
            {"comment": "Updated after receiving parcel!"},
            format="json",
        )
        self.assertEqual(res_edit.status_code, status.HTTP_200_OK)
        self.assertTrue(res_edit.data["verified_purchase"])
        review_obj = Review.objects.get(pk=res_edit.data["id"])
        self.assertEqual(review_obj.verified_order_id, paid_order.id)

    def test_ownership_protection_for_edit_and_delete(self):
        """Customers can edit/delete only their own reviews; editing resets status to pending."""
        self.client.force_authenticate(user=self.buyer)
        res_create = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {"rating": 5, "comment": "Initial review text."},
            format="json",
        )
        review_id = res_create.data["id"]

        # Approve as staff first
        self.client.force_authenticate(user=self.staff)
        self.client.patch(f"/api/admin/reviews/{review_id}/", {"status": "approved"}, format="json")

        # Non-owner cannot edit or delete
        self.client.force_authenticate(user=self.non_buyer)
        self.assertEqual(
            self.client.patch(f"/api/reviews/{review_id}/", {"comment": "Hacked"}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(self.client.delete(f"/api/reviews/{review_id}/").status_code, status.HTTP_403_FORBIDDEN)

        # Owner edits review -> resets to pending and strips forged status
        self.client.force_authenticate(user=self.buyer)
        res_edit = self.client.patch(
            f"/api/reviews/{review_id}/",
            {"rating": 4, "comment": "Edited review text.", "status": "approved"},
            format="json",
        )
        self.assertEqual(res_edit.status_code, status.HTTP_200_OK)
        self.assertEqual(res_edit.data["rating"], 4)
        self.assertEqual(res_edit.data["status"], "pending")

        # Owner deletes review -> 204
        res_del = self.client.delete(f"/api/reviews/{review_id}/")
        self.assertEqual(res_del.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Review.objects.filter(pk=review_id).exists())

    def test_admin_moderation_controls_and_permission_enforcement(self):
        """Only staff can approve/reject/hide reviews; customers cannot self-approve."""
        self.client.force_authenticate(user=self.buyer)
        res_create = self.client.post(
            f"/api/products/{self.product.slug}/reviews/",
            {"rating": 2, "comment": "Runs tight at the sleeve."},
            format="json",
        )
        review_id = res_create.data["id"]

        # Customer cannot self-approve
        res_self = self.client.patch(f"/api/admin/reviews/{review_id}/", {"status": "approved"}, format="json")
        self.assertEqual(res_self.status_code, status.HTTP_403_FORBIDDEN)

        # Staff rejects with moderation note
        self.client.force_authenticate(user=self.staff)
        res_reject = self.client.patch(
            f"/api/admin/reviews/{review_id}/",
            {"status": "rejected", "moderation_note": "Contains off-topic link"},
            format="json",
        )
        self.assertEqual(res_reject.status_code, status.HTTP_200_OK)
        self.assertEqual(res_reject.data["status"], "rejected")
        self.assertEqual(res_reject.data["moderation_note"], "Contains off-topic link")

        # Staff approves then hides
        self.client.patch(f"/api/admin/reviews/{review_id}/", {"status": "approved"}, format="json")
        self.client.patch(f"/api/admin/reviews/{review_id}/", {"status": "hidden"}, format="json")
        detail = self.client.get(f"/api/products/{self.product.slug}/")
        self.assertEqual(detail.data["review_count"], 0)

    def test_rating_calculations_distribution_and_pagination(self):
        """Only approved reviews count toward average_rating, review_count, distribution, and paginated responses."""
        ratings = [5, 5, 5, 4, 4, 3]  # sum = 26, count = 6, avg = 4.3
        for idx, r in enumerate(ratings):
            u = User.objects.create_user(email=f"rev{idx}@example.com", password="password123", first_name=f"User{idx}")
            Review.objects.create(
                product=self.product,
                user=u,
                user_name=f"User{idx}",
                rating=r,
                comment=f"Review body number {idx}",
                status=Review.STATUS_APPROVED,
                verified_purchase=(idx % 2 == 0),
            )

        # Non-approved reviews that MUST be excluded from calculations
        for st in (Review.STATUS_PENDING, Review.STATUS_REJECTED, Review.STATUS_HIDDEN):
            Review.objects.create(
                product=self.product,
                user=None,
                user_name="Excluded",
                rating=1,
                comment=f"Excluded {st}",
                status=st,
            )

        res_p1 = self.client.get(f"/api/products/{self.product.slug}/reviews/?page=1&page_size=5")
        self.assertEqual(res_p1.status_code, status.HTTP_200_OK)
        self.assertEqual(res_p1.data["review_count"], 6)
        self.assertEqual(res_p1.data["average_rating"], 4.3)
        self.assertEqual(res_p1.data["rating_distribution"], {"5": 3, "4": 2, "3": 1, "2": 0, "1": 0})
        self.assertEqual(len(res_p1.data["results"]), 5)
        self.assertEqual(res_p1.data["num_pages"], 2)

        res_p2 = self.client.get(f"/api/products/{self.product.slug}/reviews/?page=2&page_size=5")
        self.assertEqual(res_p2.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res_p2.data["results"]), 1)
