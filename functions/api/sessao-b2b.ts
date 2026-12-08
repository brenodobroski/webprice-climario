import { Env, sbFetch } from "../_shared/supabase";

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  try {
    const [canaisB2B, sessoes] = await Promise.all([
      sbFetch<any[]>(env, "canais?tipo=eq.B2B&order=id.asc"),
      sbFetch<any[]>(env, "sessoes_b2b?select=canal_id,valido,atualizado_em"),
    ]);

    const sessaoMap = new Map((sessoes || []).map((s) => [s.canal_id, s]));
    const lista = (canaisB2B || []).map((c) => ({
      ...c,
      valido: sessaoMap.get(c.id)?.valido ?? false,
      atualizado_em: sessaoMap.get(c.id)?.atualizado_em ?? null,
    }));

    return Response.json({ ok: true, canais: lista });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao ler sessões B2B" },
      { status: 500 }
    );
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const body: any = await request.json();
    const canalId = Number(body.canal_id);
    const cookieRaw = String(body.cookie_raw || "").trim();
    const authHeader = String(body.authorization || "").trim();

    if (!canalId || (!cookieRaw && !authHeader)) {
      return Response.json(
        { ok: false, erro: "Informe o canal e o Cookie ou Token Authorization." },
        { status: 400 }
      );
    }

    const cookiesJson: Record<string, string> = {};
    if (cookieRaw) {
      for (const part of cookieRaw.split(";")) {
        const idx = part.indexOf("=");
        if (idx > 0) {
          const key = part.slice(0, idx).trim();
          const val = part.slice(idx + 1).trim();
          if (key) cookiesJson[key] = val;
        }
      }
    }

    const headersJson: Record<string, string> = {};
    if (authHeader) {
      headersJson["Authorization"] = authHeader;
    }

    await sbFetch(env, "sessoes_b2b?on_conflict=canal_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: {
        canal_id: canalId,
        cookies_json: cookiesJson,
        headers_json: headersJson,
        valido: true,
        atualizado_em: new Date().toISOString(),
      },
    });

    return Response.json({ ok: true });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao salvar sessão B2B" },
      { status: 500 }
    );
  }
};