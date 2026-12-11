import { Env, sbFetch } from "../_shared/supabase";

function normStr(val: any): string {
  return String(val ?? "").trim();
}

function toCents(val: any): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (Number.isNaN(n)) return null;
  return Math.round(n * 100);
}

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

    let query =
      "extrator_itens?order=empresa.asc,categoria.asc,descricao.asc&limit=5000";
    if (!todos && extratorId) {
      query = `extrator_itens?extrator_id=eq.${Number(
        extratorId
      )}&order=id.asc&limit=5000`;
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
    const empresa = normStr(body.empresa);
    const categoria = normStr(body.categoria);
    const cep = normStr(body.cep || "21020125").replace(/\D/g, "") || "21020125";
    const completo = body.completo !== false;
    const items: any[] = Array.isArray(body.items) ? body.items : [];

    if (!extratorId || items.length === 0) {
      return Response.json(
        { ok: false, erro: "Nenhum item extraído para sincronizar." },
        { status: 400 }
      );
    }

    // 1 subrequest: carrega snapshot atual da categoria no banco
    const existentes =
      (await sbFetch<any[]>(
        env,
        `extrator_itens?extrator_id=eq.${extratorId}&select=id,sku,ean,descricao,marca,preco_avista,preco_parcelado,parcelas_texto,frete_valor,frete_prazo,frete_transportadora,em_estoque,link`
      )) || [];

    const porSku = new Map<string, any>();
    const porEan = new Map<string, any>();
    const porLink = new Map<string, any>();

    for (const row of existentes) {
      const s = normStr(row.sku);
      const e = normStr(row.ean);
      const l = normStr(row.link);
      if (s && !porSku.has(s)) porSku.set(s, row);
      if (e && !porEan.has(e)) porEan.set(e, row);
      if (l && !porLink.has(l)) porLink.set(l, row);
    }

    const agora = new Date().toISOString();
    const idsMantidos = new Set<number>();
    const novosParaInserir: any[] = [];
    const alteradosParaAtualizar: any[] = [];
    let inalterados = 0;

    for (const it of items) {
      const sku = normStr(it.sku);
      const ean = normStr(it.ean);
      const descricao = normStr(it.descricao);
      const marca = normStr(it.marca);
      const precoAvista =
        it.preco_avista !== null && it.preco_avista !== undefined
          ? Number(it.preco_avista)
          : null;
      const precoParcelado =
        it.preco_parcelado !== null && it.preco_parcelado !== undefined
          ? Number(it.preco_parcelado)
          : null;
      const parcelasTexto = normStr(it.parcelas_texto);
      const freteValor =
        it.frete_valor !== null && it.frete_valor !== undefined
          ? Number(it.frete_valor)
          : null;
      const fretePrazo = normStr(it.frete_prazo);
      const freteTransp = normStr(it.frete_transportadora);
      const emEstoque = Boolean(it.em_estoque);
      const link = normStr(it.link);

      let atual =
        (sku ? porSku.get(sku) : null) ||
        (ean ? porEan.get(ean) : null) ||
        (link ? porLink.get(link) : null);

      if (atual && idsMantidos.has(atual.id)) {
        atual = null;
      }

      const payloadBase = {
        extrator_id: extratorId,
        empresa,
        categoria,
        sku,
        ean,
        descricao,
        marca,
        preco_avista: precoAvista,
        preco_parcelado: precoParcelado,
        parcelas_texto: parcelasTexto,
        frete_valor: freteValor,
        frete_prazo: fretePrazo,
        frete_transportadora: freteTransp,
        em_estoque: emEstoque,
        link,
        cep_referencia: cep,
        atualizado_em: agora,
      };

      if (!atual) {
        novosParaInserir.push(payloadBase);
        continue;
      }

      idsMantidos.add(atual.id);

      // Só atualiza se houver diferença em SKU, EAN, Produto, Preço à Vista, Preço Parcelado ou Frete
      const mudou =
        normStr(atual.sku) !== sku ||
        normStr(atual.ean) !== ean ||
        normStr(atual.descricao) !== descricao ||
        toCents(atual.preco_avista) !== toCents(precoAvista) ||
        toCents(atual.preco_parcelado) !== toCents(precoParcelado) ||
        toCents(atual.frete_valor) !== toCents(freteValor);

      if (!mudou) {
        inalterados++;
        continue;
      }

      alteradosParaAtualizar.push({
        id: atual.id,
        ...payloadBase,
      });
    }

    // Atualiza em lote apenas os registros alterados (sem tocar nos inalterados)
    if (alteradosParaAtualizar.length > 0) {
      for (let i = 0; i < alteradosParaAtualizar.length; i += 150) {
        const lote = alteradosParaAtualizar.slice(i, i + 150);
        const idsLote = lote.map((r) => r.id).join(",");
        await sbFetch(env, `extrator_itens?id=in.(${idsLote})`, {
          method: "DELETE",
        });
        await sbFetch(env, "extrator_itens", {
          method: "POST",
          body: lote,
        });
      }
    }

    // Insere novos itens em lote
    for (let i = 0; i < novosParaInserir.length; i += 250) {
      await sbFetch(env, "extrator_itens", {
        method: "POST",
        body: novosParaInserir.slice(i, i + 250),
      });
    }

    // Remove itens que não existem mais na loja (apenas quando a varredura foi completa)
    let removidos = 0;
    if (completo) {
      const idsParaRemover = existentes
        .filter((row) => !idsMantidos.has(row.id))
        .map((row) => row.id);

      removidos = idsParaRemover.length;
      for (let i = 0; i < idsParaRemover.length; i += 150) {
        const chunk = idsParaRemover.slice(i, i + 150).join(",");
        await sbFetch(env, `extrator_itens?id=in.(${chunk})`, {
          method: "DELETE",
        });
      }
    }

    const totalAtual = completo
      ? idsMantidos.size + novosParaInserir.length
      : existentes.length + novosParaInserir.length;

    await sbFetch(env, `extratores?id=eq.${extratorId}`, {
      method: "PATCH",
      body: {
        total_itens: totalAtual,
        ultimo_run_em: agora,
      },
    });

    return Response.json({
      ok: true,
      inseridos: novosParaInserir.length,
      atualizados: alteradosParaAtualizar.length,
      inalterados,
      removidos,
      total_atual: totalAtual,
      atualizado_em: agora,
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao sincronizar com o banco" },
      { status: 500 }
    );
  }
};