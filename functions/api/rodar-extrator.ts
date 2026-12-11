export interface ItemExtraido {
  sku: string;
  ean: string;
  descricao: string;
  marca: string;
  preco_avista: number | null;
  preco_parcelado: number | null;
  parcelas_texto: string;
  frete_valor: number | null;
  frete_prazo: string;
  frete_transportadora: string;
  em_estoque: boolean;
  link: string;
}

export const ROBOS_DISPONIVEIS = [
  {
    id: "climario",
    nome: "VTEX / Clima Rio",
    descricao:
      "Extrai catálogo, preços à vista/parcelado, EAN e calcula frete por CEP via API VTEX.",
  },
];

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function formatarPrazoVtex(estimate: string): string {
  const raw = String(estimate || "").trim().toLowerCase();
  if (!raw) return "";
  const m = raw.match(/^(\d+)\s*(bd|d|w)$/);
  if (!m) return raw;
  const qtd = Number(m[1]);
  const un = m[2];
  if (un === "bd") return qtd === 1 ? "1 dia útil" : `${qtd} dias úteis`;
  if (un === "d") return qtd === 1 ? "1 dia" : `${qtd} dias`;
  if (un === "w") return qtd === 1 ? "1 semana" : `${qtd} semanas`;
  return raw;
}

function formatarMoedaBr(valor: number): string {
  return valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function extrairPrecosVtex(offer: any): {
  precoAvista: number | null;
  precoParcelado: number | null;
  parcelasTexto: string;
} {
  const precoBase =
    typeof offer?.Price === "number" && offer.Price > 0 ? offer.Price : null;
  const installments: any[] = Array.isArray(offer?.Installments)
    ? offer.Installments
    : [];

  let precoAvista: number | null = precoBase;
  let melhorParcelado: any = null;

  for (const inst of installments) {
    const numParc = Number(inst?.NumberOfInstallments || 1);
    const total = Number(
      inst?.TotalValuePlusInterestRate ??
        (inst?.Value ? inst.Value * numParc : 0)
    );
    const juros = Number(inst?.InterestRate || 0);
    const sistema = String(inst?.PaymentSystemName || "").toLowerCase();

    if (total <= 0) continue;

    // À vista (1x, Pix, Boleto ou menor valor à vista)
    if (
      numParc === 1 ||
      sistema.includes("pix") ||
      sistema.includes("boleto")
    ) {
      if (precoAvista === null || total < precoAvista) {
        precoAvista = Number(total.toFixed(2));
      }
    }

    // Melhor opção parcelada (prioriza maior número de parcelas sem juros)
    if (numParc > 1) {
      if (!melhorParcelado) {
        melhorParcelado = inst;
      } else {
        const atualSemJuros = Number(melhorParcelado.InterestRate || 0) === 0;
        const novoSemJuros = juros === 0;
        const atualParc = Number(melhorParcelado.NumberOfInstallments || 1);

        if (novoSemJuros && !atualSemJuros) {
          melhorParcelado = inst;
        } else if (novoSemJuros === atualSemJuros && numParc > atualParc) {
          melhorParcelado = inst;
        }
      }
    }
  }

  let precoParcelado: number | null = precoBase;
  let parcelasTexto = "";

  if (melhorParcelado) {
    const n = Number(melhorParcelado.NumberOfInstallments || 1);
    const valParc = Number(melhorParcelado.Value || 0);
    const totalParc = Number(
      melhorParcelado.TotalValuePlusInterestRate ?? valParc * n
    );
    const semJuros = Number(melhorParcelado.InterestRate || 0) === 0;

    if (totalParc > 0) {
      precoParcelado = Number(totalParc.toFixed(2));
    }
    if (n > 1 && valParc > 0) {
      parcelasTexto = `${n}x de R$ ${formatarMoedaBr(valParc)}${
        semJuros ? " sem juros" : ""
      }`;
    }
  }

  return { precoAvista, precoParcelado, parcelasTexto };
}

async function simularFreteVtex(
  origin: string,
  itemId: string,
  sellerId: string,
  cepLimpo: string
): Promise<{
  frete_valor: number | null;
  frete_prazo: string;
  frete_transportadora: string;
}> {
  if (!itemId || cepLimpo.length !== 8) {
    return { frete_valor: null, frete_prazo: "", frete_transportadora: "" };
  }

  try {
    const res = await fetch(
      `${origin}/api/checkout/pub/orderForms/simulation?sc=1`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify({
          items: [{ id: String(itemId), quantity: 1, seller: sellerId || "1" }],
          postalCode: cepLimpo,
          country: "BRA",
        }),
      }
    );

    if (!res.ok) {
      return { frete_valor: null, frete_prazo: "", frete_transportadora: "" };
    }

    const data: any = await res.json();
    const slas: any[] = data?.logisticsInfo?.[0]?.slas || [];
    if (slas.length === 0) {
      return { frete_valor: null, frete_prazo: "", frete_transportadora: "" };
    }

    // Escolhe a opção de entrega mais barata
    slas.sort((a, b) => Number(a.price ?? 9999999) - Number(b.price ?? 9999999));
    const melhor = slas[0];

    const valorReais =
      typeof melhor.price === "number" ? Number((melhor.price / 100).toFixed(2)) : null;

    return {
      frete_valor: valorReais,
      frete_prazo: formatarPrazoVtex(melhor.shippingEstimate || ""),
      frete_transportadora: String(melhor.name || melhor.id || "").trim(),
    };
  } catch {
    return { frete_valor: null, frete_prazo: "", frete_transportadora: "" };
  }
}

async function buscarPaginaVtex(
  targetUrl: string,
  pagina: number,
  tamanhoPagina: number
): Promise<{ produtos: any[]; temProximaPagina: boolean }> {
  const parsed = new URL(targetUrl);
  const origin = parsed.origin;
  const pathname = parsed.pathname.replace(/\/+$/, "") || "";
  const order = parsed.searchParams.get("order") || "OrderByTopSaleDESC";

  const from = (pagina - 1) * tamanhoPagina;
  const to = from + tamanhoPagina - 1;

  // 1) Tenta VTEX Catalog Search API (retorna lista completa + Total de itens no header resources)
  const catalogUrl = `${origin}/api/catalog_system/pub/products/search${pathname}?_from=${from}&_to=${to}&O=${encodeURIComponent(
    order
  )}`;

  const resCat = await fetch(catalogUrl, {
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
  });

  if (resCat.ok || resCat.status === 206) {
    const produtos: any[] = await resCat.json();
    const resources = resCat.headers.get("resources") || ""; // Ex: "0-23/184"
    const matchTotal = resources.match(/\/(\d+)$/);
    const totalDisponivel = matchTotal ? Number(matchTotal[1]) : null;

    const temProximaPagina =
      totalDisponivel !== null
        ? to + 1 < totalDisponivel
        : Array.isArray(produtos) && produtos.length >= tamanhoPagina;

    return {
      produtos: Array.isArray(produtos) ? produtos : [],
      temProximaPagina,
    };
  }

  // 2) Fallback para VTEX Intelligent Search API
  const mapOrder: Record<string, string> = {
    OrderByTopSaleDESC: "orders:desc",
    OrderByPriceASC: "price:asc",
    OrderByPriceDESC: "price:desc",
    OrderByReleaseDateDESC: "release:desc",
    OrderByNameASC: "name:asc",
  };
  const sortParam = mapOrder[order] || "orders:desc";
  const isUrl = `${origin}/api/io/_v/api/intelligent-search/product_search${pathname}?page=${pagina}&count=${tamanhoPagina}&sort=${encodeURIComponent(
    sortParam
  )}`;

  const resIs = await fetch(isUrl, {
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
  });

  if (!resIs.ok) {
    throw new Error(`Falha ao consultar catálogo (${resIs.status})`);
  }

  const dataIs: any = await resIs.json();
  const produtos: any[] = Array.isArray(dataIs?.products) ? dataIs.products : [];
  const recordsFiltered = Number(dataIs?.recordsFiltered || 0);
  const temProximaPagina =
    recordsFiltered > 0
      ? pagina * tamanhoPagina < recordsFiltered
      : produtos.length >= tamanhoPagina;

  return { produtos, temProximaPagina };
}

export const onRequestPost = async ({ request }: { request: Request }) => {
  try {
    const body: any = await request.json();
    const targetUrl = String(body.url || "").trim();
    const cepLimpo = String(body.cep || "21020125").replace(/\D/g, "");
    const pagina = Math.max(1, Number(body.pagina || 1));
    const inicio = Math.max(0, Number(body.inicio || 0));
    // Limite de 8 itens por invocação garante no máximo ~9 subrequests (bem abaixo do limite de 50 do Cloudflare)
    const limite = Math.min(12, Math.max(1, Number(body.limite || 8)));

    if (!targetUrl) {
      return Response.json(
        { ok: false, erro: "URL do extrator não informada." },
        { status: 400 }
      );
    }

    const origin = new URL(targetUrl).origin;
    const tamanhoPagina = 24;

    // 1 subrequest: obtém a página do catálogo
    const { produtos, temProximaPagina } = await buscarPaginaVtex(
      targetUrl,
      pagina,
      tamanhoPagina
    );

    if (produtos.length === 0) {
      return Response.json({
        ok: true,
        items: [],
        proximo_inicio: null,
        tem_mais: false,
      });
    }

    // Fatia apenas o lote atual (ex: 8 produtos) para não estourar os subrequests
    const fatia = produtos.slice(inicio, inicio + limite);
    const proximoInicio =
      inicio + fatia.length < produtos.length ? inicio + fatia.length : null;

    // Processa os itens da fatia em paralelo (no máximo 8 chamadas de frete)
    const items: ItemExtraido[] = await Promise.all(
      fatia.map(async (prod: any) => {
        const skuObj =
          Array.isArray(prod?.items) && prod.items.length > 0
            ? prod.items[0]
            : {};
        const sellerObj =
          Array.isArray(skuObj?.sellers) && skuObj.sellers.length > 0
            ? skuObj.sellers[0]
            : {};
        const offer = sellerObj?.commertialOffer || {};

        const refArr: any[] = Array.isArray(skuObj?.referenceId)
          ? skuObj.referenceId
          : [];
        const refId =
          refArr.find((r) => String(r?.Key).toLowerCase() === "refid")?.Value ||
          refArr[0]?.Value ||
          prod?.productReference ||
          skuObj?.itemId ||
          "";

        const ean = String(skuObj?.ean || "").trim();
        const descricao = String(
          prod?.productName || skuObj?.nameComplete || skuObj?.name || ""
        ).trim();
        const marca = String(prod?.brand || "").trim();

        const qtdDisponivel = Number(offer?.AvailableQuantity || 0);
        const emEstoque = qtdDisponivel > 0;

        const { precoAvista, precoParcelado, parcelasTexto } =
          extrairPrecosVtex(offer);

        let link = String(prod?.link || "").trim();
        if (link && link.startsWith("/")) {
          link = `${origin}${link}`;
        } else if (!link && prod?.linkText) {
          link = `${origin}/${prod.linkText}/p`;
        }

        const frete = emEstoque
          ? await simularFreteVtex(
              origin,
              String(skuObj?.itemId || ""),
              String(sellerObj?.sellerId || "1"),
              cepLimpo
            )
          : { frete_valor: null, frete_prazo: "", frete_transportadora: "" };

        return {
          sku: String(refId).trim(),
          ean,
          descricao,
          marca,
          preco_avista: precoAvista,
          preco_parcelado: precoParcelado,
          parcelas_texto: parcelasTexto,
          frete_valor: frete.frete_valor,
          frete_prazo: frete.frete_prazo,
          frete_transportadora: frete.frete_transportadora,
          em_estoque: emEstoque,
          link,
        };
      })
    );

    return Response.json({
      ok: true,
      items,
      proximo_inicio: proximoInicio,
      tem_mais: proximoInicio !== null || temProximaPagina,
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao executar extrator." },
      { status: 500 }
    );
  }
};