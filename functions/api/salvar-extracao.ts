import { Env, sbFetch } from "../_shared/supabase";

export const onRequestGet = async ({
  request,
  env,
}: {
  request: Request;
  env: Env;
}) => {
  try {
    const url = new URL(request.url);
    const extratorId = url.searchParams.get("extrator_id");
    const todos = url.searchParams.get("todos") === "true";

    let query = "extrator_itens?order=empresa.asc,categoria.asc,descricao.asc&limit=1000";
    if (!todos && extratorId) {
      query = `extrator_itens?extrator_id=eq.${Number(extratorId)}&order=id.asc&limit=1000`;
    }

    const items = await sbFetch<any[]>(env, query);
    return Response.json({ ok: true, items: items || [] });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao carregar dados do banco" },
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
    const extratorId = Number(body.extrator_id);
    const empresa = String(body.empresa || "").trim();
    const categoria = String(body.categoria || "").trim();
    const urlOrigem = String(body.url || "").trim();
    const cep = String(body.cep || "21020125").replace(/\D/g, "").trim() || "21020125";
    const items: any[] = Array.isArray(body.items) ? body.items : [];

    if (!extratorId || items.length === 0) {
      return Response.json(
        { ok: false, erro: "Nenhum item extraído para gravar no banco." },
        { status: 400 }
      );
    }

    const agora = new Date().toISOString();

    // 1. Substitui o snapshot atual da categoria em webprice.extrator_itens
    await sbFetch(env, `extrator_itens?extrator_id=eq.${extratorId}`, {
      method: "DELETE",
    });

    const linhasSnapshot = items.map((it) => ({
      extrator_id: extratorId,
      empresa,
      categoria,
      sku: String(it.sku || "").trim(),
      ean: String(it.ean || "").trim(),
      descricao: String(it.descricao || "").trim(),
      marca: String(it.marca || "").trim(),
      preco_avista:
        it.preco_avista !== null && it.preco_avista !== undefined
          ? Number(it.preco_avista)
          : null,
      preco_parcelado:
        it.preco_parcelado !== null && it.preco_parcelado !== undefined
          ? Number(it.preco_parcelado)
          : null,
      parcelas_texto: String(it.parcelas_texto || "").trim(),
      frete_valor:
        it.frete_valor !== null && it.frete_valor !== undefined
          ? Number(it.frete_valor)
          : null,
      frete_prazo: String(it.frete_prazo || "").trim(),
      frete_transportadora: String(it.frete_transportadora || "").trim(),
      em_estoque: Boolean(it.em_estoque),
      link: String(it.link || "").trim(),
      cep_referencia: cep,
      atualizado_em: agora,
    }));

    // Insere em blocos de 200 registros para evitar limite de payload
    for (let i = 0; i < linhasSnapshot.length; i += 200) {
      await sbFetch(env, "extrator_itens", {
        method: "POST",
        body: linhasSnapshot.slice(i, i + 200),
      });
    }

    // 2. Atualiza metadados da última execução no extrator
    await sbFetch(env, `extratores?id=eq.${extratorId}`, {
      method: "PATCH",
      body: {
        total_itens: linhasSnapshot.length,
        ultimo_run_em: agora,
      },
    });

    // 3. Sincroniza produtos com EAN válido nas tabelas históricas existentes
    const unicosPorEan = new Map<string, any>();
    for (const it of linhasSnapshot) {
      if (/^\d{8,14}$/.test(it.ean) && !unicosPorEan.has(it.ean)) {
        unicosPorEan.set(it.ean, it);
      }
    }

    const listaEans = Array.from(unicosPorEan.values());
    if (listaEans.length > 0) {
      try {
        const canais = await sbFetch<any[]>(env, "canais?ativo=eq.true&order=id.asc");
        let hostAlvo = "";
        try {
          hostAlvo = new URL(urlOrigem).host.replace(/^www\./, "").toLowerCase();
        } catch {
          hostAlvo = "";
        }

        const canalMatch = (canais || []).find((c) => {
          try {
            return (
              new URL(c.url_base).host.replace(/^www\./, "").toLowerCase() ===
              hostAlvo
            );
          } catch {
            return false;
          }
        });

        await sbFetch(env, "produtos?on_conflict=ean", {
          method: "POST",
          prefer: "resolution=merge-duplicates",
          body: listaEans.map((it) => ({
            ean: it.ean,
            sku_climario:
              canalMatch?.slug === "climario_b2c" ? it.sku || null : null,
            descricao: it.descricao || `Produto EAN ${it.ean}`,
            marca: it.marca || null,
            categoria: categoria || null,
            monitorar_auto: true,
          })),
        });

        if (canalMatch) {
          await sbFetch(env, "mapeamento_canais?on_conflict=ean,canal_id", {
            method: "POST",
            prefer: "resolution=merge-duplicates",
            body: listaEans.map((it) => ({
              ean: it.ean,
              canal_id: canalMatch.id,
              id_interno_site: it.sku || null,
              url_produto: it.link || null,
              atualizado_em: agora,
            })),
          });

          const histRows = listaEans
            .filter(
              (it) => it.preco_avista !== null || it.preco_parcelado !== null
            )
            .map((it) => ({
              ean: it.ean,
              canal_id: canalMatch.id,
              preco_avista: it.preco_avista,
              preco_parcelado: it.preco_parcelado,
              em_estoque: it.em_estoque,
              cep_referencia: cep,
            }));

          if (histRows.length > 0) {
            await sbFetch(env, "historico_precos", {
              method: "POST",
              body: histRows,
            });
          }
        }
      } catch {
        // Mantém sucesso mesmo se o canal não estiver na tabela legada
      }
    }

    return Response.json({
      ok: true,
      total_salvo: linhasSnapshot.length,
      total_eans_historico: listaEans.length,
      atualizado_em: agora,
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao salvar extração no banco" },
      { status: 500 }
    );
  }
};