from rest_framework.throttling import AnonRateThrottle


class AuthRateThrottle(AnonRateThrottle):
    scope = "auth"


class ContactRateThrottle(AnonRateThrottle):
    scope = "contact"


class CheckoutRateThrottle(AnonRateThrottle):
    scope = "checkout"
