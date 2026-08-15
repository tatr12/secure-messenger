import asyncio

from fastapi.responses import JSONResponse

import server


def test_liveness_returns_ok():
    assert asyncio.run(server.health_check()) == {"status": "ok"}


def test_readiness_returns_ready_when_dependencies_are_available(monkeypatch):
    async def ready():
        return True

    monkeypatch.setattr(server, "_dependencies_ready", ready)

    assert asyncio.run(server.readiness_check()) == {"status": "ready"}


def test_readiness_returns_503_without_dependency_details(monkeypatch):
    async def not_ready():
        return False

    monkeypatch.setattr(server, "_dependencies_ready", not_ready)

    response = asyncio.run(server.readiness_check())

    assert isinstance(response, JSONResponse)
    assert response.status_code == 503
    assert response.body == b'{"status":"not_ready"}'
