#!/usr/bin/env python3
"""Lamp 대시보드를 Cloudflare Pages에 직접 업로드한다(wrangler 없이).

사용:
  CF_API_TOKEN=... CF_ACCOUNT_ID=... python3 deploy_pages.py [--project lamp] [--dir ..]

업로드는 3단계다: 1) 프로젝트 업로드 토큰 발급  2) /pages/assets/upload 에
blake3(내용+확장자) 키로 자산 등록  3) 매니페스트로 배포.
매니페스트만 보내면 배포는 success로 응답하지만 모든 경로가 500으로 나온다.
"""
import argparse
import base64
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.request
import uuid
from blake3 import blake3

API = "https://api.cloudflare.com/client/v4"
SKIP_DIRS = {".git", "node_modules", "tests", "worker", ".github", "docs", "downloads"}
SKIP_FILES = {"package.json", "supabase_schema.sql", ".gitignore", ".nojekyll"}


def collect(root):
    out = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for f in filenames:
            if f in SKIP_FILES or f.startswith("."):
                continue
            full = os.path.join(dirpath, f)
            rel = "/" + os.path.relpath(full, root).replace(os.sep, "/")
            with open(full, "rb") as fh:
                out[rel] = fh.read()
    return out


def post_json(url, payload, headers):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST")
    for k, v in headers.items():
        req.add_header(k, v)
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.loads(r.read().decode())


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--token", default=os.environ.get("CF_API_TOKEN"))
    p.add_argument("--account", default=os.environ.get("CF_ACCOUNT_ID"))
    p.add_argument("--project", default="lamp")
    p.add_argument("--branch", default="main")
    p.add_argument("--dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    p.add_argument("--message", default="Lamp 대시보드 배포")
    a = p.parse_args()
    if not (a.token and a.account):
        sys.exit("CF_API_TOKEN / CF_ACCOUNT_ID 필요")

    files = collect(os.path.abspath(a.dir))
    manifest = {}
    for rel, data in files.items():
        ext = os.path.splitext(rel)[1].lstrip(".").encode()
        manifest[rel] = blake3(data + ext).hexdigest()[:32]
    blobs = {}
    for key in sorted(set(manifest.values())):
        blobs[key] = next(rel for rel, k in manifest.items() if k == key)
    print("업로드 파일:", len(files), "개 / 고유 조각:", len(blobs))

    req = urllib.request.Request(f"{API}/accounts/{a.account}/pages/projects/{a.project}/upload-token")
    req.add_header("Authorization", "Bearer " + a.token)
    with urllib.request.urlopen(req, timeout=60) as r:
        jwt = json.loads(r.read().decode())["result"]["jwt"]

    UP = "https://api.cloudflare.com/client/v4/pages/assets/upload"
    keys = sorted(set(manifest.values()))
    for i in range(0, len(keys), 20):
        batch = []
        for key in keys[i:i + 20]:
            rel = blobs[key]
            data = files[rel]
            batch.append({
                "key": key,
                "value": base64.b64encode(data).decode(),
                "metadata": {"contentType": mimetypes.guess_type(rel)[0] or "application/octet-stream"},
                "base64": True,
            })
        res = post_json(UP, batch, {"Authorization": "Bearer " + jwt, "Content-Type": "application/json"})
        if not res.get("success"):
            sys.exit("자산 등록 실패: " + json.dumps(res)[:300])
        print("자산 등록:", len(batch), "개")

    boundary = "----lamp" + uuid.uuid4().hex
    body = b""
    for k, v in {"branch": a.branch, "commit_message": a.message, "manifest": json.dumps(manifest)}.items():
        body += ('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (boundary, k, v)).encode()
    body += ("--%s--\r\n" % boundary).encode()
    req = urllib.request.Request(f"{API}/accounts/{a.account}/pages/projects/{a.project}/deployments", data=body, method="POST")
    req.add_header("Authorization", "Bearer " + a.token)
    req.add_header("Content-Type", "multipart/form-data; boundary=" + boundary)
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            res = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        print("배포 실패", e.code, e.read().decode()[:600])
        sys.exit(1)
    print("배포 완료:", res["result"].get("url"), "id=", res["result"].get("id"))


if __name__ == "__main__":
    main()
