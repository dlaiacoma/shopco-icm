"""Start all four services. Seeds the database first if it doesn't exist.

    python -m services.run_services            # start
    python -m services.run_services --reseed   # reset dummy data, then start
"""
import subprocess
import sys
import time

from services.common.db import DB_PATH

SERVICES = [
    ("address", "services.address_service:app", 8001),
    ("order-status", "services.order_status_service:app", 8002),
    ("tracking", "services.tracking_service:app", 8003),
    ("order-mgmt", "services.order_mgmt_service:app", 8004),
]


def main():
    if "--reseed" in sys.argv or not DB_PATH.exists():
        from services.seed import seed
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        seed()
    procs = []
    for name, target, port in SERVICES:
        procs.append(subprocess.Popen([sys.executable, "-m", "uvicorn", target, "--port", str(port),
                                       "--log-level", "warning"]))
        print(f"  {name:13s} http://localhost:{port}/docs")
    print("Ctrl+C to stop.")
    try:
        while all(p.poll() is None for p in procs):
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            p.terminate()


if __name__ == "__main__":
    main()
