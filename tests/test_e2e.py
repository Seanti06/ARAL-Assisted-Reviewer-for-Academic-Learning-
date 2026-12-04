"""Real-browser Playwright E2E tests for ARAL."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from collections.abc import Generator

import pytest
from playwright.sync_api import Browser, Page, Route, expect, sync_playwright


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@pytest.fixture(scope="module")
def live_server_url() -> Generator[str, None, None]:
    """Use E2E_BASE_URL if provided, otherwise boot a temporary local uvicorn server."""
    external = os.getenv("E2E_BASE_URL", "").strip().rstrip("/")
    if external:
        yield external
        return

    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(port)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.monotonic() + 15.0
    ready = False
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=1) as resp:
                if resp.status == 200:
                    ready = True
                    break
        except Exception:
            time.sleep(0.2)
    if not ready:
        proc.terminate()
        raise RuntimeError("Local ARAL server did not start in time for Playwright E2E tests.")
    try:
        yield base_url
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


@pytest.fixture(scope="module")
def e2e_browser(pytestconfig: pytest.Config) -> Generator[Browser, None, None]:
    """Module-scoped Chromium so Playwright's loop closes cleanly before anyio tests."""
    headed = bool(pytestconfig.getoption("--headed", default=False))
    slowmo = int(pytestconfig.getoption("--slowmo", default=0) or 0)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not headed, slow_mo=slowmo)
        try:
            yield browser
        finally:
            browser.close()


@pytest.fixture()
def e2e_page(e2e_browser: Browser) -> Generator[Page, None, None]:
    context = e2e_browser.new_context()
    page = context.new_page()
    try:
        yield page
    finally:
        context.close()


def test_hero_binder_all_seven_tabs_zero_shift(e2e_page: Page, live_server_url: str) -> None:
    page = e2e_page
    console_errors: list[str] = []
    page_errors: list[str] = []
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(live_server_url, wait_until="networkidle")

    expect(page.locator("body")).not_to_contain_text("Sample item")
    card = page.locator("#hero-preview-card")
    expect(card).to_be_visible()
    base_box = card.bounding_box()
    assert base_box is not None

    # Test Multiple Choice click
    page.locator("#hero-preview-stage .preview-opt", has_text="Mars").click()
    expect(page.locator("#hero-preview-stage .preview-opt.is-correct")).to_contain_text("Mars")

    # Click through all 7 format tabs and confirm 0px height/position shift
    tabs = [
        ("Flashcards", "boiling point of water"),
        ("True or False", "The Sun rises in the east"),
        ("Identification", "natural satellite"),
        ("Fill in the Blanks", "Plants release"),
        ("Short Answer", "reviewing a little every day"),
        ("Mixed Quiz", "Combined Review Set"),
        ("Multiple Choice", "Red Planet"),
    ]
    for label, snippet in tabs:
        page.locator("#hero-preview-card .preview-tab", has_text=label).click()
        expect(page.locator("#hero-preview-stage")).to_contain_text(snippet)

        if label == "Flashcards":
            fc = page.locator("#hero-mini-fc")
            fc.click()
            expect(fc).to_have_class(pytest.importorskip("re").compile(r"is-flipped"))
        elif label == "Identification":
            page.locator("#hero-id-input").fill("moon")
            page.locator("#hero-id-check").click()
            expect(page.locator("#hero-id-result")).to_have_text("Correct: The Moon.")
        elif label == "Short Answer":
            page.locator("#hero-sa-toggle").click()
            expect(page.locator("#hero-sa-model")).to_be_visible()

        box = card.bounding_box()
        assert box is not None
        assert abs(box["height"] - base_box["height"]) <= 1.0, f"Card height shifted on tab {label}"
        assert abs(box["y"] - base_box["y"]) <= 1.0, f"Card y shifted on tab {label}"

    assert console_errors == []
    assert page_errors == []


def test_mobile_header_and_zero_overflow(e2e_page: Page, live_server_url: str) -> None:
    page = e2e_page
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(live_server_url, wait_until="networkidle")

    nav_buttons = page.locator(".top-nav .nav-link")
    expect(nav_buttons).to_have_count(4)
    ys = [nav_buttons.nth(i).bounding_box()["y"] for i in range(4)]
    assert max(ys) - min(ys) <= 2.0, f"Header nav wrapped onto multiple rows on mobile: {ys}"

    overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
    assert overflow is False


def test_split_faq_and_anonymous_feedback(e2e_page: Page, live_server_url: str) -> None:
    page = e2e_page
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(live_server_url, wait_until="networkidle")

    # Verify 50/50 side-by-side layout on desktop
    faq_box = page.locator("#landing-faq").bounding_box()
    fb_box = page.locator("#landing-feedback").bounding_box()
    assert faq_box is not None and fb_box is not None
    assert abs(faq_box["y"] - fb_box["y"]) <= 2.0
    assert fb_box["x"] > faq_box["x"]

    # Confirm anonymous comment-only form (no name/email inputs)
    expect(page.locator("#feedback-form")).to_contain_text("Message as a Learner")
    expect(page.locator("#feedback-form input")).to_have_count(0)

    def _mock_feedback(route: Route) -> None:
        body = json.loads(route.request.post_data or "{}")
        assert body["comment"] == "Playwright test learner comment"
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps(
                {
                    "sent": True,
                    "sender_label": "Message as a Learner",
                    "message": "Thank you! Your comment was sent anonymously.",
                }
            ),
        )

    page.route("**/api/feedback", _mock_feedback)
    page.locator("#feedback-comment-input").fill("Playwright test learner comment")
    expect(page.locator("#feedback-char-count")).to_have_text("31 / 2000")
    page.locator("#feedback-submit-btn").click()

    expect(page.locator("#feedback-status")).to_contain_text("sent anonymously")
    expect(page.locator("#feedback-comment-input")).to_have_value("")


def test_upload_and_extract_real_handout(e2e_page: Page, live_server_url: str) -> None:
    page = e2e_page
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(live_server_url, wait_until="networkidle")

    page.locator('[data-quick-method="multiple_choice"]').click()
    expect(page.locator("#view-upload")).to_be_visible()

    sample_note = (
        b"# Chapter 1: Solar System\n"
        b"Mars is known as the Red Planet because iron oxide on its surface gives it a reddish color.\n"
        b"Water boils at 100 degrees Celsius at standard sea level atmospheric pressure.\n"
    )
    page.locator("#file-input").set_input_files(
        {"name": "science-notes.md", "mimeType": "text/markdown", "buffer": sample_note}
    )
    expect(page.locator("#extract-btn")).to_be_enabled()
    page.locator("#extract-btn").click()

    expect(page.locator("#extract-modal")).to_be_visible()
    expect(page.locator("#extract-modal")).to_contain_text("Chapter 1: Solar System")

    page.locator("#proceed-configure-btn").click()
    expect(page.locator("#view-configure")).to_be_visible()
    expect(page.locator("#generate-btn")).to_be_visible()
