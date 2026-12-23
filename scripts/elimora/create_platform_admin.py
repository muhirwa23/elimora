"""Create (or promote) the Elimora platform admin. Run on the server only.

Usage:
    python scripts/elimora/create_platform_admin.py admin@example.com "Admin Name"
The password is read from the ELIMORA_ADMIN_PASSWORD environment variable or
asked for interactively, so it never lands in shell history.
"""

import getpass
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from accounts.users.service import AccountService  # noqa: E402
from data.database import SessionLocal, init_database  # noqa: E402


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    email, name = sys.argv[1].strip().lower(), sys.argv[2]
    init_database()
    db = SessionLocal()
    try:
        svc = AccountService(db)
        user = svc.get_user_by_email(email)
        if user:
            svc.update_user(user.id, is_admin=True, role="admin", school_id=None)
            print(f"Promoted {email} to platform admin")
            return
        password = os.getenv("ELIMORA_ADMIN_PASSWORD") or getpass.getpass("Password: ")
        if len(password) < 12:
            sys.exit("Use a password of at least 12 characters")
        svc.create_user(email=email, name=name, password_plain=password, is_admin=True)
        print(f"Created platform admin {email}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
