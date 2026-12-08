import { Env, sbFetch } from "../_shared/supabase";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const url = new URL(request.url);
    const ean = url.searchParams.get("ean")?.replace(/\D/g, "");
    if (!ean) {
      return Response.json({ ok: false, erro: "EAN obrigatório" }, { status: 400 });
    }

    const [historico, canais] = await Promise.all([
      sbFetch<any[]>(
        env,
        `historico_precos?ean=eq.${ean}&order=coletado_em.desc&limit=100`
      ),
      sbFetch<any[]>(env, "canais?select=id,slug,nome"),
    ]);

    const canalMap = new Map((canais || []).map((c) => [c.id, c]));
    const enriquecido = (historico || []).map((h) => ({
      ...h,
      canal_nome: canalMap.get(h.canal_id)?.nome || `Canal #${h.canal_id}`,
    }));

    return Response.json({ ok: true, historico: enriquecido });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao carregar histórico" },
      { status: 500 }
    );
  }
};