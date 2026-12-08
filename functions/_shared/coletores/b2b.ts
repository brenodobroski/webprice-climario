import { Env, sbFetch } from "../supabase";
import { CanalRecord, DEFAULT_HEADERS, ResultadoColeta } from "./vtex";

interface SessaoB2BRecord {
  canal_id: number;
  cookies_json: Record<string, string> | string | null;
  headers_json: Record<string, string> | null;
  valido: boolean;
  atualizado_em?: string;
}

interface LeverosParcelaRaw {
  parcelas: number;
  valorParcela: number;
  valorTotal: number;
  taxa: number;
  exibirTaxa?: boolean;
}

interface LeverosArmazemRaw {
  razaoSocial?: string;
  codigo?: string;
  idTipoEstoque?: number;
  estoque?: number;
  estoqueEmpenhado?: number;
  estoqueDisponivel?: number;
}

interface LeverosProdutoRaw {
  id: number;
  sku: string;
  qrcode?: string;
  nome: string;
  adicionalNome?: string;
  estoque?: number;
  estoqueMarketplace?: number;
  estoqueArmazem?: Record<string, LeverosArmazemRaw>;
  status?: string;
  marca?: {
    id?: number;
    nome?: string;
  };
  precos?: {
    de?: number;
    por?: number;
    vista?: number;
    descontoVista?: number;
    parcelamento?: LeverosParcelaRaw[];
  };
  url?: string;
}

interface LeverosBuscaResponse {
  estrutura?: {
    nivel?: string;
  };
  conteudo?: {
    busca?: {
      texto?: string;
    };
    produtos?: LeverosProdutoRaw[];
  };
}

const LEVEROS_BASE_URL = "https://www.vendas.leveros.com.br";

function montarCookieHeader(
  cookiesJson: Record<string, string> | string | null | undefined
): string {
  if (!cookiesJson) return "";
  if (typeof cookiesJson === "string") return cookiesJson.trim();

  return Object.entries(cookiesJson)
    .filter(([k, v]) => k && v !== undefined && v !== null && String(v).trim() !== "")
    .map(([k, v]) => `${k.trim()}=${String(v).trim()}`)
    .join("; ");
}

function montarHeadersExtras(
  headersJson: Record<string, string> | null | undefined
): Record<string, string> {
  if (!headersJson || typeof headersJson !== "object") return {};

  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headersJson)) {
    if (k && v !== undefined && v !== null && String(v).trim() !== "") {
      out[k] = String(v).trim();
    }
  }
  return out;
}

function extrairCookiesSetCookie(headers: Headers): Record<string, string> {
  const cookies: Record<string, string> = {};
  const headersExt = headers as Headers & { getSetCookie?: () => string[] };

  const lista =
    typeof headersExt.getSetCookie === "function"
      ? headersExt.getSetCookie()
      : (headers.get("set-cookie") || "").split(/,(?=\s*[a-zA-Z0-9_-]+=)/);

  for (const item of lista) {
    const par = item.split(";")[0]?.trim();
    const idx = par ? par.indexOf("=") : -1;
    if (idx > 0) {
      const nome = par.slice(0, idx).trim();
      const valor = par.slice(idx + 1).trim();
      if (nome) cookies[nome] = valor;
    }
  }

  return cookies;
}

async function lerSessaoB2B(
  env: Env,
  canalId: number
): Promise<SessaoB2BRecord | null> {
  try {
    const rows = await sbFetch<SessaoB2BRecord[]>(
      env,
      `sessoes_b2b?canal_id=eq.${canalId}&select=canal_id,cookies_json,headers_json,valido,atualizado_em&limit=1`
    );
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  } catch {
    return null;
  }
}

async function salvarSessaoB2B(
  env: Env,
  canalId: number,
  cookiesJson: Record<string, string>,
  headersJson: Record<string, string>,
  valido: boolean
): Promise<void> {
  try {
    await sbFetch(env, "sessoes_b2b?on_conflict=canal_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: {
        canal_id: canalId,
        cookies_json: cookiesJson,
        headers_json: headersJson,
        valido,
        atualizado_em: new Date().toISOString(),
      },
    });
  } catch {
    // Evita interromper a consulta se a gravação no banco falhar
  }
}

async function invalidarSessaoB2B(env: Env, canalId: number): Promise<void> {
  try {
    await sbFetch(env, `sessoes_b2b?canal_id=eq.${canalId}`, {
      method: "PATCH",
      body: {
        valido: false,
        atualizado_em: new Date().toISOString(),
      },
    });
  } catch {
    // Ignora erro ao invalidar sessão
  }
}

function resultadoErro(canal: CanalRecord, erro: string): ResultadoColeta {
  return {
    canal_id: canal.id,
    canal_slug: canal.slug,
    preco_avista: null,
    preco_parcelado: null,
    em_estoque: false,
    id_interno_site: null,
    url_produto: null,
    erro,
  };
}

// ============================================================================
// LEVEROS INTEGRA (API UAPPI / WAPSTORE)
// ============================================================================

async function autenticarLeveros(
  env: Env,
  canalId: number
): Promise<SessaoB2BRecord | null> {
  const email = (env.LEVEROS_B2B_USER || "").trim();
  const senha = (env.LEVEROS_B2B_PASS || "").trim();

  if (!email || !senha) {
    return null;
  }

  const res = await fetch(`${LEVEROS_BASE_URL}/api/v2/front/checkout/login`, {
    method: "POST",
    headers: {
      ...DEFAULT_HEADERS,
      Accept: "application/json",
      "Content-Type": "application/json",
      "app-token": "wapstore",
      Origin: LEVEROS_BASE_URL,
      Referer: `${LEVEROS_BASE_URL}/`,
    },
    body: JSON.stringify({ email, senha }),
    signal: AbortSignal.timeout(10000),
  });

  const cookiesJson = extrairCookiesSetCookie(res.headers);
  const headersJson: Record<string, string> = {};

  try {
    const data: any = await res.json();
    const token =
      typeof data?.token === "string"
        ? data.token
        : typeof data?.sessao === "string"
          ? data.sessao
          : "";
    if (token) {
      headersJson["Authorization"] = token.startsWith("Bearer ")
        ? token
        : `Bearer ${token}`;
    }
  } catch {
    // Algumas respostas da Uappi retornam apenas Set-Cookie
  }

  if (
    !res.ok &&
    Object.keys(cookiesJson).length === 0 &&
    !headersJson["Authorization"]
  ) {
    return null;
  }

  await salvarSessaoB2B(env, canalId, cookiesJson, headersJson, true);

  return {
    canal_id: canalId,
    cookies_json: cookiesJson,
    headers_json: headersJson,
    valido: true,
    atualizado_em: new Date().toISOString(),
  };
}

async function requisitarBuscaLeveros(
  baseUrl: string,
  termo: string,
  sessao: SessaoB2BRecord
): Promise<Response> {
  const cookieHeader = montarCookieHeader(sessao.cookies_json);
  const extras = montarHeadersExtras(sessao.headers_json);

  const headers: Record<string, string> = {
    ...DEFAULT_HEADERS,
    Accept: "application/json",
    "app-token": "wapstore",
    Origin: baseUrl,
    Referer: `${baseUrl}/busca?busca=${encodeURIComponent(termo)}`,
    ...extras,
  };

  if (cookieHeader) {
    headers["Cookie"] = cookieHeader;
  }

  const url = `${baseUrl}/api/v2/front/url/product/listing/search?busca=${encodeURIComponent(
    termo
  )}&pagina=1`;

  return fetch(url, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(10000),
  });
}

function parseProdutoLeveros(
  canal: CanalRecord,
  baseUrl: string,
  prod: LeverosProdutoRaw
): ResultadoColeta {
  const precos = prod.precos || {};
  const precoVista =
    typeof precos.vista === "number" && precos.vista > 0
      ? precos.vista
      : typeof precos.por === "number" && precos.por > 0
        ? precos.por
        : null;

  const precoParcelado =
    typeof precos.por === "number" && precos.por > 0
      ? precos.por
      : precoVista;

  const estoqueTotal = Number(prod.estoque ?? 0);
  const status = String(prod.status || "").toLowerCase();
  const emEstoque = status === "disponivel" && estoqueTotal > 0;

  const urlProduto = prod.url
    ? prod.url.startsWith("http")
      ? prod.url
      : `${baseUrl}${prod.url.startsWith("/") ? "" : "/"}${prod.url}`
    : null;

  return {
    canal_id: canal.id,
    canal_slug: canal.slug,
    preco_avista: precoVista,
    preco_parcelado: precoParcelado,
    em_estoque: emEstoque,
    id_interno_site: prod.id ? String(prod.id) : prod.sku || null,
    url_produto: urlProduto,
    produto_info: {
      descricao: String(prod.nome || "").trim(),
      marca: String(prod.marca?.nome || "").trim(),
      categoria: "",
    },
  };
}

async function coletarLeverosB2B(
  env: Env,
  canal: CanalRecord,
  ean: string
): Promise<ResultadoColeta> {
  const baseUrl = (canal.url_base || LEVEROS_BASE_URL).replace(/\/$/, "");

  try {
    let sessao = await lerSessaoB2B(env, canal.id);

    if (!sessao || !sessao.valido) {
      sessao = await autenticarLeveros(env, canal.id);
      if (!sessao) {
        return resultadoErro(canal, "Sessão B2B expirada ou não configurada");
      }
    }

    let res = await requisitarBuscaLeveros(baseUrl, ean, sessao);

    if (res.status === 401 || res.status === 403) {
      await invalidarSessaoB2B(env, canal.id);
      const renovada = await autenticarLeveros(env, canal.id);
      if (!renovada) {
        return resultadoErro(canal, "Sessão B2B expirada ou não configurada");
      }
      res = await requisitarBuscaLeveros(baseUrl, ean, renovada);
    }

    if (!res.ok) {
      return resultadoErro(canal, `HTTP ${res.status} na Leveros Integra`);
    }

    const data = (await res.json()) as LeverosBuscaResponse;
    const produtos = data?.conteudo?.produtos || [];

    if (!Array.isArray(produtos) || produtos.length === 0) {
      return resultadoErro(canal, "EAN não encontrado na Leveros Integra");
    }

    const exato =
      produtos.find(
        (p) => String(p.sku).trim() === ean || String(p.qrcode || "").trim() === ean
      ) || produtos[0];

    return parseProdutoLeveros(canal, baseUrl, exato);
  } catch (err: any) {
    return resultadoErro(canal, err?.message || "Falha na coleta Leveros B2B");
  }
}

// ============================================================================
// PARCEIRO CENTRAL AR (B2B)
// ============================================================================

async function coletarCentralArB2B(
  env: Env,
  canal: CanalRecord,
  ean: string
): Promise<ResultadoColeta> {
  const baseUrl = (
    canal.url_base || "https://parceiro.centralar.com.br"
  ).replace(/\/$/, "");

  try {
    const sessao = await lerSessaoB2B(env, canal.id);
    if (!sessao || !sessao.valido) {
      return resultadoErro(canal, "Sessão B2B expirada ou não configurada");
    }

    const cookieHeader = montarCookieHeader(sessao.cookies_json);
    const extras = montarHeadersExtras(sessao.headers_json);

    const headers: Record<string, string> = {
      ...DEFAULT_HEADERS,
      ...extras,
    };
    if (cookieHeader) {
      headers["Cookie"] = cookieHeader;
    }

    const endpoints = [
      `${baseUrl}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${encodeURIComponent(
        ean
      )}`,
      `${baseUrl}/api/catalog/search?q=${encodeURIComponent(ean)}`,
    ];

    for (const url of endpoints) {
      const res = await fetch(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(10000),
      });

      if (res.status === 401 || res.status === 403) {
        await invalidarSessaoB2B(env, canal.id);
        return resultadoErro(canal, "Sessão B2B expirada ou não configurada");
      }

      if (!res.ok) continue;

      const payload: any = await res.json();

      // Formato VTEX B2B
      if (Array.isArray(payload) && payload.length > 0) {
        const prod = payload[0];
        const item =
          prod.items?.find((it: any) => String(it.ean).trim() === ean) ||
          prod.items?.[0];
        const seller =
          item?.sellers?.find((s: any) => s.sellerDefault) ||
          item?.sellers?.[0];
        const offer = seller?.commertialOffer || {};

        const spot = Number(offer.spotPrice || 0);
        const price = Number(offer.Price || 0);
        const precoParcelado = price > 0 ? price : null;
        const precoAvista = spot > 0 ? spot : precoParcelado;
        const emEstoque = Number(offer.AvailableQuantity || 0) > 0;

        return {
          canal_id: canal.id,
          canal_slug: canal.slug,
          preco_avista: precoAvista,
          preco_parcelado: precoParcelado,
          em_estoque: emEstoque,
          id_interno_site: item?.itemId ? String(item.itemId) : null,
          url_produto: prod.link
            ? prod.link.startsWith("http")
              ? prod.link
              : `${baseUrl}${prod.link}`
            : null,
          produto_info: {
            descricao: String(prod.productName || "").trim(),
            marca: String(prod.brand || "").trim(),
            categoria: "",
          },
        };
      }

      // Formato catálogo JSON direto
      const lista = payload?.items || payload?.produtos;
      if (Array.isArray(lista) && lista.length > 0) {
        const item = lista[0];
        const precoVista = Number(item.precoVista ?? item.price ?? 0) || null;
        const precoParcelado =
          Number(item.precoParcelado ?? item.listPrice ?? precoVista ?? 0) ||
          null;
        const estoque = Number(item.estoque ?? item.stock ?? 0);

        return {
          canal_id: canal.id,
          canal_slug: canal.slug,
          preco_avista: precoVista,
          preco_parcelado: precoParcelado,
          em_estoque: estoque > 0,
          id_interno_site: String(item.id ?? item.sku ?? ""),
          url_produto: item.url ? String(item.url) : null,
          produto_info: {
            descricao: String(item.nome ?? item.name ?? "").trim(),
            marca: String(item.marca ?? item.brand ?? "").trim(),
            categoria: "",
          },
        };
      }
    }

    return resultadoErro(canal, "EAN não encontrado no Parceiro Central Ar");
  } catch (err: any) {
    return resultadoErro(
      canal,
      err?.message || "Falha na coleta Parceiro Central Ar"
    );
  }
}

// ============================================================================
// ENTRYPOINT EXPORTADO PARA functions/api/buscar-ean.ts
// ============================================================================

export async function coletarCanalB2B(
  env: Env,
  canal: CanalRecord,
  ean: string,
  _cep: string
): Promise<ResultadoColeta> {
  const slug = String(canal.slug || "").toLowerCase();

  if (slug.includes("leveros")) {
    return coletarLeverosB2B(env, canal, ean);
  }

  if (slug.includes("centralar") || slug.includes("central_ar")) {
    return coletarCentralArB2B(env, canal, ean);
  }

  return resultadoErro(
    canal,
    `Coletor B2B não configurado para o canal: ${canal.slug}`
  );
}