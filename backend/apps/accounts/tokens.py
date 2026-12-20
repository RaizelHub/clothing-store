from django.contrib.auth.tokens import PasswordResetTokenGenerator, default_token_generator


class EmailVerificationTokenGenerator(PasswordResetTokenGenerator):
    key_salt = "studio.accounts.verify_email"


email_verification_tokens = EmailVerificationTokenGenerator()
password_reset_tokens = default_token_generator


def make_account_link(user, generator):
    return f"{user.pk}.{generator.make_token(user)}"


def account_link_user(users, link, generator):
    user_id, _, token = link.partition(".")
    if not token or len(user_id) > 19 or not user_id.isascii() or not user_id.isdecimal():
        return None
    user = users.filter(pk=int(user_id), is_active=True).first()
    return user if user and generator.check_token(user, token) else None
