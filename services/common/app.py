from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware


def create_app(title: str, description: str, version: str = "1.0.0") -> FastAPI:
    app = FastAPI(title=title, description=description, version=version)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health", tags=["ops"])
    def health():
        return {"status": "ok", "service": title}

    return app
