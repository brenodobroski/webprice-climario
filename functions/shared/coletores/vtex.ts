export interface ResultadoColeta {
  canal_id: number;
  canal_slug: string;
  preco_avista: number | null;
  preco_parcelado: number | null;
  em_estoque: boolean;
  id_interno_site: string | null;
  url_produto: string | null;
  produto_info?: {
    descricao: string;
    marca: string;
    categoria: string;
  };
  erro?: string;
}

interface CanalRecord {
  id: number;
  slug: string;
  nome: string;
  tipo: string;
  url_base: string;
}

interface MapeamentoCache {
  id_interno_site: string | null;
  url_produto: string | null;
}

const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "pt-BR,pt;q=0.9",
};

export async function coletarCanalVtex(
  canal: CanalRecord,
  ean: string,
  cep: string,
  cache?: MapeamentoCache | null
): Promise<ResultadoColeta> {
  const baseUrl = canal.url_base.replace(/\/$/, "");
  const cepLimpo = cep.replace(/\D/g, "") || "21020125";

  try {
    let skuId = cache?.id_interno_site || null;
    let urlProduto = cache?.url_produto || null;
    let sellerId = "1";
    let precoCatalogoAvista: number | null = null;
    let precoCatalogoParcelado: number | null = null;
    let estoqueCatalogo = false;
    let produtoInfo: ResultadoColeta["produto_info"] | undefined;

    // 1. Consulta Catalog API pelo EAN para obter SKU VTEX, preços base e metadados
    const searchUrl = `${baseUrl}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${encodeURIComponent(
      ean
    )}`;

    const searchRes = await fetch(searchUrl, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(8000),
    });

    if (searchRes.ok) {
      const products: any[] = await searchRes.json();
      if (Array.isArray(products) && products.length > 0) {
        const prod = products[0];
        const matchedItem =
          prod.items?.find((it: any) => String(it.ean).trim() === ean) ||
          prod.items?.[0];

        if (matchedItem) {
          skuId = String(matchedItem.itemId);
          urlProduto = prod.link
            ? prod.link.startsWith("http")
              ? prod.link
              : `${baseUrl}${prod.link}`
            : null;

          const seller =
            matchedItem.sellers?.find((s: any) => s.sellerDefault) ||
            matchedItem.sellers?.[0];

          if (seller) {
            sellerId = String(seller.sellerId || "1");
            const offer = seller.commertialOffer || {};
            const availQty = Number(offer.AvailableQuantity || 0);
            estoqueCatalogo = availQty > 0;

            const spot = Number(offer.spotPrice || 0);
            const price = Number(offer.Price || 0);
            precoCatalogoParcelado = price > 0 ? price : null;
            precoCatalogoAvista = spot > 0 ? spot : precoCatalogoParcelado;
          }

          const categorias = Array.isArray(prod.categories)
            ? prod.categories[0]?.split("/").filter(Boolean)
            : [];

          produtoInfo = {
            descricao: String(prod.productName || matchedItem.nameComplete || "").trim(),
            marca: String(prod.brand || "").trim(),
            categoria: categorias[categorias.length - 1] || "",
          };
        }
      }
    }

    if (!skuId) {
      return {
        canal_id: canal.id,
        canal_slug: canal.slug,
        preco_avista: null,
        preco_parcelado: null,
        em_estoque: false,
        id_interno_site: null,
        url_produto: null,
        erro: "EAN não encontrado no catálogo",
      };
    }

    // 2. Simulação de Checkout VTEX por CEP para confirmar disponibilidade regional e preço exato
    let precoFinalAvista = precoCatalogoAvista;
    let precoFinalParcelado = precoCatalogoParcelado;
    let emEstoqueFinal = estoqueCatalogo;

    try {
      const simRes = await fetch(
        `${baseUrl}/api/checkout/pub/orderForms/simulation`,
        {
          method: "POST",
          headers: {
            ...DEFAULT_HEADERS,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: [{ id: skuId, quantity: 1, seller: sellerId }],
            postalCode: cepLimpo,
            country: "BRA",
          }),
          signal: AbortSignal.timeout(8000),
        }
      );

      if (simRes.ok) {
        const simData: any = await simRes.json();
        const simItem = simData?.items?.[0];
        if (simItem) {
          emEstoqueFinal = simItem.availability === "available";
          const sellingCents = Number(simItem.sellingPrice || 0);
          if (sellingCents > 0) {
            const sellingReais = Number((sellingCents / 100).toFixed(2));
            precoFinalParcelado = sellingReais;
            if (!precoFinalAvista || precoFinalAvista > sellingReais) {
              precoFinalAvista = sellingReais;
            }
          }
        }

        // Verifica menor valor à vista nas opções de pagamento (PIX/Boleto) da simulação
        const installments: any[] =
          simData?.paymentData?.installmentOptions || [];
        let menorValorVista = Infinity;

        for (const opt of installments) {
          const single = opt.installments?.find((i: any) => i.count === 1);
          if (single && Number(single.value) > 0) {
            const valReais = Number((Number(single.value) / 100).toFixed(2));
            if (valReais < menorValorVista) {
              menorValorVista = valReais;
            }
          }
        }

        if (menorValorVista < Infinity) {
          precoFinalAvista = menorValorVista;
        }
      }
    } catch {
      // Mantém os valores extraídos da Catalog API caso a simulação sofra timeout
    }

    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: precoFinalAvista,
      preco_parcelado: precoFinalParcelado,
      em_estoque: emEstoqueFinal,
      id_interno_site: skuId,
      url_produto: urlProduto,
      produto_info: produtoInfo,
    };
  } catch (err: any) {
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: cache?.id_interno_site || null,
      url_produto: cache?.url_produto || null,
      erro: err?.message || "Falha na requisição VTEX",
    };
  }
}