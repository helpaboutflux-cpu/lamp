#!/usr/bin/env python3
"""Lamp 라이브 E2E — 새 사이트 화면으로 실제 새 주소를 만들고 배포한 뒤 정리한다.

  python3 tests/live_new_site.py

Supabase 테스트 계정으로 로그인 세션을 만들고(비밀번호 그랜트), 브라우저에서
#/new → 코드 배포 → 완료 화면 → 사이트 열기 → 기존 사이트 업데이트 → 삭제까지 확인한다.
KV 쓰기는 배포 2회(약 6회)와 삭제 정도만 쓴다.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

BASE = os.environ.get("LAMP_URL", "https://lamp-8va.pages.dev")
EDGE = "https://lamp-edge.helpaboutflux.workers.dev"
SUPA = "https://foisgisqbyaykrlddvio.supabase.co"
ANON = "sb_publishable_HyWOEZAtTR0r2lUYBjK6Sw_cn-yUdXD"
EMAIL = os.environ.get("LAMP_E2E_EMAIL", "lamp.e2e.test@example.com")
PASSWORD = os.environ.get("LAMP_E2E_PW", "LampTest!2026")
SLUG = os.environ.get("LAMP_NEW_SLUG", "live-check-" + time.strftime("%m%d%H%M"))
SHOTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")

ok = 0
bad = 0


def check(name, cond, extra=""):
    global ok, bad
    if cond:
        ok += 1
        print("PASS", name)
    else:
        bad += 1
        print("FAIL", name, str(extra)[:240])


def post(url, payload, headers=None):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST")
    req.add_header("content-type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read().decode())


def api(method, path, token, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(EDGE + path, data=data, method=method)
    req.add_header("authorization", "Bearer " + token)
    req.add_header("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
    if data is not None:
        req.add_header("content-type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")
        try:
            return e.code, json.loads(raw or "{}")
        except json.JSONDecodeError:
            return e.code, {"raw": raw[:200]}


def session_payload():
    data = post(f"{SUPA}/auth/v1/token?grant_type=password", {"email": EMAIL, "password": PASSWORD},
                {"apikey": ANON})
    user = data.get("user") or {}
    return {
        "access_token": data["access_token"],
        "refresh_token": data.get("refresh_token", ""),
        "expires_at": int(time.time() * 1000) + 3000 * 1000,
        "user": user or {"id": "", "email": EMAIL, "user_metadata": {"full_name": "Lamp 확인"}},
    }


def main():
    os.makedirs(SHOTS, exist_ok=True)
    sess = session_payload()
    token = sess["access_token"]
    status, _ = api("DELETE", "/api/sites/" + SLUG, token)
    print("정리(기존 잔여 사이트):", status)

    with sync_playwright() as pw:
        launch_env = dict(os.environ)
        if os.environ.get("LAMP_BROWSER_LIBS"):
            launch_env["LD_LIBRARY_PATH"] = os.environ["LAMP_BROWSER_LIBS"]
        b = pw.chromium.launch(env=launch_env)
        ctx = b.new_context(viewport={"width": 1440, "height": 960})
        ctx.add_init_script("window.localStorage.setItem('lamp:session', %s)" % json.dumps(json.dumps(sess)))
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

        # 1) 새 사이트 화면
        page.goto(BASE + "/#/new", wait_until="networkidle")
        page.wait_for_timeout(1500)
        check("새 사이트 화면 열림", page.locator("[data-ns-slug]").count() == 1, page.locator("#view").inner_text()[:120])
        page.fill("[data-ns-name]", "라이브 확인")
        page.wait_for_timeout(400)
        page.fill("[data-ns-slug]", SLUG)
        page.wait_for_timeout(1200)
        check("주소 사용 가능 확인", "사용할 수 있는" in page.locator("[data-slug-state]").inner_text(),
              page.locator("[data-slug-state]").inner_text())

        # 2) 코드로 배포
        page.click('[data-src="code"]')
        page.wait_for_timeout(200)
        page.click('[data-act="fill-starter"]')
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(SHOTS, "live-new-form.png"), full_page=True)
        page.click('[data-act="create"]')
        page.wait_for_selector(".ns-done", timeout=25000)
        page.wait_for_timeout(600)
        check("배포 완료 화면", page.locator(".ns-done").count() == 1)
        url = page.locator(".ns-done__url").inner_text().strip()
        check("새 주소 표시", SLUG in url, url)
        page.screenshot(path=os.path.join(SHOTS, "live-new-done.png"), full_page=True)

        # 3) 새 주소가 실제로 열리는가
        res = page.goto(f"{EDGE}/{SLUG}/", wait_until="domcontentloaded")
        check("새 사이트 200", res.status == 200, res.status if res else "no response")
        body = page.locator("body").inner_text()
        check("새 사이트 내용", "여기서부터 시작하세요" in body, body[:120])
        page.screenshot(path=os.path.join(SHOTS, "live-new-site.png"))

        # 4) 대시보드·목록에 새 사이트 반영
        page.goto(BASE + "/#/dashboard", wait_until="networkidle")
        page.wait_for_timeout(1800)
        check("대시보드 업데이트 카드", "기존 사이트 업데이트" in page.locator("#view").inner_text())
        check("목록에 새 사이트", f"#/site/{SLUG}" in page.content())
        page.screenshot(path=os.path.join(SHOTS, "live-dashboard-after.png"), full_page=True)

        # 5) 기존 사이트 업데이트(템플릿 → v2)
        page.goto(BASE + f"/#/site/{SLUG}/deploy", wait_until="networkidle")
        page.wait_for_timeout(1200)
        check("사이트 배포 탭 안내", page.locator(".deploy-for").count() == 1)
        page.click('[data-act="open-templates"]')
        page.wait_for_timeout(500)
        page.locator('[data-act="tpl-use"]').first.click()
        page.wait_for_selector("[data-panel-host] .note--ok", timeout=25000)
        page.wait_for_timeout(1200)
        host_text = page.locator("[data-panel-host]").inner_text()
        check("기존 사이트 배포 완료", "배포 완료" in host_text, host_text[:140])
        res = page.goto(f"{EDGE}/{SLUG}/", wait_until="domcontentloaded")
        check("업데이트 반영 200", res.status == 200, res.status if res else "no response")
        updated = page.locator("body").inner_text()
        check("업데이트 내용 반영", "여기서부터" not in updated and len(updated) > 40, updated[:120])
        page.screenshot(path=os.path.join(SHOTS, "live-site-updated.png"))

        # 6) 정리 — 테스트 사이트 삭제
        status, body_json = api("DELETE", "/api/sites/" + SLUG, token)
        check("테스트 사이트 삭제", status == 200, (status, body_json))
        page.wait_for_timeout(800)
        res = page.goto(f"{EDGE}/{SLUG}/", wait_until="domcontentloaded")
        check("삭제 후 404", res.status == 404, res.status if res else "no response")

        real_errors = [e for e in errors if "favicon" not in e.lower()
                       and "status of 404" not in e]   # 마지막 삭제 확인용 404
        check("콘솔 오류 없음", not real_errors, real_errors[:3])
        b.close()

    print(f"\n{ok}/{ok + bad} 통과 (slug={SLUG})")
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
