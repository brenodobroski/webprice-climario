import { Env, sbFetch } from "../_shared/supabase";
import { DEFAULT_HEADERS } from "../_shared/coletores/vtex";

interface ItemExtraido {
  sku: string;
  ean: string;
  descricao: string;
  marca: string;
  categoria: string;
  preco_avista: number | null;
  preco_parcelado: number | null;
  parcelas_texto: string;
  frete_valor: number | null;
  frete_prazo: string;
  frete_transportadora: string;
  em_estoque: boolean;
  link: string;
  seller_id: string;
}

const CAMINHO_API_IS = "/api/io/_v/api/intelligent-search/product_search/";
const POR_PAGINA = 24;

const ORDEM_PARA_SORT: Record<string, string> = {
  OrderByTopSaleDESC: "orders:desc",
  OrderByPriceASC: "price:asc",
  OrderByPriceDESC: "price:desc",
  OrderByNameASC: "name:asc",
  OrderByNameDESC: "name:desc",
  OrderByReleaseDateDESC: "release:desc",
  OrderByReviewRateDESC: "reviewRate:desc",
};

function slugificar(texto: string): string {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function raizesDoProduto(prod: any): Set<string> {
  const raizes = new Set<string>();
  for (const c of prod?.categories || []) {
    if (typeof c === "string") {
      const partes = c.split("/").filter(Boolean);
      if (partes.length > 0) {
        raizes.add(slugificar(partes[0]));
      }
    }
  }
  return raizes;
}

function montarFacets(urlObj: URL): string {
  const segs = urlObj.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const mapa = urlObj.searchParams.get("map");
  const chaves = mapa ? mapa.split(",") : [];
  const saida: string[] = [];
  let nCat = 0;

  for (let i = 0; i < segs.length; i++) {
    const k = chaves[i] || "c";
    let chave = k;
    if (k === "c") {
      nCat++;
      chave = `category-${nCat}`;
    } else if (k === "b") {
      chave = "brand";
    }
    saida.push(chave, segs[i]);
  }

  return saida.join("/");
}

function extrairPrecosItem(item: any): {
  parcelado: number | null;
  vista: number | null;
  parcelasTexto: string;
  emEstoque: boolean;
  sellerId: string;
} {
  const comEstoque: Array<{
    parcelado: number;
    vista: number;
    parcelasTexto: string;
    sellerId: string;
  }> = [];
  const qualquer: Array<{
    parcelado: number;
    vista: number;
    parcelasTexto: string;
    sellerId: string;
  }> = [];

  for (const s of item?.sellers || []) {
    const o = s?.commertialOffer || {};
    const pr = Number(o.Price || 0);
    if (pr > 0) {
      const spot = Number(o.spotPrice || 0);
      let vista = spot > 0 ? spot : pr;

      const installments: any[] = Array.isArray(o.Installments) ? o.Installments : [];
      let menor1x = Infinity;
      let maxParc = 0;
      let valMaxParc = 0;

      for (const inst of installments) {
        const count = Number(inst.NumberOfInstallments || 0);
        const val = Number(inst.Value || 0);
        if (count === 1 && val > 0 && val < menor1x) {
          menor1x = val;
        }
        if (count > maxParc && val > 0 && Number(inst.InterestRate || 0) === 0) {
          maxParc = count;
          valMaxParc = val;
        }
      }

      if (menor1x < Infinity && menor1x < vista) {
        vista = menor1x;
      }

      const parcelasTexto =
        maxParc > 1
          ? `${maxParc}x de R$ ${valMaxParc.toFixed(2).replace(".", ",")}`
          : `1x de R$ ${pr.toFixed(2).replace(".", ",")}`;

      const entrada = {
        parcelado: pr,
        vista,
        parcelasTexto,
        sellerId: String(s.sellerId || "1"),
      };

      qualquer.push(entrada);
      if (Number(o.AvailableQuantity || 0) > 0) {
        comEstoque.push(entrada);
      }
    }
  }

  const candidatos = comEstoque.length > 0 ? comEstoque : qualquer;
  if (candidatos.length === 0) {
    return {
      parcelado: null,
      vista: null,
      parcelasTexto: "",
      emEstoque: false,
      sellerId: "1",
    };
  }

  candidatos.sort((a, b) => a.parcelado - b.parcelado);
  const melhor = candidatos[0];

  return {
    parcelado: melhor.parcelado,
    vista: melhor.vista,
    parcelasTexto: melhor.parcelasTexto,
    emEstoque: comEstoque.length > 0,
    sellerId: melhor.sellerId,
  };
}

function converterProdutoApi(prod: any, base: string): ItemExtraido {
  const itens: any[] = Array.isArray(prod?.items) ? prod.items : [];
  let escolhido: any = null;
  let precos = {
    parcelado: null as number | null,
    vista: null as number | null,
    parcelasTexto: "",
    emEstoque: false,
    sellerId: "1",
  };

  for (const it of itens) {
    const p = extrairPrecosItem(it);
    if (p.parcelado !== null) {
      escolhido = it;
      precos = p;
      break;
    }
  }

  if (!escolhido && itens.length > 0) {
    escolhido = itens[0];
  }
  escolhido = escolhido || {};

  let link = String(prod?.link || "").trim();
  if (link) {
    link = link.startsWith("http")
      ? link
      : `${base}${link.startsWith("/") ? "" : "/"}${link}`;
  } else if (prod?.linkText) {
    link = `${base}/${prod.linkText}/p`;
  }

  let ean = String(escolhido.ean || "").trim();
  if (!/^\d{8,14}$/.test(ean)) {
    ean = "";
  }

  const categorias = Array.isArray(prod?.categories)
    ? String(prod.categories[0] || "")
        .split("/")
        .filter(Boolean)
    : [];

  return {
    sku: String(escolhido.itemId || prod?.productReference || "").trim(),
    ean,
    descricao: String(prod?.productName || escolhido.nameComplete || "").trim(),
    marca: String(prod?.brand || "").trim(),
    categoria: categorias[categorias.length - 1] || "",
    preco_avista: precos.vista,
    preco_parcelado: precos.parcelado,
    parcelas_texto: precos.parcelasTexto,
    frete_valor: null,
    frete_prazo: "",
    frete_transportadora: "",
    em_estoque: precos.emEstoque,
    link,
    seller_id: precos.sellerId,
  };
}

function extrairEanHtml(html: string): string {
  const padroes = [
    /"ean"\s*:\s*"(\d{8,14})"/i,
    /"gtin13"\s*:\s*"(\d{8,14})"/i,
    /EAN[^0-9]{0,40}(\d{8,14})/i,
    /(?:gtin13|ean)"?\s+content="(\d{8,14})"/i,
  ];
  for (const rx of padroes) {
    const m = html.match(rx);
    if (m && m[1]) return m[1];
  }
  return "";
}

async function completarEansFaltantes(items: ItemExtraido[]): Promise<void> {
  const pendentes = items.filter((it) => !it.ean && it.link).slice(0, 12);
  if (pendentes.length === 0) return;

  await Promise.allSettled(
    pendentes.map(async (item) => {
      try {
        const res = await fetch(item.link, {
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) return;
        const html = await res.text();
        const ean = extrairEanHtml(html);
        if (ean) item.ean = ean;
        if (!item.sku) {
          const m = html.match(/"gtin13"\s*:\s*"(\d+)"/);
          if (m && m[1]) item.sku = String(Number(m[1]));
        }
      } catch {
        // Ignora falha individual na página do produto
      }
    })
  );
}

function formatarPrazoVtex(estimate: string): string {
  const raw = String(estimate || "").trim().toLowerCase();
  const m = raw.match(/^(\d+)(bd|d)$/);
  if (!m) return raw || "—";
  const qtd = Number(m[1]);
  if (m[2] === "bd") {
    return qtd === 1 ? "1 dia útil" : `${qtd} dias úteis`;
  }
  return qtd === 1 ? "1 dia" : `${qtd} dias`;
}

async function simularFreteEmLote(
  base: string,
  cep: string,
  items: ItemExtraido[]
): Promise<void> {
  const validos = items.filter((it) => /^\d+$/.test(it.sku));
  if (validos.length === 0) return;

  try {
    const res = await fetch(`${base}/api/checkout/pub/orderForms/simulation`, {
      method: "POST",
      headers: {
        ...DEFAULT_HEADERS,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: validos.map((it) => ({
          id: it.sku,
          quantity: 1,
          seller: it.seller_id || "1",
        })),
        postalCode: cep,
        country: "BRA",
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) return;
    const simData: any = await res.json();

    // Atualiza disponibilidade e preços da simulação por itemIndex
    const simItems: any[] = Array.isArray(simData?.items) ? simData.items : [];
    for (let i = 0; i < simItems.length; i++) {
      const target = validos[i];
      const sItem = simItems[i];
      if (!target || !sItem) continue;

      if (sItem.availability) {
        target.em_estoque = sItem.availability === "available";
      }

      const sellingCents = Number(sItem.sellingPrice || 0);
      if (sellingCents > 0) {
        const sellingReais = Number((sellingCents / 100).toFixed(2));
        target.preco_parcelado = sellingReais;
        if (!target.preco_avista || target.preco_avista > sellingReais) {
          target.preco_avista = sellingReais;
        }
      }
    }

    // Extrai o menor frete de logisticsInfo por itemIndex
    const logistics: any[] = Array.isArray(simData?.logisticsInfo)
      ? simData.logisticsInfo
      : [];

    for (const log of logistics) {
      const idx = Number(log.itemIndex);
      const target = validos[idx];
      if (!target) continue;

      const slas: any[] = Array.isArray(log.slas) ? log.slas : [];
      if (slas.length === 0) continue;

      let melhorSla = slas[0];
      for (const sla of slas) {
        if (Number(sla.price ?? Infinity) < Number(melhorSla.price ?? Infinity)) {
          melhorSla = sla;
        }
      }

      const cents = Number(melhorSla.price);
      if (!Number.isNaN(cents)) {
        target.frete_valor = Number((cents / 100).toFixed(2));
        target.frete_prazo = formatarPrazoVtex(melhorSla.shippingEstimate || "");
        target.frete_transportadora = String(melhorSla.name || "").trim();
      }
    }
  } catch {
    // Mantém os preços de catálogo se a simulação exceder tempo limite
  }
}

function extrairItemListHtml(html: string): any[] {
  const regex = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  const achar = (dados: any): any[] => {
    if (Array.isArray(dados)) {
      for (const d of dados) {
        const r = achar(d);
        if (r.length > 0) return r;
      }
    } else if (dados && typeof dados === "object") {
      if (dados["@type"] === "ItemList" && Array.isArray(dados.itemListElement)) {
        return dados.itemListElement
          .map((e: any) => e?.item)
          .filter(Boolean);
      }
      if (Array.isArray(dados["@graph"])) {
        for (const v of dados["@graph"]) {
          const r = achar(v);
          if (r.length > 0) return r;
        }
      }
    }
    return [];
  };

  while ((match = regex.exec(html)) !== null) {
    try {
      const json = JSON.parse(match[1].trim());
      const itens = achar(json);
      if (itens.length > 0) return itens;
    } catch {
      // Ignora bloco JSON-LD inválido
    }
  }

  return [];
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const body: any = await request.json();
    const urlRaw = String(body.url || "").trim();
    const cep = String(body.cep || "21020125").replace(/\D/g, "").trim() || "21020125";
    const pagina = Math.max(1, Number(body.pagina || 1));
    const salvarCatalogo = Boolean(body.salvar_catalogo);

    if (!urlRaw) {
      return Response.json(
        { ok: false, erro: "Cole uma URL válida para extrair os produtos." },
        { status: 400 }
      );
    }

    let urlObj: URL;
    try {
      urlObj = new URL(urlRaw.startsWith("http") ? urlRaw : `https://${urlRaw}`);
    } catch {
      return Response.json(
        { ok: false, erro: "Formato de URL inválido." },
        { status: 400 }
      );
    }

    const base = `${urlObj.protocol}//${urlObj.host}`;
    const segs = urlObj.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
    const isProdutoUnico = segs[segs.length - 1] === "p";

    let itemsExtraidos: ItemExtraido[] = [];
    let totalApi: number | null = null;
    let temMais = false;

    if (isProdutoUnico) {
      const slugProd = segs[0] || "";
      const res = await fetch(
        `${base}/api/catalog_system/pub/products/search/${encodeURIComponent(slugProd)}/p`,
        { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(10000) }
      );
      if (res.ok) {
        const lista: any[] = await res.json();
        if (Array.isArray(lista) && lista.length > 0) {
          itemsExtraidos = [converterProdutoApi(lista[0], base)];
          totalApi = 1;
        }
      }
    } else {
      const apiParams = new URLSearchParams();
      const mapParam = urlObj.searchParams.get("map");
      let apiUrl = "";

      if (urlObj.pathname === "/busca" && urlObj.searchParams.get("q")) {
        apiUrl = `${base}${CAMINHO_API_IS}`;
        apiParams.set("query", urlObj.searchParams.get("q") || "");
      } else if (mapParam === "ft" && segs.length > 0) {
        apiUrl = `${base}${CAMINHO_API_IS}`;
        apiParams.set("query", decodeURIComponent(segs[0]));
      } else {
        const facets = montarFacets(urlObj);
        apiUrl = `${base}${CAMINHO_API_IS}${facets}`;
      }

      urlObj.searchParams.forEach((v, k) => {
        if (k === "page" || k === "map") return;
        if (k === "order") {
          if (ORDEM_PARA_SORT[v]) {
            apiParams.set("sort", ORDEM_PARA_SORT[v]);
          }
          return;
        }
        apiParams.set(k, v);
      });

      apiParams.set("page", String(pagina));
      apiParams.set("count", String(POR_PAGINA));

      const resApi = await fetch(`${apiUrl}?${apiParams.toString()}`, {
        headers: DEFAULT_HEADERS,
        signal: AbortSignal.timeout(12000),
      });

      if (resApi.ok) {
        const dados: any = await resApi.json();
        const rawProducts: any[] = Array.isArray(dados?.products) ? dados.products : [];
        totalApi =
          typeof dados?.recordsFiltered === "number" ? dados.recordsFiltered : null;

        const slugRaiz = segs[0] ? slugificar(segs[0]) : "";
        let selecionados = rawProducts;

        if (slugRaiz && mapParam !== "ft" && urlObj.pathname !== "/busca") {
          const dentro = rawProducts.filter((p) =>
            raizesDoProduto(p).has(slugRaiz)
          );
          const semInfo = rawProducts.filter(
            (p) => !Array.isArray(p?.categories) || p.categories.length === 0
          );
          if (dentro.length > 0) {
            selecionados = [...dentro, ...semInfo];
          }
        }

        itemsExtraidos = selecionados.map((p) => converterProdutoApi(p, base));
        temMais =
          rawProducts.length >= POR_PAGINA &&
          (totalApi === null || pagina * POR_PAGINA < totalApi);
      }

      // Fallback HTML JSON-LD (plano B do climario.py)
      if (itemsExtraidos.length === 0) {
        const pageUrl = new URL(urlObj.toString());
        pageUrl.searchParams.set("page", String(pagina));
        const htmlRes = await fetch(pageUrl.toString(), {
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(12000),
        });
        if (htmlRes.ok) {
          const html = await htmlRes.text();
          const itemList = extrairItemListHtml(html);
          itemsExtraidos = itemList.map((it: any) => {
            const preco = Number(it?.offers?.lowPrice || 0) || null;
            return {
              sku: String(it?.sku || it?.mpn || "").trim(),
              ean: "",
              descricao: String(it?.name || "").trim(),
              marca: String(
                typeof it?.brand === "object" ? it.brand?.name || "" : it?.brand || ""
              ).trim(),
              categoria: "",
              preco_avista: preco,
              preco_parcelado: preco,
              parcelas_texto: "",
              frete_valor: null,
              frete_prazo: "",
              frete_transportadora: "",
              em_estoque: true,
              link: String(it?.["@id"] || "").trim(),
              seller_id: "1",
            };
          });
          temMais = itemsExtraidos.length >= 12;
        }
      }
    }

    // Completa EANs faltantes + simula frete e disponibilidade pelo CEP
    await Promise.all([
      completarEansFaltantes(itemsExtraidos),
      simularFreteEmLote(base, cep, itemsExtraidos),
    ]);

    // Grava no catálogo do WebPrice se marcado
    let gravadosCatalogo = 0;
    if (salvarCatalogo && itemsExtraidos.length > 0) {
      const canais = await sbFetch<any[]>(env, "canais?ativo=eq.true&order=id.asc");
      const hostAlvo = urlObj.host.replace(/^www\./, "").toLowerCase();
      const canalCorrespondente = (canais || []).find((c) => {
        try {
          return (
            new URL(c.url_base).host.replace(/^www\./, "").toLowerCase() ===
            hostAlvo
          );
        } catch {
          return false;
        }
      });

      const unicosPorEan = new Map<string, ItemExtraido>();
      for (const it of itemsExtraidos) {
        if (/^\d{8,14}$/.test(it.ean) && !unicosPorEan.has(it.ean)) {
          unicosPorEan.set(it.ean, it);
        }
      }

      const listaUnicos = Array.from(unicosPorEan.values());
      if (listaUnicos.length > 0) {
        await sbFetch(env, "produtos?on_conflict=ean", {
          method: "POST",
          prefer: "resolution=merge-duplicates",
          body: listaUnicos.map((it) => ({
            ean: it.ean,
            sku_climario:
              canalCorrespondente?.slug === "climario_b2c" ? it.sku || null : null,
            descricao: it.descricao || `Produto EAN ${it.ean}`,
            marca: it.marca || null,
            categoria: it.categoria || null,
            monitorar_auto: true,
          })),
        });

        if (canalCorrespondente) {
          await sbFetch(env, "mapeamento_canais?on_conflict=ean,canal_id", {
            method: "POST",
            prefer: "resolution=merge-duplicates",
            body: listaUnicos.map((it) => ({
              ean: it.ean,
              canal_id: canalCorrespondente.id,
              id_interno_site: it.sku || null,
              url_produto: it.link || null,
              atualizado_em: new Date().toISOString(),
            })),
          });

          const historicoRows = listaUnicos
            .filter(
              (it) => it.preco_avista !== null || it.preco_parcelado !== null
            )
            .map((it) => ({
              ean: it.ean,
              canal_id: canalCorrespondente.id,
              preco_avista: it.preco_avista,
              preco_parcelado: it.preco_parcelado,
              em_estoque: it.em_estoque,
              cep_referencia: cep,
            }));

          if (historicoRows.length > 0) {
            await sbFetch(env, "historico_precos", {
              method: "POST",
              body: historicoRows,
            });
          }
        }

        gravadosCatalogo = listaUnicos.length;
      }
    }

    return Response.json({
      ok: true,
      pagina,
      total_api: totalApi,
      tem_mais: temMais,
      gravados_catalogo: gravadosCatalogo,
      items: itemsExtraidos,
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, erro: err?.message || "Erro ao extrair produtos da URL" },
      { status: 500 }
    );
  }
};