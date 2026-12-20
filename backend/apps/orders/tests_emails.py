from decimal import Decimal
from unittest.mock import patch

from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.catalog.models import Category, Color, Product, ProductVariant, Size
from apps.core.emails import (
    BaseEmailProvider,
    ConsoleEmailProvider,
    EmailMessage,
    MockEmailProvider,
    ResendEmailProvider,
    SmtpEmailProvider,
    build_account_verification_email,
    build_contact_acknowledgement_email,
    build_order_cancelled_email,
    build_order_confirmation_email,
    build_order_delivered_email,
    build_order_processing_email,
    build_order_shipped_email,
    build_password_reset_email,
    build_payment_receipt_email,
    dispatch_email_safely,
    get_email_provider,
)
from apps.orders.models import Cart, CartItem, Order, OrderItem


class TransactionalEmailTests(TestCase):
    def setUp(self):
        MockEmailProvider.reset_outbox()
        self.client = APIClient()

        self.category = Category.objects.create(name="Apparel", slug="apparel")
        self.color = Color.objects.create(name="Onyx", hex="#000000")
        self.size = Size.objects.create(name="M", sort_order=1)
        self.product = Product.objects.create(
            name="Tailored Wool Blazer",
            slug="tailored-wool-blazer",
            category=self.category,
            base_price=Decimal("4500.00"),
        )
        self.variant = ProductVariant.objects.create(
            product=self.product,
            color=self.color,
            size=self.size,
            sku="TWB-BLK-M",
            price_override=Decimal("4500.00"),
            stock=10,
        )
        self.customer = User.objects.create_user(
            email="client@example.ph",
            password="testpassword123",
            first_name="Camila",
            last_name="Reyes",
        )
        self.staff_user = User.objects.create_superuser(
            email="atelier.manager@studio.test",
            password="testpassword123",
            first_name="Admin",
            last_name="Staff",
        )

    def test_email_provider_factory(self):
        """Provider factory resolves mock, console, resend, and smtp cleanly."""
        mock_p = get_email_provider("mock")
        self.assertIsInstance(mock_p, MockEmailProvider)

        console_p = get_email_provider("console")
        self.assertIsInstance(console_p, ConsoleEmailProvider)

        resend_p = get_email_provider("resend")
        self.assertIsInstance(resend_p, ResendEmailProvider)

        smtp_p = get_email_provider("smtp")
        self.assertIsInstance(smtp_p, SmtpEmailProvider)

        django_p = get_email_provider("django")
        self.assertIsInstance(django_p, SmtpEmailProvider)

        fallback_p = get_email_provider("unknown_provider")
        self.assertIsInstance(fallback_p, MockEmailProvider)

    def test_template_builders_render_correctly(self):
        """All email templates format headers, amounts, metadata, and recipient content."""
        order = Order.objects.create(
            order_number="STU-99001",
            customer_email="camila@example.ph",
            customer_name="Camila Reyes",
            status=Order.STATUS_PAID,
            total=Decimal("4500.00"),
            subtotal=Decimal("4500.00"),
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
            discount=Decimal("0.00"),
            shipping_method="standard",
            shipping_address={
                "recipient": "Camila Reyes",
                "line1": "120 Legaspi Street",
                "city": "Makati",
                "postal_code": "1229",
                "country": "Philippines",
            },
        )
        OrderItem.objects.create(
            order=order,
            product=self.product,
            product_name=self.product.name,
            sku=self.variant.sku,
            color_name=self.color.name,
            size_name=self.size.name,
            unit_price=Decimal("4500.00"),
            quantity=1,
        )

        # 1. Order confirmation
        conf = build_order_confirmation_email(order)
        self.assertEqual(conf.to_email, "camila@example.ph")
        self.assertIn("STU-99001", conf.subject)
        self.assertIn("Tailored Wool Blazer", conf.html_body)
        self.assertIn("Onyx", conf.html_body)
        self.assertIn("120 Legaspi Street", conf.html_body)
        self.assertIn("/account/orders/STU-99001", conf.html_body)

        # 2. Payment receipt
        rec = build_payment_receipt_email(order, transaction_id="pay_tx_123", method_label="Visa Card")
        self.assertEqual(rec.to_email, "camila@example.ph")
        self.assertIn("Payment Receipt", rec.subject)
        self.assertIn("pay_tx_123", rec.html_body)
        self.assertIn("Visa Card", rec.html_body)

        # 3. Order processing (atelier preparation)
        proc = build_order_processing_email(order)
        self.assertEqual(proc.to_email, "camila@example.ph")
        self.assertIn("Atelier Preparation", proc.subject)
        self.assertIn("Tailored Wool Blazer", proc.html_body)

        # 4. Order shipped
        shipped = build_order_shipped_email(order, tracking_number="LBC99887766", carrier="LBC Express")
        self.assertEqual(shipped.to_email, "camila@example.ph")
        self.assertIn("Has Shipped", shipped.subject)
        self.assertIn("LBC99887766", shipped.html_body)
        self.assertIn("LBC Express", shipped.html_body)

        # 5. Order delivered
        deliv = build_order_delivered_email(order)
        self.assertEqual(deliv.to_email, "camila@example.ph")
        self.assertIn("Delivered", deliv.subject)
        self.assertIn("STU-99001", deliv.html_body)

        # 6. Order cancelled
        canc = build_order_cancelled_email(order, reason="Requested bespoke size adjustment")
        self.assertEqual(canc.to_email, "camila@example.ph")
        self.assertIn("Order Cancellation", canc.subject)
        self.assertIn("Requested bespoke size adjustment", canc.html_body)

        # 7. Password reset
        reset_mail = build_password_reset_email(self.customer, reset_url_or_token="token_xyz_998")
        self.assertEqual(reset_mail.to_email, "client@example.ph")
        self.assertIn("Reset Your Studio Atelier Password", reset_mail.subject)
        self.assertIn("token_xyz_998", reset_mail.html_body)

        # 8. Account verification
        verify_mail = build_account_verification_email(self.customer, verify_url_or_token="token_v_123")
        self.assertEqual(verify_mail.to_email, "client@example.ph")
        self.assertIn("Verify Your Studio Atelier Account", verify_mail.subject)
        self.assertIn("token_v_123", verify_mail.html_body)

        # 9. Contact acknowledgment
        ack = build_contact_acknowledgement_email("Camila", "camila@example.ph", "Sizing Advice", "Inquiry content")
        self.assertEqual(ack.to_email, "camila@example.ph")
        self.assertIn("Sizing Advice", ack.html_body)

    def test_checkout_dispatches_order_confirmation(self):
        """Placing an order triggers email dispatch to the buyer's email."""
        MockEmailProvider.reset_outbox()
        cart = Cart.objects.create(user=self.customer)
        CartItem.objects.create(cart=cart, variant=self.variant, quantity=1)

        self.client.force_authenticate(user=self.customer)
        res = self.client.post(
            "/api/checkout/place-order/",
            {
                "customer_email": "camila@example.ph",
                "customer_name": "Camila Reyes",
                "shipping_method": "standard",
                "shipping_address": {
                    "recipient": "Camila Reyes",
                    "line1": "Salcedo Village",
                    "city": "Makati",
                    "country": "PH",
                },
                "payment": {
                    "provider": "mock",
                    "method": "card",
                    "number": "4242 4242 4242 4242",
                },
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        # Verify MockEmailProvider received confirmation and receipt
        sent_emails = MockEmailProvider.outbox
        self.assertGreaterEqual(len(sent_emails), 1)
        recipients = [m["to"] for m in sent_emails]
        self.assertIn("camila@example.ph", recipients)

        conf_mail = next(m for m in sent_emails if m.get("metadata", {}).get("type") == "order_confirmation")
        self.assertIn("Order Confirmation", conf_mail["subject"])

    def test_admin_status_transitions_trigger_corresponding_emails(self):
        """Admin status transitions trigger processing, shipped, delivered, and cancelled emails."""
        order = Order.objects.create(
            order_number="STU-99003",
            customer_email="buyer@example.ph",
            customer_name="Buyer Client",
            status=Order.STATUS_PAID,
            total=Decimal("4500.00"),
            subtotal=Decimal("4500.00"),
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
        )
        self.client.force_authenticate(user=self.staff_user)

        # 1. Transition: PAID -> PROCESSING
        MockEmailProvider.reset_outbox()
        res = self.client.patch(
            f"/api/admin/orders/{order.order_number}/",
            {"status": "processing", "note": "Tailoring garment"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        proc_emails = [m for m in MockEmailProvider.outbox if "Atelier Preparation" in m["subject"]]
        self.assertEqual(len(proc_emails), 1)
        self.assertEqual(proc_emails[0]["to"], "buyer@example.ph")

        # 2. Transition: PROCESSING -> SHIPPED
        MockEmailProvider.reset_outbox()
        res = self.client.patch(
            f"/api/admin/orders/{order.order_number}/",
            {
                "status": "shipped",
                "tracking_number": "LBC-55443322",
                "carrier": "LBC Express",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        shipped_emails = [m for m in MockEmailProvider.outbox if "Has Shipped" in m["subject"]]
        self.assertEqual(len(shipped_emails), 1)
        self.assertIn("LBC-55443322", shipped_emails[0]["html"])

        # 3. Transition: SHIPPED -> DELIVERED
        MockEmailProvider.reset_outbox()
        res = self.client.patch(
            f"/api/admin/orders/{order.order_number}/",
            {"status": "delivered", "note": "Delivered to reception"},
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        deliv_emails = [m for m in MockEmailProvider.outbox if "Delivered" in m["subject"]]
        self.assertEqual(len(deliv_emails), 1)
        self.assertEqual(deliv_emails[0]["to"], "buyer@example.ph")

    def test_customer_cancellation_triggers_email(self):
        """Customer cancelling an order via API triggers cancellation email."""
        order = Order.objects.create(
            order_number="STU-99004",
            user=self.customer,
            customer_email=self.customer.email,
            customer_name="Camila Reyes",
            status=Order.STATUS_PENDING,
            total=Decimal("4500.00"),
            subtotal=Decimal("4500.00"),
            shipping=Decimal("0.00"),
            tax=Decimal("0.00"),
            shipping_address={"recipient": "Camila Reyes"},
        )
        MockEmailProvider.reset_outbox()
        self.client.force_authenticate(user=self.customer)

        res = self.client.post(f"/api/orders/{order.order_number}/cancel/")
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        canc_emails = [m for m in MockEmailProvider.outbox if "Order Cancellation" in m["subject"]]
        self.assertEqual(len(canc_emails), 1)
        self.assertEqual(canc_emails[0]["to"], self.customer.email)

    def test_dispatch_email_safely_handles_errors_gracefully(self):
        """Invalid emails or provider exceptions are caught safely without raising."""
        # 1. None message
        res = dispatch_email_safely(None)
        self.assertFalse(res.success)
        self.assertEqual(res.error, "No message provided")

        # 2. Missing or malformed email
        invalid_msg = EmailMessage(
            to_email="not-an-email",
            subject="Test",
            html_body="<p>Test</p>",
            text_body="Test",
        )
        res_inv = dispatch_email_safely(invalid_msg)
        self.assertFalse(res_inv.success)
        self.assertIn("Invalid recipient email", res_inv.error)

        # 3. Provider failure exception
        valid_msg = EmailMessage(
            to_email="client@example.ph",
            subject="Test Error Handling",
            html_body="<p>Test</p>",
            text_body="Test",
        )
        with patch.object(MockEmailProvider, "send", side_effect=RuntimeError("SMTP connection dropped")):
            res_fail = dispatch_email_safely(valid_msg)
            self.assertFalse(res_fail.success)
            self.assertIn("SMTP connection dropped", res_fail.error)

    def test_console_email_provider(self):
        """Console provider formats email and logs safely without throwing."""
        console_p = ConsoleEmailProvider()
        msg = EmailMessage(
            to_email="console.test@studio-atelier.ph",
            subject="Console Dev Test",
            html_body="<p>Console Body</p>",
            text_body="Console Body",
        )
        result = console_p.send(msg)
        self.assertTrue(result.success)
        self.assertEqual(result.provider, "console")

    def test_console_provider_omits_authentication_links(self):
        console = ConsoleEmailProvider()
        link_token = "dummy-authentication-link"
        for build_email in (build_password_reset_email, build_account_verification_email):
            with self.subTest(builder=build_email.__name__), patch("builtins.print") as output:
                result = console.send(build_email(self.customer, link_token))
                self.assertTrue(result.success)
                self.assertNotIn(link_token, str(output.call_args_list))

    def test_authentication_emails_keep_tokens_out_of_request_urls(self):
        for build_email, route in (
            (build_password_reset_email, "reset-password"),
            (build_account_verification_email, "verify-email"),
        ):
            with self.subTest(route=route):
                message = build_email(self.customer, "fixture-token")
                self.assertNotIn("?token=", message.text_body)
                self.assertIn(f"/{route}#token=fixture-token", message.text_body)

    def test_account_password_reset_and_verification_emails(self):
        """Account auth actions trigger password reset and verification emails."""
        # 1. Password reset
        MockEmailProvider.reset_outbox()
        res_reset = self.client.post(
            "/api/auth/password/reset/",
            {"email": "client@example.ph"},
            format="json",
        )
        self.assertEqual(res_reset.status_code, status.HTTP_200_OK)
        reset_emails = [m for m in MockEmailProvider.outbox if "Reset Your Studio Atelier Password" in m["subject"]]
        self.assertEqual(len(reset_emails), 1)
        self.assertEqual(reset_emails[0]["to"], "client@example.ph")

        # 2. Resend verification
        MockEmailProvider.reset_outbox()
        res_ver = self.client.post(
            "/api/auth/email/resend/",
            {"email": "client@example.ph"},
            format="json",
        )
        self.assertEqual(res_ver.status_code, status.HTTP_200_OK)
        ver_emails = [m for m in MockEmailProvider.outbox if "Verify Your Studio Atelier Account" in m["subject"]]
        self.assertEqual(len(ver_emails), 1)
        self.assertEqual(ver_emails[0]["to"], "client@example.ph")

    def test_public_contact_endpoint(self):
        """POST /api/contact/ validates input and dispatches confirmation email."""
        MockEmailProvider.reset_outbox()

        # 1. Validation failure on invalid email
        res_bad = self.client.post(
            "/api/contact/",
            {"name": "Client", "email": "bad-email", "message": "Hello studio"},
            format="json",
        )
        self.assertEqual(res_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", res_bad.data["errors"])

        # 2. Success submission
        res_ok = self.client.post(
            "/api/contact/",
            {
                "name": "Isabel Santos",
                "email": "isabel@atelier.test",
                "subject": "Order Inquiries",
                "message": "Looking forward to hearing about custom sizing options.",
                "order_number": "STU-10024",
            },
            format="json",
        )
        self.assertEqual(res_ok.status_code, status.HTTP_200_OK)
        self.assertTrue(res_ok.data["ok"])

        # Both the client acknowledgment and concierge notification should be sent
        outbox = MockEmailProvider.outbox
        self.assertEqual(len(outbox), 2)
        client_mail = next(m for m in outbox if m["to"] == "isabel@atelier.test")
        self.assertIn("We have received your message", client_mail["subject"])
