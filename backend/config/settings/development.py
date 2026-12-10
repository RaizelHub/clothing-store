from .base import *  # noqa: F401,F403

DEBUG = True

# Relax rate limits during local development and automated test suites.
REST_FRAMEWORK = {
    **REST_FRAMEWORK,  # noqa: F405
    "DEFAULT_THROTTLE_RATES": {
        "anon": "1000/min",
        "user": "2000/min",
        "auth": "1000/min",
        "contact": "1000/min",
        "checkout": "1000/min",
    },
}

# Django's dev server serves media locally before Cloudinary is wired up (Phase 3).
