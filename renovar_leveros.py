import time
import requests
from playwright.sync_api import sync_playwright

# Preencha com os seus dados:
WEBPRICE_URL = "https://webprice-climario.pages.dev/"  # URL do seu painel WebPrice
LEVEROS_EMAIL = "comercial.mbclima@gmail.com"
LEVEROS_SENHA = "15258469"

LEVEROS_BASE = "https://www.vendas.leveros.com.br"

def extrair_token_json(data: dict) -> str:
    if not isinstance(data, dict):
        return ""
    candidatos = [
        data.get("token"),
        data.get("sessao"),
        data.get("session"),
        data.get("access_token"),
        data.get("hash"),
        (data.get("cliente") or {}).get("token"),
        (data.get("cliente") or {}).get("sessao"),
        (data.get("dados") or {}).get("token"),
        (data.get("conteudo") or {}).get("token"),
    ]
    for c in candidatos:
        if isinstance(c, str) and c.strip():
            val = c.strip()
            return val if val.startswith("Bearer ") else f"Bearer {val}"
    return ""


def main():
    # 1. Busca o ID do canal Leveros no seu WebPrice
    r_canais = requests.get(f"{WEBPRICE_URL.rstrip('/')}/api/sessao-b2b", timeout=15)
    r_canais.raise_for_status()
    canais = r_canais.json().get("canais", [])
    canal_leveros = next((c for c in canais if "leveros" in c.get("slug", "").lower()), None)

    if not canal_leveros:
        raise RuntimeError("Canal 'leveros_b2b' não encontrado no WebPrice.")

    auth_capturado = {"token": ""}
    login_ok = {"status": False}

    # 2. Abre o navegador real, faz login e captura cookies + token
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="msedge", headless=False)
        except Exception:
            browser = p.chromium.launch(headless=False)

        context = browser.new_context(locale="pt-BR")
        page = context.new_page()

        def on_request(req):
            if "vendas.leveros.com.br/api/" in req.url:
                auth = req.headers.get("authorization", "")
                if auth and not auth_capturado["token"]:
                    auth_capturado["token"] = auth

        def on_response(resp):
            if "/checkout/login" in resp.url and resp.status == 200:
                login_ok["status"] = True
                try:
                    token = extrair_token_json(resp.json())
                    if token:
                        auth_capturado["token"] = token
                except Exception:
                    pass

        page.on("request", on_request)
        page.on("response", on_response)

        print("Abrindo Leveros Integra...")
        page.goto(f"{LEVEROS_BASE}/", wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(2500)

        campo_senha = page.locator('input[type="password"]:visible')
        if campo_senha.count() == 0:
            gatilho = page.locator('a, button, span').filter(
                has_text="Entrar"
            ).first
            if gatilho.count() > 0:
                gatilho.click()
                page.wait_for_timeout(1500)

        campo_senha = page.locator('input[type="password"]:visible').first
        campo_senha.wait_for(state="visible", timeout=15000)

        campo_usuario = page.locator(
            'input[type="email"]:visible, input[name*="email" i]:visible, '
            'input[name*="login" i]:visible, input[type="text"]:visible'
        ).first

        print("Preenchendo usuário e senha...")
        campo_usuario.fill(LEVEROS_EMAIL)
        campo_senha.fill(LEVEROS_SENHA)
        campo_senha.press("Enter")

        inicio = time.time()
        while time.time() - inicio < 15:
            if login_ok["status"]:
                break
            page.wait_for_timeout(500)

        page.wait_for_timeout(2000)

        cookies = context.cookies(LEVEROS_BASE)
        cookie_raw = "; ".join(f"{c['name']}={c['value']}" for c in cookies)
        browser.close()

    if not cookie_raw and not auth_capturado["token"]:
        raise RuntimeError("Não foi possível capturar cookies após o login.")

    # 3. Envia a sessão autenticada para o WebPrice (Supabase)
    r_save = requests.post(
        f"{WEBPRICE_URL.rstrip('/')}/api/sessao-b2b",
        json={
            "canal_id": canal_leveros["id"],
            "cookie_raw": cookie_raw,
            "authorization": auth_capturado["token"],
        },
        timeout=15,
    )
    r_save.raise_for_status()
    print("Sessão Leveros ativada com sucesso no WebPrice!")


if __name__ == "__main__":
    main()