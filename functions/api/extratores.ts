import { Env, sbFetch } from "../_shared/supabase";
import { listarRobos, obterRobo } from "../_shared/robos/index";

export const onRequestGet = async ({ env }: { env: Env }) => {
  try {
    let extratores = await sbFetch<any[]>(
      env,
      "extratores?order=empresa.asc,categoria.asc"
    );

    if (!Array.isArray(extratores) || extratores.length === 0) {
      const criado = await sbFetch<any[]>(env, "extratores", {
        method: "POST",
        prefer: "return=representation",
        body: {
          empresa: "Clima Rio",
          categoria: "Ar-condicionado",
          url: "https://www.climario.com.br/ar-condicionado?order=OrderByTopSaleDESC",
          robo: "climario",
          ativo: true,
        },
      });
      extratores = Array.isArray(criado) ? criado : [];
    }

    return Response.json({
      ok: true,
      extratores,
      robos: listarRobos(),
    });
  } catch (err: any) {
    return Response.json(
      {
        ok: false,
        erro: err?.message || "Erro ao carregar extratores",
        robos: listarRobos(),
      },
      { status: 500 }
    );
  }
};

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: Env;
}) => {
  try {
    const body: any = await request.json();
    const id = body.id ? Number(body.id) : null;
    const empresa = String(body.empresa || "").trim();
    const categoria = String(body.categoria || "").trim();
    const url = String(body.url || "").trim();
    const robo = String(body.robo || "climario").trim().toLowerCase();

    if (!empresa || !categoria || !url) {
      return Response.json(
        { ok: false, erro: "Preencha Empresa, Categoria e URL." },
        { status: 400 }
      );
    }

    try {
      new URL(url.startsWith("http") ? url : `https://${url}`);
    } catch {
      return Response.json(
        { ok: false, erro: "A URL informada é inválida." },
        { status: 400 }
      );
    }

    if (!obterRobo(robo)) {
      return Response.json(
        { ok: false, erro: `Robô "${robo}" não encontrado no sistema.` },
        { status: 400 }
      );
    }

    const urlNormalizada = url.startsWith("http") ? url : `https://${url}`;

    if (id) {
      const atualizado = await sbFetch<any[]>(
        env,
        `extratores?id=eq.${id}`,
        {
          method: "PATCH",
          prefer: "return=representation",
          body: {
            empresa,
            categoria,
            url: urlNormalizada,
            robo,
          },
        }
      );
      return Response.json({ ok: true, extrator: atualizado?.[0] || null });
    }

    const criado = await sbFetch<any[]>(env, "extratores", {
      method: "POST",
      prefer: "return=representation",
      body: {
        empresa,
        categoria,
        url: urlNormalizada,
        robo,
        ativo: true,
      },
    });

    return Response.json({ ok: true, extrator: criado?.[0] || null });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao salvar extrator" },
      { status: 500 }
    );
  }
};

export const onRequestDelete = async ({
  request,
  env,
}: {
  request: Request;
  env: Env;
}) => {
  try {
    const reqUrl = new URL(request.url);
    const id = Number(reqUrl.searchParams.get("id"));

    if (!id) {
      return Response.json(
        { ok: false, erro: "ID do extrator ausente." },
        { status: 400 }
      );
    }

    await sbFetch(env, `extratores?id=eq.${id}`, { method: "DELETE" });
    return Response.json({ ok: true });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao excluir extrator" },
      { status: 500 }
    );
  }
};