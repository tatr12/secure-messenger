"""Local VØIDEN smoke test against Compose, Mailpit and Vite."""

import argparse
import io
import math
import html
import re
import secrets
import struct
import wave
import time
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


def require_status(response, expected):
    assert response.status == expected, f"HTTP {response.status}, expected {expected}"
    return response


def mail_link(api, mailpit, email, origin):
    for _ in range(25):
        inbox = require_status(api.get(f"{mailpit}/api/v1/messages"), 200).json()
        for item in inbox["messages"]:
            if email not in {recipient["Address"] for recipient in item["To"]}:
                continue
            message = require_status(
                api.get(f"{mailpit}/api/v1/message/{item['ID']}"), 200
            ).json()
            link = re.search(r'href="([^"]+)"', message["HTML"])
            assert link, "Verification email has no link"
            url = html.unescape(link.group(1))
            parsed = urlparse(url)
            assert f"{parsed.scheme}://{parsed.netloc}" == origin
            assert parsed.path == "/verify"
            return url
        time.sleep(0.2)
    raise AssertionError("Verification email did not arrive")


def authenticate(page, origin, mailpit, username, password, check_rejections):
    email = f"{username}@example.com"
    page.goto(origin)
    assert page.evaluate("isSecureContext")
    page.get_by_role("button", name="Нет аккаунта? Создать аккаунт").click()
    page.get_by_placeholder("Логин", exact=True).fill(username)
    page.get_by_placeholder("Email").fill(email)
    if check_rejections:
        page.get_by_placeholder("Пароль", exact=True).fill("short")
        page.get_by_placeholder("Подтвердите пароль").fill("short")
        with page.expect_response(f"{origin}/register") as invalid:
            page.get_by_role("button", name="Создать аккаунт", exact=True).click()
        require_status(invalid.value, 422)
        expect(
            page.get_by_text("String should have at least 8 characters")
        ).to_be_visible()
    page.get_by_placeholder("Пароль", exact=True).fill(password)
    page.get_by_placeholder("Подтвердите пароль").fill(password)
    with page.expect_response(f"{origin}/register") as registration:
        page.get_by_role("button", name="Создать аккаунт", exact=True).click()
    response = require_status(registration.value, 201)
    registration_data = response.request.post_data_json
    assert registration_data["key_envelope"]["version"] == 2

    api = page.request
    if check_rejections:
        require_status(
            api.post(
                f"{origin}/login",
                data={
                    "username": username,
                    "password": password,
                },
            ),
            403,
        )
        require_status(api.get(f"{origin}/api/verify?token=missing-smoke-token"), 400)

    verification_url = mail_link(api, mailpit, email, origin)
    verification_requests = []
    page.on(
        "request",
        lambda request: (
            verification_requests.append(request)
            if urlparse(request.url).path == "/api/verify"
            else None
        ),
    )
    page.goto(verification_url)
    expect(page.get_by_text("Email verified successfully")).to_be_visible()
    assert len(verification_requests) == 1, "Duplicate verification request"
    if check_rejections:
        require_status(
            api.get(f"{origin}/api/verify?{urlparse(verification_url).query}"), 200
        )
        require_status(api.post(f"{origin}/register", data=registration_data), 400)
        require_status(
            api.post(
                f"{origin}/login",
                data={
                    "username": username,
                    "password": "Invalid-smoke-password",
                },
            ),
            401,
        )

    headers = login(page, origin, username, password)
    print(
        f"PASS browser registration, Mailpit, verification, key unlock and login ({username})",
        flush=True,
    )
    return headers


def login(page, origin, username, password):
    page.get_by_placeholder("Логин", exact=True).fill(username)
    page.get_by_placeholder("Пароль", exact=True).fill(password)
    with page.expect_response(f"{origin}/login") as login:
        page.get_by_role("button", name="Войти", exact=True).click()
    token = require_status(login.value, 200).json()["access_token"]
    expect(page.get_by_role("button", name="Чаты", exact=True)).to_be_visible()
    cookies = page.context.cookies()
    assert any(
        cookie["httpOnly"] and cookie["sameSite"] == "Strict" for cookie in cookies
    )
    return {"Authorization": f"Bearer {token}"}


def open_chat(page, username):
    page.get_by_role("button", name="Контакты", exact=True).click()
    page.get_by_placeholder("Найти пользователя").fill(username)
    page.get_by_role("button", name="Написать", exact=True).first.click()
    expect(page.get_by_role("textbox", name="Сообщение")).to_be_visible()


def send_text(page, value):
    page.get_by_role("textbox", name="Сообщение").fill(value)
    page.get_by_role("button", name="Отправить", exact=True).click()


def message(page, value):
    return page.locator(".message-card").filter(has_text=value).first


def messaging(alice, bob, sid, alice_name, bob_name, origin, alice_auth, password):
    open_chat(alice, bob_name)
    outgoing = f"Encrypted hello {sid}"
    send_text(alice, outgoing)
    expect(message(alice, outgoing)).to_be_visible()
    expect(
        message(alice, outgoing).locator(".message-status--delivered")
    ).to_be_visible()
    expect(
        bob.locator(".chat-list__item").filter(has_text=outgoing).first
    ).to_be_visible()
    open_chat(bob, alice_name)
    expect(message(bob, outgoing)).to_be_visible()
    expect(message(alice, outgoing).locator(".message-status--read")).to_be_visible()
    incoming = f"Encrypted reply {sid}"
    send_text(bob, incoming)
    expect(message(alice, incoming)).to_be_visible()
    history = require_status(
        alice.request.get(
            f"{origin}/history/page",
            headers=alice_auth,
        ),
        200,
    ).json()
    assert any(row["version"] == 2 for row in history["messages"])
    assert outgoing not in str(history) and incoming not in str(history)
    alice.reload()
    # Reload discards in-memory decryption keys. Unlock them with a normal login.
    alice_auth.update(login(alice, origin, alice_name, password))
    open_chat(alice, bob_name)
    expect(message(alice, incoming)).to_be_visible()


def message_actions(alice, bob, run_id):
    original = f"Editable message {run_id}"
    updated = f"Edited message {run_id}"
    send_text(alice, original)
    expect(message(bob, original)).to_be_visible()

    def menu(page, text):
        message(page, text).get_by_role("button", name="Действия с сообщением").click()
        return page.get_by_role("menu")

    menu(alice, original).get_by_role("menuitem", name="Редактировать").click()
    send_text(alice, updated)
    expect(message(bob, updated)).to_be_visible()

    menu(bob, updated).locator(".message-card__reaction-picker button").first.click()
    expect(message(alice, updated).locator(".message-card__reactions")).to_be_visible()

    menu(bob, updated).get_by_role("menuitem", name="Ответить").click()
    reply = f"Reply to edited message {run_id}"
    send_text(bob, reply)
    expect(message(alice, reply).locator(".message-card__reply")).to_contain_text(
        updated
    )

    menu(alice, updated).get_by_role("menuitem", name="Удалить").click()
    alice.get_by_role("button", name="У всех", exact=True).click()
    expect(
        bob.locator(".message-card__text").get_by_text(updated, exact=True)
    ).to_have_count(0)


def media(alice, bob, origin, a_headers, b_headers, outsider, run_id):
    plain = f"Private attachment {run_id}".encode()
    picker = alice.locator('input[type="file"]').last
    with alice.expect_response(
        lambda response: (
            urlparse(response.url).path.startswith("/attachments/")
            and response.request.method == "POST"
        )
    ) as upload:
        picker.set_input_files(
            {"name": "sample.txt", "mimeType": "text/plain", "buffer": plain}
        )
        alice.get_by_role("button", name="Отправить", exact=True).click()
    identifier = require_status(upload.value, 201).json()["id"]
    expect(bob.locator(".message-card").filter(has_text="sample.txt")).to_be_visible()
    url = f"{origin}/attachments/{identifier}"
    ciphertext = require_status(bob.request.get(url, headers=b_headers), 200).body()
    assert len(ciphertext) == len(plain) + 16 and plain not in ciphertext
    assert (
        require_status(alice.request.get(url, headers=a_headers), 200).body()
        == ciphertext
    )
    require_status(bob.request.get(url), 401)
    require_status(bob.request.get(url, headers=outsider), 404)
    expect(bob.get_by_text("sample.txt", exact=True).first).to_be_visible()


def visual_media(alice, bob):
    png = alice.evaluate("""() => {
        const canvas = document.createElement('canvas');
        canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
        return Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0));
    }""")
    webm = alice.evaluate("""async () => {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        const stream = canvas.captureStream(12);
        const recorder = new MediaRecorder(stream, {mimeType: 'video/webm'});
        const chunks = [];
        const stopped = new Promise(resolve => recorder.onstop = resolve);
        recorder.ondataavailable = ({data}) => chunks.push(data);
        recorder.start();
        const timer = setInterval(() => {
            context.fillStyle = Math.random() > 0.5 ? 'blue' : 'green';
            context.fillRect(0, 0, canvas.width, canvas.height);
        }, 80);
        await new Promise(resolve => setTimeout(resolve, 750));
        clearInterval(timer);
        recorder.stop();
        await stopped;
        stream.getTracks().forEach(track => track.stop());
        return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    }""")

    def upload(filename, mime, contents):
        with alice.expect_response(
            lambda response: (
                urlparse(response.url).path.startswith("/attachments/")
                and response.request.method == "POST"
            )
        ) as response:
            alice.locator('input[type="file"]').last.set_input_files(
                {
                    "name": filename,
                    "mimeType": mime,
                    "buffer": bytes(contents),
                }
            )
            alice.get_by_role("button", name="Отправить", exact=True).click()
        require_status(response.value, 201)

    upload("smoke.png", "image/png", png)
    image = bob.get_by_alt_text("Расшифрованное изображение: smoke.png")
    expect(image).to_be_visible()
    assert (
        image.evaluate("element => element.decode().then(() => element.naturalWidth)")
        > 0
    )

    upload("smoke.webm", "video/webm", webm)
    player = bob.locator("video.message-card__video").last
    expect(player).to_be_visible()
    player.evaluate("element => { element.muted = true; return element.play(); }")
    bob.wait_for_function(
        "() => [...document.querySelectorAll('video.message-card__video')].some(video => video.currentTime > 0)"
    )

    bob.get_by_role("button", name="Действия чата").click()
    bob.get_by_role("menuitem", name="Медиа и файлы").click()
    gallery = bob.get_by_role("dialog", name="Медиа и файлы")
    expect(gallery).to_be_visible()
    try:
        expect(
            gallery.get_by_role("button", name="Открыть видео: smoke.webm")
        ).to_be_visible()
    finally:
        gallery.get_by_role("button", name="Закрыть", exact=True).click()


def rotate_key(alice, bob, origin, alice_name, bob_name, owner, password, run_id):
    bob.get_by_title("Посмотреть профиль").click()
    expect(bob.get_by_text("SHA-256 отпечаток ключа")).to_be_visible()
    bob.get_by_role("button", name="Я сверил(а) этот отпечаток").click()
    expect(bob.locator(".partner-profile__security.is-verified")).to_be_visible()
    bob.keyboard.press("Escape")

    alice.get_by_role("button", name="Настройки", exact=True).click()
    alice.get_by_role("button", name="Шифрование", exact=True).click()
    alice.get_by_role("button", name="Обновить ключ", exact=True).click()
    alice.get_by_label("Подтвердите пароль аккаунта").fill(password)
    with alice.expect_response(f"{origin}/me/e2ee-keys/rotate") as response:
        alice.get_by_role("button", name="Подтвердить и обновить").click()
    rotated = require_status(response.value, 200).json()
    active_id = rotated["active_key"]["key_id"]
    assert rotated["retired_key_id"] != active_id

    bob.get_by_title("Посмотреть профиль").click()
    expect(bob.locator(".partner-profile__security.is-changed")).to_be_visible()
    alice.reload()
    owner.update(login(alice, origin, alice_name, password))
    open_chat(alice, bob_name)
    expect(message(alice, f"Encrypted hello {run_id}")).to_be_visible()


def voice(alice, bob):
    alice.get_by_role("button", name="Записать голосовое сообщение").click()
    expect(alice.get_by_role("button", name="Остановить запись")).to_be_visible()
    time.sleep(1.3)
    alice.get_by_role("button", name="Остановить запись").click()
    alice.get_by_role("button", name="Отправить", exact=True).click()
    play = bob.get_by_role("button", name="Воспроизвести голосовое").last
    expect(play).to_be_visible()
    play.click()
    expect(
        bob.get_by_role("button", name="Поставить голосовое на паузу").last
    ).to_be_visible()


def call(alice, bob, video=False, reject=False):
    name = "Видеозвонок" if video else "Аудиозвонок"
    caller = alice.get_by_role("dialog", name=name)
    dialog = bob.get_by_role("dialog", name=name)
    stage = "start call"
    try:
        alice.get_by_role("button", name=name, exact=True).click()
        stage = "incoming offer"
        expect(dialog).to_be_visible()
        if reject:
            dialog.get_by_role("button", name="Отклонить").click()
            expect(caller).to_have_count(0)
            return
        stage = "ICE connection"
        dialog.get_by_role("button", name="Принять").click()
        mute = caller.get_by_role("button", name="Выключить микрофон")
        expect(mute).to_be_visible()
        stage = "remote media"
        media_selector = "video.audio-call__remote-video" if video else "audio"
        bob.wait_for_function(
            "({selector, kind}) => [...document.querySelectorAll(selector)].some(element => "
            "element.srcObject?.getTracks().some(track => "
            "track.kind === kind && track.readyState === 'live' && !track.muted) && "
            "(kind === 'audio' || element.videoWidth > 0))",
            arg={"selector": media_selector, "kind": "video" if video else "audio"},
        )
        stage = "mute and end call"
        mute.click()
        caller.get_by_role("button", name="Включить микрофон").click()
        caller.get_by_role("button", name="Завершить", exact=True).click()
        expect(dialog).to_have_count(0)
    except Exception as error:
        for label in ["Отменить", "Завершить"]:
            button = caller.get_by_role("button", name=label, exact=True)
            if button.is_visible():
                button.click()
                break
        raise AssertionError(f"{stage}: {type(error).__name__}") from None


def channels(api, origin, run_id, owner, member):
    slug = f"smoke_{run_id}"
    url = f"{origin}/channels/{slug}"
    require_status(
        api.post(
            f"{origin}/channels",
            headers=owner,
            data={
                "slug": slug,
                "title": f"Smoke {run_id}",
            },
        ),
        201,
    )
    results = require_status(
        api.get(f"{origin}/channels", headers=member, params={"query": slug}), 200
    ).json()
    assert any(channel["slug"] == slug for channel in results)
    require_status(api.post(f"{url}/subscribe", headers=member), 200)
    require_status(
        api.post(f"{url}/posts", headers=member, data={"body": "Forbidden"}), 403
    )
    post = require_status(
        api.post(
            f"{url}/posts",
            headers=owner,
            data={"body": "Smoke publication"},
        ),
        201,
    ).json()
    reaction = require_status(
        api.put(
            f"{url}/posts/{post['id']}/reaction",
            headers=member,
            data={"reaction": "like"},
        ),
        200,
    ).json()
    assert reaction["likes"] == 1
    require_status(api.delete(f"{url}/subscribe", headers=member), 204)
    private_slug = f"{slug}_private"
    require_status(
        api.post(
            f"{origin}/channels",
            headers=owner,
            data={
                "slug": private_slug,
                "title": "Private smoke",
                "visibility": "private",
            },
        ),
        201,
    )
    require_status(api.get(f"{origin}/channels/{private_slug}", headers=member), 404)


def sessions(playwright, page, origin, username, password):
    token = require_status(page.request.post(f"{origin}/session/refresh"), 200).json()
    headers = {"Authorization": f"Bearer {token['access_token']}"}
    device = playwright.request.new_context()
    try:
        device_token = require_status(
            device.post(
                f"{origin}/login",
                data={
                    "username": username,
                    "password": password,
                },
            ),
            200,
        ).json()
        devices = require_status(
            page.request.get(f"{origin}/sessions", headers=headers), 200
        ).json()
        target = next(item for item in devices if not item["current"])
        require_status(
            page.request.delete(f"{origin}/sessions/{target['id']}", headers=headers),
            204,
        )
        require_status(
            device.get(
                f"{origin}/me",
                headers={
                    "Authorization": f"Bearer {device_token['access_token']}",
                },
            ),
            401,
        )
        require_status(device.post(f"{origin}/session/refresh"), 401)
    finally:
        device.dispose()
    require_status(page.request.post(f"{origin}/session/logout", headers=headers), 204)
    require_status(page.request.post(f"{origin}/session/refresh"), 401)


def cross_browser_media(alice, bob, origin, owner, run_id):
    png = alice.evaluate("""() => {
        const canvas = document.createElement('canvas');
        canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
        return Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0));
    }""")
    alice.locator('.composer input[type="file"]').set_input_files(
        {
            "name": "channel-smoke.png",
            "mimeType": "image/png",
            "buffer": bytes(png),
        }
    )
    alice.get_by_role("button", name="Отправить", exact=True).click()
    expect(
        bob.get_by_alt_text("Расшифрованное изображение: channel-smoke.png")
    ).to_be_visible()

    tone = io.BytesIO()
    with wave.open(tone, "wb") as file:
        file.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        file.writeframes(
            b"".join(
                struct.pack("<h", int(10_000 * math.sin(math.tau * 440 * index / 8000)))
                for index in range(24_000)
            )
        )
    alice.locator('.composer input[type="file"]').set_input_files(
        {
            "name": "voice-smoke.wav",
            "mimeType": "audio/wav",
            "buffer": tone.getvalue(),
        }
    )
    alice.get_by_role("button", name="Отправить", exact=True).click()

    bob.evaluate("""() => {
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        const create = Context.prototype.createBufferSource;
        Context.prototype.createBufferSource = function () {
            const source = create.call(this);
            window.smokeAnalyser = this.createAnalyser();
            source.connect(window.smokeAnalyser);
            return source;
        };
    }""")
    bob.get_by_role("button", name="Воспроизвести голосовое").last.click()
    bob.wait_for_function("""() => {
        const analyser = window.smokeAnalyser;
        if (!analyser) return false;
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);
        return samples.some(sample => Math.abs(sample) > 0.01);
    }""")
    print("PASS voice playback produces an audio signal", flush=True)

    slug = f"image_{run_id}"
    title = f"Image smoke {run_id}"
    require_status(
        alice.request.post(
            f"{origin}/channels",
            headers=owner,
            data={
                "slug": slug,
                "title": title,
                "visibility": "public",
            },
        ),
        201,
    )
    alice.get_by_role("navigation", name="Основная навигация").get_by_role(
        "button",
        name="Каналы",
        exact=True,
    ).click()
    alice.get_by_text(title, exact=True).click()
    alice.get_by_alt_text("Расшифрованное изображение: channel-smoke.png").drag_to(
        alice.get_by_placeholder("Напишите публикацию…"),
    )
    expect(alice.get_by_alt_text("Фото в черновике")).to_be_visible()
    posts_url = f"{origin}/channels/{slug}/posts"
    assert require_status(alice.request.get(posts_url, headers=owner), 200).json() == []
    with alice.expect_response(
        lambda response: response.url == posts_url and response.request.method == "POST"
    ) as publication:
        alice.get_by_role("button", name="Опубликовать", exact=True).click()
    assert require_status(publication.value, 201).json()["has_image"]
    image = alice.get_by_alt_text("Фото публикации")
    expect(image).to_be_visible()
    assert image.evaluate("el => el.decode().then(() => el.naturalWidth)") > 0
    alice.get_by_role("navigation", name="Основная навигация").get_by_role(
        "button",
        name="Чаты",
        exact=True,
    ).click()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default="http://127.0.0.1:5174")
    parser.add_argument("--mailpit", default="http://127.0.0.1:8026")
    parser.add_argument(
        "--browser",
        default="chrome",
        help="Chromium channel for the full suite, or webkit for the media scenarios",
    )
    args = parser.parse_args()
    run_id = secrets.token_hex(4)
    password = secrets.token_urlsafe(24)
    alice_name, bob_name = f"smoke_a_{run_id}", f"smoke_b_{run_id}"
    failures = []

    def check(label, run):
        try:
            run()
            print(f"PASS {label}", flush=True)
        except Exception as error:
            failures.append(label)
            # Browser exceptions can contain verification links or response data.
            detail = (
                str(error) if type(error) is AssertionError else type(error).__name__
            )
            print(f"FAIL {label}: {detail}", flush=True)

    with sync_playwright() as playwright:
        webkit = args.browser == "webkit"
        if webkit:
            browser = playwright.webkit.launch()
        else:
            browser = playwright.chromium.launch(
                channel=args.browser,
                args=[
                    "--use-fake-device-for-media-stream",
                    "--use-fake-ui-for-media-stream",
                ],
            )
        permissions = [] if webkit else ["microphone", "camera"]
        first = browser.new_context(permissions=permissions)
        second = browser.new_context(permissions=permissions)
        alice, bob = first.new_page(), second.new_page()
        for page in [alice, bob]:
            page.set_default_timeout(8_000)

        try:
            owner = authenticate(
                alice, args.origin, args.mailpit, alice_name, password, True
            )
            member = authenticate(
                bob, args.origin, args.mailpit, bob_name, password, False
            )
            if webkit:
                open_chat(alice, bob_name)
                open_chat(bob, alice_name)
                check(
                    "WebKit E2EE audio, photo drag and channel publishing",
                    lambda: cross_browser_media(
                        alice,
                        bob,
                        args.origin,
                        owner,
                        run_id,
                    ),
                )
                return bool(failures)
            guest_context = browser.new_context()
            guest_page = guest_context.new_page()
            guest_page.set_default_timeout(8_000)
            outsider = authenticate(
                guest_page,
                args.origin,
                args.mailpit,
                f"smoke_c_{run_id}",
                password,
                False,
            )
            guest_context.close()
        except Exception as error:
            print(f"FAIL authentication: {type(error).__name__}", flush=True)
            return 1

        check(
            "E2EE messaging, unread preview, receipts and history reload",
            lambda: messaging(
                alice,
                bob,
                run_id,
                alice_name,
                bob_name,
                args.origin,
                owner,
                password,
            ),
        )
        check(
            "edit, react, reply and delete for everyone",
            lambda: message_actions(alice, bob, run_id),
        )
        check(
            "encrypted file upload, access checks and opaque storage response",
            lambda: media(alice, bob, args.origin, owner, member, outsider, run_id),
        )
        check(
            "encrypted image and synthetic video playback",
            lambda: visual_media(alice, bob),
        )
        check(
            "E2EE audio signal, photo drag and channel publishing",
            lambda: cross_browser_media(
                alice,
                bob,
                args.origin,
                owner,
                run_id,
            ),
        )
        check("synthetic microphone recording and playback", lambda: voice(alice, bob))
        check("synthetic audio call and microphone toggle", lambda: call(alice, bob))
        check("reject incoming audio call", lambda: call(alice, bob, reject=True))
        check(
            "synthetic video call and remote frames",
            lambda: call(alice, bob, video=True),
        )
        check(
            "channel discovery, membership, publishing, reactions and privacy",
            lambda: channels(alice.request, args.origin, run_id, owner, member),
        )
        check(
            "verified fingerprint, key rotation and historical decryption",
            lambda: rotate_key(
                alice,
                bob,
                args.origin,
                alice_name,
                bob_name,
                owner,
                password,
                run_id,
            ),
        )
        check(
            "session refresh, device revocation and logout",
            lambda: sessions(playwright, alice, args.origin, alice_name, password),
        )

    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())
