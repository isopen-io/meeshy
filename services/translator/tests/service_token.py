from fastapi import FastAPI
from fastapi.testclient import TestClient

SERVICE_TOKEN = "test-service-token-18728-21141-at-least-32-chars"
SERVICE_TOKEN_HEADERS = {"X-Service-Token": SERVICE_TOKEN}


def service_client(app: FastAPI, **kwargs) -> TestClient:
    headers = {**SERVICE_TOKEN_HEADERS, **kwargs.pop("headers", {})}
    return TestClient(app, headers=headers, **kwargs)
