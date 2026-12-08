import { Env, sbFetch } from "../_shared/supabase";
import { coletarCanalVtex, ResultadoColeta } from "../_shared/coletores/vtex";
import { coletarCanalB2B } from "../_shared/coletores/b2b";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    const body: any = await request.json();
    const ean = String(body.ean || "").replace(/\D/g, "").trim();
    const cep = String(body.cep || "21020125").replace(/\D/g, "").trim();

    if (!ean || ean.length < 8) {
      return Response.json(
        { ok: false, erro: "Informe um EAN válido (8 a 14 dígitos)." },
        { status: 400 }
      );
    }

    // 1. Carrega canais ativos e cache de mapeamento do EAN
    const [canais, mapeamentos, prodExistente] = await Promise.all([
      sbFetch<any[]>(env, "canais?ativo=eq.true&order=id.asc"),
      sbFetch<any[]>(env, `mapeamento_canais?ean=eq.${ean}`),
      sbFetch<any[]>(env, `produtos?ean=eq.${ean}`),
    ]);

    const cacheMap = new Map<number, any>();
    for (const m of mapeamentos || []) {
      cacheMap.set(m.canal_id, m);
    }

    // 2. Coleta todos os canais simultaneamente
    const promessas = (canais || []).map((canal) => {
      if (canal.tipo === "B2B") {
        return coletarCanalB2B(env, canal, ean, cep);
      }
      return coletarCanalVtex(canal, ean, cep, cacheMap.get(canal.id));
    });

    const resultados: ResultadoColeta[] = await Promise.all(promessas);

    // 3. Descobre metadados do produto (prioriza o que veio na requisição ou da Clima Rio)
    const infoColetada =
      resultados.find((r) => r.canal_slug === "climario_b2c")?.produto_info ||
      resultados.find((r) => r.produto_info?.descricao)?.produto_info;

    const produtoAtual = prodExistente?.[0];
    const produtoPayload = {
      ean,
      sku_climario:
        body.sku_climario?.trim() || produtoAtual?.sku_climario || null,
      descricao:
        body.descricao?.trim() ||
        produtoAtual?.descricao ||
        infoColetada?.descricao ||
        `Produto EAN ${ean}`,
      marca: body.marca?.trim() || produtoAtual?.marca || infoColetada?.marca || null,
      categoria:
        body.categoria?.trim() ||
        produtoAtual?.categoria ||
        infoColetada?.categoria ||
        null,
      monitorar_auto: true,
    };

    await sbFetch(env, "produtos?on_conflict=ean", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: produtoPayload,
    });

    // 4. Atualiza cache De-Para e insere preços no histórico
    const mapeamentosUpsert: any[] = [];
    const historicoInsert: any[] = [];

    for (const r of resultados) {
      if (r.id_interno_site || r.url_produto) {
        mapeamentosUpsert.push({
          ean,
          canal_id: r.canal_id,
          id_interno_site: r.id_interno_site,
          url_produto: r.url_produto,
          atualizado_em: new Date().toISOString(),
        });
      }

      if (r.preco_avista !== null || r.preco_parcelado !== null) {
        historicoInsert.push({
          ean,
          canal_id: r.canal_id,
          preco_avista: r.preco_avista,
          preco_parcelado: r.preco_parcelado,
          em_estoque: r.em_estoque,
          cep_referencia: cep,
        });
      }
    }

    if (mapeamentosUpsert.length > 0) {
      await sbFetch(env, "mapeamento_canais?on_conflict=ean,canal_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates",
        body: mapeamentosUpsert,
      });
    }

    if (historicoInsert.length > 0) {
      await sbFetch(env, "historico_precos", {
        method: "POST",
        body: historicoInsert,
      });
    }

    return Response.json({
      ok: true,
      ean,
      cep,
      produto: produtoPayload,
      resultados,
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro interno ao consultar EAN" },
      { status: 500 }
    );
  }
};