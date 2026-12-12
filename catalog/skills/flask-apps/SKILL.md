---
description: Structure Flask web apps cleanly with application factories, blueprints, validated config, and test clients
profile: standard
languages: flask
tags: python, flask, backend, api
---

# Flask apps

Use when building or modifying Python Flask services or blueprints.

## Structure
- Use an application factory (`create_app(config=None)`) so tests and CLI commands boot isolated instances without global state.
- Group routes by domain into `Blueprint` modules; keep business logic in service functions outside request handlers.
- Load secrets and database URLs from environment variables, never hardcoded `SECRET_KEY` defaults.

## Requests and errors
- Set explicit JSON error handlers for `400`, `404`, and `500` so callers never receive HTML stack pages in API routes.
- Validate request JSON with explicit schemas (Pydantic/Marshmallow) before touching database models.
- Never run the Werkzeug reloader or `debug=True` in production; serve behind Gunicorn or Waitress with worker timeouts.

## Verify
Run `pytest` using `app.test_client()` covering blueprint routes, validation failures, and teardown cleanup.
