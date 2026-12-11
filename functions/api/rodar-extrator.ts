import { Env } from "../_shared/supabase";
import { obterRobo } from "../_shared/robos/index";

export const onRequestPost = async ({
  request,
}: {
  request: Request;
  env: Env;
}) => {
  try {
    const body: any = await request.json();
    const roboId = String(body.robo || "climario").trim().toLowerCase();
    const url = String(body.url || "").trim();
    const cep = String(body.cep || "21020125").replace(/\D/g, "").trim() || "21020125";
    const pagina = Math.max(1, Number(body.pagina || 1));

    if (!url) {
      return Response.json(
        { ok: false, erro: "URL do extrator não informada." },
        { status: 400 }
      );
    }

    const robo = obterRobo(roboId);
    if (!robo) {
      return Response.json(
        { ok: false, erro: `Robô '${roboId}' não está registrado.` },
        { status: 404 }
      );
    }

    const resultado = await robo.executarPagina({ url, cep, pagina });

    return Response.json({
      ok: true,
      robo: robo.id,
      ...resultado,
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Falha ao executar robô" },
      { status: 500 }
    );
  }
};