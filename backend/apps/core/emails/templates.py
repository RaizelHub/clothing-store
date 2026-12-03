"""
Studio Atelier — Editorial Transactional Email Templates
Styled with minimal luxury aesthetics: monospaced accents, charcoal typography, clean borders.
"""
from datetime import datetime
from decimal import Decimal
from typing import Optional, Union
from django.conf import settings
from .base import EmailMessage


def _get_currency_symbol(currency_code: str = "PHP") -> str:
    symbols = {
        "PHP": "₱",
        "USD": "$",
        "EUR": "€",
        "GBP": "£",
        "JPY": "¥",
        "SGD": "S$",
        "AUD": "A$",
    }
    return symbols.get((currency_code or "PHP").upper(), "₱")


def _format_money(amount: Union[Decimal, float, int, str, None], currency_code: str = "PHP") -> str:
    try:
        val = float(amount or 0)
    except (ValueError, TypeError):
        val = 0.0
    symbol = _get_currency_symbol(currency_code)
    return f"{symbol}{val:,.2f}"


def _order_detail_url(order_number: str) -> str:
    base = getattr(settings, "FRONTEND_URL", "http://localhost:5173").rstrip("/")
    return f"{base}/account/orders/{order_number}"


def _format_address(address_dict: Optional[dict]) -> tuple[str, str]:
    """Returns (recipient_name, formatted_address_lines)"""
    if not address_dict or not isinstance(address_dict, dict):
        return ("Valued Client", "Address on file")
    recipient = address_dict.get("recipient") or "Valued Client"
    lines = [
        address_dict.get("line1") or address_dict.get("street1") or address_dict.get("street"),
        address_dict.get("line2") or address_dict.get("street2"),
        address_dict.get("city"),
        address_dict.get("state") or address_dict.get("province"),
        address_dict.get("postal_code") or address_dict.get("zip_code"),
        address_dict.get("country", "Philippines"),
    ]
    formatted = ", ".join([str(l).strip() for l in lines if l and str(l).strip()])
    return (recipient, formatted or "Address on file")


def _wrap_html(content: str, preheader: str = "") -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Studio Atelier</title>
  <style>
    body {{
      margin: 0;
      padding: 0;
      background-color: #f7f6f3;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #1a1a1a;
      -webkit-font-smoothing: antialiased;
    }}
    .wrapper {{
      max-width: 600px;
      margin: 40px auto;
      background-color: #ffffff;
      border: 1px solid #e7e5e4;
      border-radius: 2px;
      overflow: hidden;
    }}
    .header {{
      padding: 32px 36px 24px;
      border-bottom: 1px solid #f0eeeb;
      text-align: center;
    }}
    .wordmark {{
      font-size: 24px;
      letter-spacing: 0.12em;
      text-transform: lowercase;
      font-weight: 500;
      margin: 0;
      color: #111111;
    }}
    .tagline {{
      font-size: 9px;
      letter-spacing: 0.35em;
      text-transform: uppercase;
      color: #78716c;
      margin-top: 4px;
    }}
    .body {{
      padding: 36px;
    }}
    h1 {{
      font-size: 20px;
      font-weight: 500;
      letter-spacing: -0.01em;
      margin: 0 0 16px;
      color: #111111;
    }}
    p {{
      font-size: 13px;
      line-height: 1.6;
      color: #44403c;
      margin: 0 0 16px;
    }}
    .table {{
      width: 100%;
      border-collapse: collapse;
      margin: 24px 0;
      font-size: 13px;
    }}
    .table th {{
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.15em;
      color: #78716c;
      padding-bottom: 10px;
      border-bottom: 1px solid #e7e5e4;
    }}
    .table td {{
      padding: 12px 0;
      border-bottom: 1px solid #f5f5f4;
      color: #292524;
    }}
    .totals-row td {{
      border-bottom: none;
      padding: 6px 0;
    }}
    .totals-final td {{
      border-top: 1px solid #111111;
      padding: 12px 0 0;
      font-weight: 600;
      font-size: 14px;
      color: #111111;
    }}
    .badge {{
      display: inline-block;
      padding: 4px 10px;
      background-color: #f5f5f4;
      border: 1px solid #e7e5e4;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.15em;
      color: #292524;
      margin-bottom: 16px;
      font-family: monospace;
    }}
    .cta-button {{
      display: inline-block;
      padding: 12px 24px;
      background-color: #111111;
      color: #ffffff !important;
      text-decoration: none;
      font-size: 11px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.15em;
      border-radius: 1px;
      margin-top: 20px;
    }}
    .footer {{
      padding: 24px 36px;
      background-color: #fafaf9;
      border-top: 1px solid #f0eeeb;
      text-align: center;
      font-size: 11px;
      color: #a8a29e;
      line-height: 1.5;
    }}
    .footer a {{
      color: #78716c;
      text-decoration: underline;
    }}
  </style>
</head>
<body>
  <div style="display:none;font-size:1px;color:#333333;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">
    {preheader}
  </div>
  <div class="wrapper">
    <div class="header">
      <div class="wordmark">studio</div>
      <div class="tagline">Atelier &bull; Manila</div>
    </div>
    <div class="body">
      {content}
    </div>
    <div class="footer">
      <p style="margin-bottom: 6px;">Studio Atelier Manila &bull; 118 Legaspi St., Legaspi Village, Makati City, Philippines</p>
      <p style="margin: 0;">Inquiries: <a href="mailto:concierge@studio-atelier.ph">concierge@studio-atelier.ph</a> &bull; +63 (2) 8812-7890</p>
    </div>
  </div>
</body>
</html>"""


def build_order_confirmation_email(order) -> EmailMessage:
    """Builds order placement confirmation email."""
    subject = f"Order Confirmation #{order.order_number} — Studio Atelier"
    recipient_name = order.customer_name or "Valued Client"
    order_url = _order_detail_url(order.order_number)
    created_date = (
        order.created_at.strftime("%B %d, %Y")
        if hasattr(order.created_at, "strftime")
        else str(order.created_at)[:10]
    )

    items_html = ""
    items_text = ""
    for item in order.items.all():
        var_parts = [p for p in (item.color_name, item.size_name) if p]
        var_text = " / ".join(var_parts) if var_parts else "Standard"
        unit_str = _format_money(item.unit_price)
        line_total_val = (item.unit_price or 0) * (item.quantity or 1)
        line_total_str = _format_money(line_total_val)
        items_html += f"""
        <tr>
          <td>
            <strong>{item.product_name}</strong><br />
            <span style="font-size:11px;color:#78716c;">{var_text} &bull; Qty: {item.quantity}</span>
          </td>
          <td style="text-align:right;font-family:monospace;">{line_total_str}</td>
        </tr>
        """
        items_text += f"- {item.product_name} ({var_text}) x{item.quantity} @ {unit_str} = {line_total_str}\n"

    ship_recipient, ship_formatted = _format_address(order.shipping_address)

    shipping_cost = order.shipping or 0
    shipping_str = "Complimentary" if float(shipping_cost) == 0 else _format_money(shipping_cost)
    discount_val = order.discount or 0
    discount_row = (
        f"""<tr class="totals-row"><td style="color:#78716c;">Discount</td><td style="text-align:right;color:#059669;font-family:monospace;">-{_format_money(discount_val)}</td></tr>"""
        if float(discount_val) > 0
        else ""
    )

    content = f"""
    <div class="badge">Order Confirmed</div>
    <h1>Thank you for your order, {recipient_name}.</h1>
    <p>Your order <strong>#{order.order_number}</strong> has been received by our atelier on {created_date}. We are preparing your pieces with exceptional attention to craft and detail.</p>
    
    <table class="table">
      <thead>
        <tr>
          <th>Item</th>
          <th style="text-align:right;">Amount</th>
        </tr>
      </thead>
      <tbody>
        {items_html}
        <tr class="totals-row">
          <td style="padding-top:16px;color:#78716c;">Subtotal</td>
          <td style="padding-top:16px;text-align:right;font-family:monospace;">{_format_money(order.subtotal)}</td>
        </tr>
        <tr class="totals-row">
          <td style="color:#78716c;">Shipping ({order.shipping_method or 'Standard'})</td>
          <td style="text-align:right;font-family:monospace;">{shipping_str}</td>
        </tr>
        {discount_row}
        <tr class="totals-row">
          <td style="color:#78716c;">Estimated Taxes</td>
          <td style="text-align:right;font-family:monospace;">{_format_money(order.tax)}</td>
        </tr>
        <tr class="totals-final">
          <td>Total</td>
          <td style="text-align:right;font-family:monospace;">{_format_money(order.total)}</td>
        </tr>
      </tbody>
    </table>

    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:16px;margin-top:20px;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.15em;color:#78716c;margin-bottom:6px;">Delivery Destination</div>
      <div style="font-size:12px;color:#1c1917;line-height:1.5;">
        <strong>{ship_recipient}</strong><br />
        {ship_formatted}
      </div>
    </div>

    <div style="margin-top:24px;">
      <a href="{order_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        View Order Details &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — ORDER CONFIRMATION #{order.order_number}

Dear {recipient_name},

Thank you for your order. We are preparing your selection with care.

ORDER DETAILS:
Order Number: #{order.order_number}
Date: {created_date}

ITEMS:
{items_text}
Subtotal: {_format_money(order.subtotal)}
Shipping: {shipping_str}
Total: {_format_money(order.total)}

DELIVERY DESTINATION:
{ship_recipient}
{ship_formatted}

View order progress online: {order_url}

Inquiries: concierge@studio-atelier.ph | +63 (2) 8812-7890
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=order.customer_email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"Order #{order.order_number} confirmed with Studio Atelier"),
        text_body=plain_text,
        metadata={"order_number": order.order_number, "type": "order_confirmation"},
    )


def build_payment_receipt_email(
    order, transaction_id: Optional[str] = None, method_label: Optional[str] = None
) -> EmailMessage:
    """Builds payment verified receipt email."""
    subject = f"Payment Receipt for Order #{order.order_number} — Studio Atelier"
    recipient_name = order.customer_name or "Valued Client"
    ref_id = transaction_id or order.payment_transaction_id or order.payment_reference or "N/A"
    method = method_label or order.payment_method or "Online Payment"
    order_url = _order_detail_url(order.order_number)

    content = f"""
    <div class="badge" style="background-color:#ecfdf5;border-color:#a7f3d0;color:#065f46;">Payment Verified</div>
    <h1>Payment Received</h1>
    <p>Dear {recipient_name}, your payment for order <strong>#{order.order_number}</strong> has been successfully verified.</p>
    
    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:18px;margin:20px 0;">
      <table style="width:100%;font-size:12px;color:#292524;">
        <tr>
          <td style="color:#78716c;padding:4px 0;">Order Reference:</td>
          <td style="text-align:right;font-weight:600;font-family:monospace;">#{order.order_number}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Payment Provider:</td>
          <td style="text-align:right;">{(order.payment_provider or 'Online').title()}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Payment Method:</td>
          <td style="text-align:right;">{method}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Transaction Ref:</td>
          <td style="text-align:right;font-family:monospace;">{ref_id}</td>
        </tr>
        <tr style="border-top:1px solid #e7e5e4;">
          <td style="padding:10px 0 0;font-weight:600;font-size:14px;">Total Amount Paid:</td>
          <td style="padding:10px 0 0;text-align:right;font-weight:600;font-size:14px;font-family:monospace;">{_format_money(order.total)}</td>
        </tr>
      </table>
    </div>

    <p style="font-size:12px;color:#78716c;">Your order is now prioritized for atelier packaging. You will receive an additional notification once dispatched with our courier partner.</p>

    <div style="margin-top:20px;">
      <a href="{order_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Track Order Progress &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — PAYMENT RECEIPT

Dear {recipient_name},

Payment has been successfully verified for Order #{order.order_number}.

Payment Details:
- Order Number: #{order.order_number}
- Amount Paid: {_format_money(order.total)}
- Method: {method}
- Transaction Reference: {ref_id}

Track your order: {order_url}

Inquiries: concierge@studio-atelier.ph
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=order.customer_email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"Receipt for Order #{order.order_number} - Payment Verified"),
        text_body=plain_text,
        metadata={"order_number": order.order_number, "type": "payment_receipt"},
    )


def build_order_processing_email(order) -> EmailMessage:
    """Builds atelier preparation & processing notification email."""
    subject = f"Atelier Preparation: Order #{order.order_number} — Studio Atelier"
    recipient_name = order.customer_name or "Valued Client"
    order_url = _order_detail_url(order.order_number)

    items_summary = ""
    for item in order.items.all():
        var_parts = [p for p in (item.color_name, item.size_name) if p]
        var_text = f" ({' / '.join(var_parts)})" if var_parts else ""
        items_summary += f"&bull; <strong>{item.product_name}</strong>{var_text} &times; {item.quantity}<br />"

    content = f"""
    <div class="badge" style="background-color:#f5f3ff;border-color:#ddd6fe;color:#5b21b6;">Atelier Preparation</div>
    <h1>Your Pieces Are Being Prepared</h1>
    <p>Dear {recipient_name}, your order <strong>#{order.order_number}</strong> is now being tailored and prepared in our Manila atelier.</p>
    
    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:18px;margin:20px 0;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.15em;color:#78716c;margin-bottom:8px;">Garments in Preparation</div>
      <div style="font-size:12px;color:#292524;line-height:1.8;">
        {items_summary}
      </div>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid #e7e5e4;font-size:11px;color:#78716c;">
        Estimated preparation: 1–2 business days before courier handover.
      </div>
    </div>

    <p style="font-size:12px;color:#78716c;">Each piece is meticulously inspected for stitch integrity, steam-pressed, and folded in our breathable garment covers.</p>

    <div style="margin-top:20px;">
      <a href="{order_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        View Order Status &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — ATELIER PREPARATION

Dear {recipient_name},

Your order #{order.order_number} is now in atelier preparation.
Our tailoring team is inspecting and packaging your pieces.

Estimated preparation: 1-2 business days.
Track online: {order_url}

Inquiries: concierge@studio-atelier.ph
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=order.customer_email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"Order #{order.order_number} is being prepared in our atelier"),
        text_body=plain_text,
        metadata={"order_number": order.order_number, "type": "order_processing"},
    )


def build_order_shipped_email(
    order, tracking_number: Optional[str] = None, carrier: Optional[str] = None
) -> EmailMessage:
    """Builds order dispatch & tracking notification email."""
    subject = f"Your Studio Atelier Order #{order.order_number} Has Shipped"
    recipient_name = order.customer_name or "Valued Client"
    track_no = tracking_number or order.tracking_number or "Tracking will update shortly"
    courier_name = carrier or order.carrier or "LBC Express"
    order_url = _order_detail_url(order.order_number)

    content = f"""
    <div class="badge" style="background-color:#eff6ff;border-color:#bfdbfe;color:#1e40af;">Dispatched</div>
    <h1>Your Pieces Are on the Way</h1>
    <p>Dear {recipient_name}, your order <strong>#{order.order_number}</strong> has departed our studio and is in transit with our logistics partner.</p>
    
    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:18px;margin:20px 0;">
      <table style="width:100%;font-size:12px;color:#292524;">
        <tr>
          <td style="color:#78716c;padding:4px 0;">Courier Partner:</td>
          <td style="text-align:right;font-weight:600;">{courier_name}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Tracking Number:</td>
          <td style="text-align:right;font-family:monospace;font-weight:600;">{track_no}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Estimated Delivery:</td>
          <td style="text-align:right;">1–3 business days (Metro Manila) / 3–5 business days (Provincial)</td>
        </tr>
      </table>
    </div>

    <p style="font-size:12px;color:#78716c;">Each piece is sealed in our dust-resistant garment bags. Please ensure an authorized recipient is available at your delivery destination.</p>

    <div style="margin-top:20px;">
      <a href="{order_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Track Shipment &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — ORDER DISPATCHED

Dear {recipient_name},

Your order #{order.order_number} has shipped.

Courier: {courier_name}
Tracking Number: {track_no}
Estimated Transit: 1-3 business days (Metro Manila) / 3-5 business days (Provincial)

Track your parcel: {order_url}

Inquiries: concierge@studio-atelier.ph
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=order.customer_email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"Order #{order.order_number} has shipped via {courier_name}"),
        text_body=plain_text,
        metadata={"order_number": order.order_number, "type": "order_shipped"},
    )


def build_order_delivered_email(order) -> EmailMessage:
    """Builds order delivery confirmation email."""
    subject = f"Delivered: Studio Atelier Order #{order.order_number}"
    recipient_name = order.customer_name or "Valued Client"
    order_url = _order_detail_url(order.order_number)
    ship_recipient, ship_formatted = _format_address(order.shipping_address)

    content = f"""
    <div class="badge" style="background-color:#f0fdf4;border-color:#bbf7d0;color:#166534;">Delivered</div>
    <h1>Your Pieces Have Arrived</h1>
    <p>Dear {recipient_name}, your order <strong>#{order.order_number}</strong> has been successfully delivered to your designated address.</p>
    
    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:16px;margin:20px 0;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.15em;color:#78716c;margin-bottom:6px;">Delivery Destination</div>
      <div style="font-size:12px;color:#1c1917;line-height:1.5;">
        <strong>{ship_recipient}</strong><br />
        {ship_formatted}
      </div>
    </div>

    <p style="font-size:12px;color:#78716c;">We hope your pieces bring you lasting joy and refinement. If you need complimentary fit adjustments or wish to explore complementary pieces, our styling concierge is at your service.</p>

    <div style="margin-top:20px;">
      <a href="{order_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Review Your Order &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — ORDER DELIVERED

Dear {recipient_name},

Your order #{order.order_number} has been safely delivered to:
{ship_recipient}
{ship_formatted}

Thank you for selecting Studio Atelier. If you need fit guidance or styling support, contact our concierge.

Order review: {order_url}

Inquiries: concierge@studio-atelier.ph
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=order.customer_email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"Order #{order.order_number} has been delivered"),
        text_body=plain_text,
        metadata={"order_number": order.order_number, "type": "order_delivered"},
    )


def build_order_cancelled_email(order, reason: Optional[str] = None) -> EmailMessage:
    """Builds order cancellation notification email."""
    subject = f"Order Cancellation: #{order.order_number} — Studio Atelier"
    recipient_name = order.customer_name or "Valued Client"
    frontend_url = getattr(settings, "FRONTEND_URL", "http://localhost:5173").rstrip("/")
    collections_url = f"{frontend_url}/collections"
    reason_note = f"<p style='font-size:12px;color:#78716c;margin-top:12px;'><strong>Cancellation note:</strong> {reason}</p>" if reason else ""

    content = f"""
    <div class="badge" style="background-color:#fef2f2;border-color:#fecaca;color:#991b1b;">Order Cancelled</div>
    <h1>Order #{order.order_number} Has Been Cancelled</h1>
    <p>Dear {recipient_name}, this email confirms that fulfillment for order <strong>#{order.order_number}</strong> has ceased.</p>
    
    {reason_note}

    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:16px;margin:20px 0;">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.15em;color:#78716c;margin-bottom:6px;">Resolution Summary</div>
      <p style="font-size:12px;color:#292524;margin:0;line-height:1.6;">
        &bull; Any captured payments have been scheduled for release to your original payment method.<br />
        &bull; Reserved atelier inventory has been returned to available stock.<br />
        &bull; Depending on your banking institution, statement credits reflect within 5–10 business days.
      </p>
    </div>

    <p style="font-size:12px;color:#78716c;">If this cancellation was initiated in error or you would like help selecting alternative garments, please reach out directly to our concierge team.</p>

    <div style="margin-top:20px;">
      <a href="{collections_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Return to Boutique &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — ORDER CANCELLED

Dear {recipient_name},

Order #{order.order_number} has been cancelled.
{f'Note: {reason}' if reason else ''}

Any captured funds have been scheduled for refund, and reserved inventory has been returned to stock.

Return to boutique: {collections_url}

Inquiries: concierge@studio-atelier.ph
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=order.customer_email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"Cancellation confirmation for Order #{order.order_number}"),
        text_body=plain_text,
        metadata={"order_number": order.order_number, "type": "order_cancelled"},
    )


def build_password_reset_email(user, reset_url_or_token: str) -> EmailMessage:
    """Builds account password reset email."""
    subject = "Reset Your Studio Atelier Password"
    recipient_name = getattr(user, "first_name", "") or "Valued Client"
    frontend_url = getattr(settings, "FRONTEND_URL", "http://localhost:5173").rstrip("/")
    if reset_url_or_token.startswith("http"):
        reset_link = reset_url_or_token
    else:
        reset_link = f"{frontend_url}/reset-password?token={reset_url_or_token}&email={user.email}"

    content = f"""
    <div class="badge" style="background-color:#fefce8;border-color:#fef08a;color:#854d0e;">Security Notice</div>
    <h1>Password Reset Request</h1>
    <p>Dear {recipient_name},</p>
    <p>We received a request to reset the password associated with your Studio Atelier account (<strong>{user.email}</strong>).</p>
    
    <div style="margin:24px 0;">
      <a href="{reset_link}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Reset Your Password &rarr;
      </a>
    </div>

    <p style="font-size:12px;color:#78716c;margin-top:20px;">If you did not request this password change, no action is required and your account remains completely secure. This link expires in 24 hours.</p>
    """

    plain_text = f"""STUDIO ATELIER — PASSWORD RESET

Dear {recipient_name},

We received a request to reset your password for {user.email}.

Reset link: {reset_link}

If you did not make this request, please ignore this notice.

Studio Atelier Security
"""

    return EmailMessage(
        to_email=user.email,
        subject=subject,
        html_body=_wrap_html(content, preheader="Reset instructions for your Studio Atelier account"),
        text_body=plain_text,
        metadata={"email": user.email, "type": "password_reset"},
    )


def build_account_verification_email(user, verify_url_or_token: str) -> EmailMessage:
    """Builds account email verification welcome email."""
    subject = "Verify Your Studio Atelier Account"
    recipient_name = getattr(user, "first_name", "") or "Valued Client"
    frontend_url = getattr(settings, "FRONTEND_URL", "http://localhost:5173").rstrip("/")
    if verify_url_or_token.startswith("http"):
        verify_link = verify_url_or_token
    else:
        verify_link = f"{frontend_url}/verify-email?token={verify_url_or_token}&email={user.email}"

    content = f"""
    <div class="badge">Welcome to Studio</div>
    <h1>Verify Your Email Address</h1>
    <p>Dear {recipient_name}, welcome to Studio Atelier. Please confirm your email address (<strong>{user.email}</strong>) to activate full access to your bespoke orders and profile.</p>
    
    <div style="margin:24px 0;">
      <a href="{verify_link}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Verify Email Address &rarr;
      </a>
    </div>

    <p style="font-size:12px;color:#78716c;">Enjoy personalized garment recommendations, early collection drops, and dedicated concierge styling.</p>
    """

    plain_text = f"""STUDIO ATELIER — WELCOME & VERIFICATION

Dear {recipient_name},

Welcome to Studio Atelier. Please verify your email ({user.email}) using the link below:

Verify link: {verify_link}

Studio Atelier Manila
"""

    return EmailMessage(
        to_email=user.email,
        subject=subject,
        html_body=_wrap_html(content, preheader="Welcome to Studio Atelier. Verify your email."),
        text_body=plain_text,
        metadata={"email": user.email, "type": "account_verification"},
    )


def build_back_in_stock_email(subscription, safe_image_url: Optional[str] = None) -> EmailMessage:
    """Builds back-in-stock availability notification email for a specific product variant."""
    product = subscription.product
    variant = subscription.variant
    color_name = variant.color.name
    size_name = variant.size.name
    product_url = f"{getattr(settings, 'FRONTEND_URL', 'http://localhost:5173').rstrip('/')}/products/{product.slug}?color={variant.color_id}"
    subject = f"Back in Stock: {product.name} ({color_name} / {size_name}) — Studio Atelier"
    price_str = _format_money(variant.effective_price())

    img_block = ""
    if safe_image_url and (safe_image_url.startswith("https://") or safe_image_url.startswith("http://")):
        img_block = f"""
        <div style="margin:20px 0;text-align:center;background-color:#fafaf9;border:1px solid #f0eeeb;padding:12px;">
          <img src="{safe_image_url}" alt="{product.name}" style="max-width:240px;max-height:300px;width:auto;height:auto;display:inline-block;object-fit:cover;" />
        </div>
        """

    content = f"""
    <div class="badge" style="background-color:#f0fdf4;border-color:#bbf7d0;color:#166534;">Back in Stock</div>
    <h1>{product.name} Is Available Again</h1>
    <p>You requested to be notified when your selected piece returned to our Manila atelier. Limited quantities are now available for immediate purchase.</p>

    {img_block}

    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:18px;margin:20px 0;">
      <table style="width:100%;font-size:12px;color:#292524;">
        <tr>
          <td style="color:#78716c;padding:4px 0;">Piece:</td>
          <td style="text-align:right;font-weight:600;">{product.name}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Colour / Size:</td>
          <td style="text-align:right;">{color_name} / {size_name}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">SKU:</td>
          <td style="text-align:right;font-family:monospace;">{variant.sku}</td>
        </tr>
        <tr>
          <td style="color:#78716c;padding:4px 0;">Price:</td>
          <td style="text-align:right;font-family:monospace;font-weight:600;">{price_str}</td>
        </tr>
      </table>
    </div>

    <p style="font-size:12px;color:#78716c;">Atelier restocks are produced in small runs and allocated on a first-come basis.</p>

    <div style="margin-top:20px;">
      <a href="{product_url}" class="cta-button" style="display:inline-block;padding:12px 24px;background-color:#111111;color:#ffffff;text-decoration:none;font-size:11px;font-weight:500;text-transform:uppercase;letter-spacing:0.15em;border-radius:1px;">
        Shop Now &rarr;
      </a>
    </div>
    """

    plain_text = f"""STUDIO ATELIER — BACK IN STOCK NOTIFICATION

Good news: {product.name} is back in stock!

VARIANT DETAILS:
- Product: {product.name}
- Colour / Size: {color_name} / {size_name}
- SKU: {variant.sku}
- Price: {price_str}

Shop now while quantities last: {product_url}

Inquiries: concierge@studio-atelier.ph
Studio Atelier Manila
"""

    return EmailMessage(
        to_email=subscription.email,
        subject=subject,
        html_body=_wrap_html(content, preheader=f"{product.name} ({color_name} / {size_name}) is back in stock"),
        text_body=plain_text,
        metadata={
            "type": "back_in_stock",
            "product_id": product.id,
            "variant_id": variant.id,
            "sku": variant.sku,
        },
    )


def build_contact_acknowledgement_email(name: str, email: str, subject_text: str, message: str) -> EmailMessage:
    """Builds customer confirmation for concierge contact submissions."""
    subject = f"We have received your message — Studio Atelier Concierge"
    
    content = f"""
    <div class="badge">Concierge Inquiry</div>
    <h1>Thank you for reaching out, {name}.</h1>
    <p>Our client services team has received your message regarding <strong>{subject_text}</strong>. A concierge specialist will review your request and get back to you within 24 business hours.</p>
    
    <div style="background-color:#fafaf9;border:1px solid #f0eeeb;padding:16px;margin:20px 0;font-size:12px;color:#57534e;font-style:italic;">
      "{message}"
    </div>

    <p style="font-size:12px;color:#78716c;">If this inquiry is urgent regarding a pending delivery, you may also reach our studio directly at +63 (2) 8812-7890 (Monday–Saturday, 9:00 AM – 6:00 PM PHT).</p>
    """

    plain_text = f"""STUDIO ATELIER — CONCIERGE INQUIRY CONFIRMATION

Dear {name},

Thank you for reaching out to Studio Atelier Concierge. We have received your inquiry regarding: "{subject_text}".

Our team will respond to you within 24 hours.
Direct studio telephone: +63 (2) 8812-7890
"""

    return EmailMessage(
        to_email=email,
        subject=subject,
        html_body=_wrap_html(content, preheader="Your message has been received by Studio Atelier Concierge"),
        text_body=plain_text,
        metadata={"type": "contact_acknowledgement"},
    )
