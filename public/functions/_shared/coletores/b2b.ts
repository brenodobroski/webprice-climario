import { Env, sbFetch } from "../supabase";
import { ResultadoColeta } from "./vtex";

interface CanalRecord {
  id: number;
  slug: string;
  nome: string;
  tipo: string;
  url_base: string;
}

interface SessaoB2B {
  canal_id: number;
  cookies_json: Record<string, string>;
  headers_json: Record<string, string>;
  valido: boolean;
  atualizado_em: string;
}

function montarCookieHeader(cookiesJson: Record<string, string>): string {
  return Object.entries(cookiesJson || {})
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

export async function coletarCanalB2B(
  env: Env,
  canal: CanalRecord,
  ean: string,
  cep: string
): Promise<ResultadoColeta> {
  try {
    const sessoes = await sbFetch<SessaoB2B[]>(
      env,
      `sessoes_b2b?canal_id=eq.${canal.id}&select=*`
    );

    const sessao = sessoes?.[0];
    if (!sessao || !sessao.valido) {
      return {
        canal_id: canal.id,
        canal_slug: canal.slug,
        preco_avista: null,
        preco_parcelado: null,
        em_estoque: false,
        id_interno_site: null,
        url_produto: null,
        erro: "Sessão B2B expirada ou não configurada",
      };
    }

    const cookieStr = montarCookieHeader(sessao.cookies_json);
    const headers: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      ...(sessao.headers_json || {}),
    };

    if (cookieStr) {
      headers["Cookie"] = cookieStr;
    }

    const baseUrl = canal.url_base.replace(/\/$/, "");

    if (canal.slug === "leveros_b2b") {
      return await consultarVendasLeveros(env, canal, baseUrl, ean, cep, headers);
    }

    if (canal.slug === "centralar_b2b") {
      return await consultarParceiroCentralAr(env, canal, baseUrl, ean, cep, headers);
    }

    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: "Conector B2B não mapeado",
    };
  } catch (err: any) {
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: err?.message || "Erro na coleta B2B",
    };
  }
}

async function invalidarSessao(env: Env, canalId: number) {
  await sbFetch(env, `sessoes_b2b?canal_id=eq.${canalId}`, {
    method: "PATCH",
    body: { valido: false, atualizado_em: new Date().toISOString() },
  });
}

async function consultarVendasLeveros(
  env: Env,
  canal: CanalRecord,
  baseUrl: string,
  ean: string,
  cep: string,
  headers: Record<string, string>
): Promise<ResultadoColeta> {
  // Portal B2B Leveros: busca autenticada na API interna de produtos/tabela
  const url = `${baseUrl}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${encodeURIComponent(
    ean
  )}`;

  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(9000),
  });

  if (res.status === 401 || res.status === 403) {
    await invalidarSessao(env, canal.id);
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: "Sessão Vendas Leveros expirada (401/403)",
    };
  }

  if (!res.ok) {
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: `HTTP ${res.status} no Vendas Leveros`,
    };
  }

  const data: any = await res.json();
  const prod = Array.isArray(data) ? data[0] : null;
  const item =
    prod?.items?.find((i: any) => String(i.ean).trim() === ean) ||
    prod?.items?.[0];
  const seller =
    item?.sellers?.find((s: any) => s.sellerDefault) || item?.sellers?.[0];
  const offer = seller?.commertialOffer;

  if (!offer) {
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: item?.itemId ? String(item.itemId) : null,
      url_produto: prod?.link ? `${baseUrl}${prod.link}` : null,
      erro: "EAN sem oferta no Vendas Leveros",
    };
  }

  const precoAvista = Number(offer.spotPrice || offer.Price || 0) || null;
  const precoParcelado = Number(offer.Price || 0) || null;

  return {
    canal_id: canal.id,
    canal_slug: canal.slug,
    preco_avista: precoAvista,
    preco_parcelado: precoParcelado,
    em_estoque: Number(offer.AvailableQuantity || 0) > 0,
    id_interno_site: String(item.itemId),
    url_produto: prod?.link ? `${baseUrl}${prod.link}` : null,
  };
}

async function consultarParceiroCentralAr(
  env: Env,
  canal: CanalRecord,
  baseUrl: string,
  ean: string,
  cep: string,
  headers: Record<string, string>
): Promise<ResultadoColeta> {
  // Parceiro Central Ar: endpoint de pesquisa autenticada por EAN
  const url = `${baseUrl}/api/produtos/busca?termo=${encodeURIComponent(
    ean
  )}&cep=${encodeURIComponent(cep.replace(/\D/g, ""))}`;

  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(9000),
  });

  if (res.status === 401 || res.status === 403) {
    await invalidarSessao(env, canal.id);
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: "Sessão Parceiro Central Ar expirada (401/403)",
    };
  }

  if (!res.ok) {
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: `HTTP ${res.status} no Parceiro Central Ar`,
    };
  }

  const data: any = await res.json();
  const lista = Array.isArray(data) ? data : data?.items || data?.produtos || [];
  const item =
    lista.find((p: any) => String(p.ean || p.gtin || "").trim() === ean) ||
    lista[0];

  if (!item) {
    return {
      canal_id: canal.id,
      canal_slug: canal.slug,
      preco_avista: null,
      preco_parcelado: null,
      em_estoque: false,
      id_interno_site: null,
      url_produto: null,
      erro: "EAN não localizado no Parceiro Central Ar",
    };
  }

  const precoAvista =
    Number(item.precoAvista || item.preco_pix || item.preco || 0) || null;
  const precoParcelado =
    Number(item.precoParcelado || item.precoPrazo || item.preco || 0) || null;

  return {
    canal_id: canal.id,
    canal_slug: canal.slug,
    preco_avista: precoAvista,
    preco_parcelado: precoParcelado,
    em_estoque: Boolean(item.disponivel ?? Number(item.estoque || 0) > 0),
    id_interno_site: item.id ? String(item.id) : null,
    url_produto: item.url
      ? item.url.startsWith("http")
        ? item.url
        : `${baseUrl}${item.url}`
      : null,
  };
}