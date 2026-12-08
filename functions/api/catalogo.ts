import { Env, sbFetch } from "../_shared/supabase";

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  try {
    const [produtos, precosAtuais, canais] = await Promise.all([
      sbFetch<any[]>(env, "produtos?order=criado_em.desc"),
      sbFetch<any[]>(env, "vw_precos_atuais?select=*"),
      sbFetch<any[]>(env, "canais?ativo=eq.true&order=id.asc"),
    ]);

    return Response.json({
      ok: true,
      produtos: produtos || [],
      precos: precosAtuais || [],
      canais: canais || [],
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao carregar catálogo" },
      { status: 500 }
    );
  }
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const url = new URL(request.url);
    const ean = url.searchParams.get("ean")?.replace(/\D/g, "");
    if (!ean) {
      return Response.json({ ok: false, erro: "EAN ausente" }, { status: 400 });
    }

    await sbFetch(env, `produtos?ean=eq.${ean}`, { method: "DELETE" });
    return Response.json({ ok: true });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao remover EAN" },
      { status: 500 }
    );
  }
};